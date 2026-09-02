from __future__ import annotations

from datetime import UTC, date, datetime
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import Settings
from app.core.errors import Conflict, NotFound, ValidationFailed
from app.core.ids import uuid7
from app.core.security import sign_image_url
from app.domain.categories import CATEGORY_BY_ID
from app.models.item import Item
from app.models.outfit import Outfit
from app.models.user import UserProfile
from app.models.wear_log import WearLog, WearLogItem
from app.services.serializers import cost_per_wear, serialize_item
from app.services.weather_service import WeatherService


class WearLogService:
    def __init__(
        self,
        session: AsyncSession,
        settings: Settings,
        weather: WeatherService,
        user_id: UUID,
    ) -> None:
        self.session = session
        self.settings = settings
        self.weather = weather
        self.user_id = user_id

    async def calendar(self, start: date, end: date) -> dict:
        logs = (
            await self.session.execute(
                select(WearLog)
                .where(
                    WearLog.user_id == self.user_id,
                    WearLog.deleted_at.is_(None),
                    WearLog.worn_date >= start,
                    WearLog.worn_date <= end,
                )
                .options(selectinload(WearLog.items), selectinload(WearLog.outfit))
                .order_by(WearLog.worn_date, WearLog.created_at)
            )
        ).scalars().unique().all()
        weather_map: dict[str, dict] = {}
        profile = await self.session.get(UserProfile, self.user_id)
        if profile and profile.latitude is not None:
            try:
                forecast = await self.weather.forecast(float(profile.latitude), float(profile.longitude), self.user_id, 16)
                for d in forecast["daily"]:
                    weather_map[d["date"]] = {**d, "source": "forecast"}
            except Exception:
                pass
        by_date: dict[date, list[WearLog]] = {}
        for log in logs:
            by_date.setdefault(log.worn_date, []).append(log)
        days = []
        cursor = start
        while cursor <= end:
            day_logs = by_date.get(cursor, [])
            weather = None
            if day_logs and day_logs[0].weather_snapshot:
                snap = day_logs[0].weather_snapshot
                weather = {
                    "temp_max": snap.get("temp_max"),
                    "temp_min": snap.get("temp_min"),
                    "apparent_temp_max": snap.get("apparent_temp_max"),
                    "apparent_temp_min": snap.get("apparent_temp_min"),
                    "weather_code": snap.get("weather_code"),
                    "weather_icon": snap.get("weather_icon"),
                    "temperature_band": snap.get("temperature_band"),
                    "source": "snapshot",
                }
            elif cursor.isoformat() in weather_map:
                w = weather_map[cursor.isoformat()]
                weather = {
                    "temp_max": w.get("temp_max"),
                    "temp_min": w.get("temp_min"),
                    "apparent_temp_max": w.get("apparent_temp_max"),
                    "apparent_temp_min": w.get("apparent_temp_min"),
                    "weather_code": w.get("weather_code"),
                    "weather_icon": w.get("weather_icon"),
                    "temperature_band": w.get("temperature_band"),
                    "source": w.get("source", "forecast"),
                }
            days.append(
                {
                    "date": cursor.isoformat(),
                    "weather": weather,
                    "logs": [self._log_brief(log) for log in day_logs],
                }
            )
            cursor = date.fromordinal(cursor.toordinal() + 1)
        return {"days": days}

    async def create(self, body: dict, force: bool = False) -> dict:
        worn_date = date.fromisoformat(body["worn_date"])
        log_type = body["log_type"]
        outfit_id = UUID(body["outfit_id"]) if body.get("outfit_id") else None
        item_ids = [UUID(i) for i in body.get("item_ids") or []]
        if not outfit_id and not item_ids:
            raise ValidationFailed("请选择搭配或单品")
        if outfit_id and log_type == "actual" and not force:
            dup = (
                await self.session.execute(
                    select(WearLog).where(
                        WearLog.user_id == self.user_id,
                        WearLog.worn_date == worn_date,
                        WearLog.outfit_id == outfit_id,
                        WearLog.log_type == "actual",
                        WearLog.deleted_at.is_(None),
                    )
                )
            ).scalar_one_or_none()
            if dup:
                raise Conflict("DUPLICATE_WEAR_LOG", "同一天已记录过这套搭配")
        items = await self._resolve_items(outfit_id, item_ids)
        snapshot = await self._snapshot(worn_date)
        log = WearLog(
            id=uuid7(),
            user_id=self.user_id,
            worn_date=worn_date,
            log_type=log_type,
            outfit_id=outfit_id,
            occasions=body.get("occasions") or [],
            location=body.get("location"),
            note=body.get("note"),
            weather_snapshot=snapshot,
        )
        self.session.add(log)
        await self.session.flush()
        for item, slot in items:
            self.session.add(WearLogItem(wear_log_id=log.id, item_id=item.id, slot=slot))
        updated = []
        if log_type == "actual":
            updated = await self._apply_counts(items, worn_date, +1, outfit_id)
        await self.session.commit()
        return {
            "id": str(log.id),
            "worn_date": worn_date.isoformat(),
            "log_type": log_type,
            "items": [{"id": str(i.id), "name": i.name, "slot": slot} for i, slot in items],
            "weather_snapshot": snapshot,
            "updated_item_stats": updated,
        }

    async def confirm(self, log_id: UUID) -> dict:
        log = await self._get(log_id)
        if log.log_type != "planned":
            raise ValidationFailed("仅计划穿搭可确认")
        items = await self._items_of(log)
        log.log_type = "actual"
        log.confirmed_at = datetime.now(UTC)
        profile = await self.session.get(UserProfile, self.user_id)
        if profile and profile.latitude is not None:
            snap = await self.weather.snapshot_for_date(float(profile.latitude), float(profile.longitude), log.worn_date)
            if snap:
                log.weather_snapshot = snap
        updated = await self._apply_counts(items, log.worn_date, +1, log.outfit_id)
        await self.session.commit()
        return {"id": str(log.id), "log_type": log.log_type, "updated_item_stats": updated}

    async def delete(self, log_id: UUID) -> dict:
        log = await self._get(log_id)
        items = await self._items_of(log)
        if log.log_type == "actual":
            await self._apply_counts(items, log.worn_date, -1, log.outfit_id)
            for item, _ in items:
                await self._recompute_last_worn(item.id)
        log.deleted_at = datetime.now(UTC)
        await self.session.commit()
        return {"deleted": True}

    async def suggestions(self) -> dict:
        today = date.today()
        planned = (
            await self.session.execute(
                select(WearLog)
                .where(
                    WearLog.user_id == self.user_id,
                    WearLog.worn_date == today,
                    WearLog.log_type == "planned",
                    WearLog.deleted_at.is_(None),
                )
                .options(selectinload(WearLog.outfit))
                .limit(1)
            )
        ).scalar_one_or_none()
        frequent = (
            await self.session.execute(
                select(Outfit)
                .where(Outfit.user_id == self.user_id, Outfit.deleted_at.is_(None), Outfit.wear_count > 0)
                .order_by(Outfit.wear_count.desc())
                .limit(3)
            )
        ).scalars().all()
        return {
            "planned_today": self._log_brief(planned) if planned else None,
            "frequent_outfits": [
                {
                    "id": str(o.id),
                    "name": o.name,
                    "cover_url": sign_image_url(self.settings, o.cover_image_id, "200", self.user_id)
                    if o.cover_image_id
                    else None,
                    "wear_count": o.wear_count,
                }
                for o in frequent
            ],
            "weather_recommended": [],
        }

    async def _get(self, log_id: UUID) -> WearLog:
        log = (
            await self.session.execute(
                select(WearLog)
                .where(WearLog.id == log_id, WearLog.user_id == self.user_id, WearLog.deleted_at.is_(None))
                .options(selectinload(WearLog.items))
            )
        ).scalar_one_or_none()
        if not log:
            raise NotFound("WEAR_LOG_NOT_FOUND", "穿着记录不存在")
        return log

    async def _resolve_items(self, outfit_id: UUID | None, item_ids: list[UUID]) -> list[tuple[Item, str]]:
        ids = item_ids
        if outfit_id:
            outfit = (
                await self.session.execute(
                    select(Outfit).where(Outfit.id == outfit_id, Outfit.user_id == self.user_id).options(selectinload(Outfit.layers))
                )
            ).scalar_one_or_none()
            if not outfit:
                raise NotFound("OUTFIT_NOT_FOUND", "搭配不存在")
            ids = [l.item_id for l in outfit.layers]
        rows = (
            await self.session.execute(select(Item).where(Item.id.in_(ids), Item.user_id == self.user_id))
        ).scalars().all()
        by_id = {i.id: i for i in rows}
        result = []
        for iid in ids:
            item = by_id.get(iid)
            if not item:
                continue
            slot = CATEGORY_BY_ID.get(item.category_id).slot if CATEGORY_BY_ID.get(item.category_id) else "top"
            result.append((item, slot))
        return result

    async def _items_of(self, log: WearLog) -> list[tuple[Item, str]]:
        ids = [r.item_id for r in log.items]
        if not ids:
            return []
        rows = (await self.session.execute(select(Item).where(Item.id.in_(ids)))).scalars().all()
        by_id = {i.id: i for i in rows}
        return [(by_id[r.item_id], r.slot) for r in log.items if r.item_id in by_id]

    async def _apply_counts(
        self, items: list[tuple[Item, str]], worn_date: date, delta: int, outfit_id: UUID | None
    ) -> list[dict]:
        updated = []
        for item, _ in items:
            item.wear_count = max(0, item.wear_count + delta)
            if delta > 0:
                item.last_worn_at = worn_date if not item.last_worn_at or worn_date >= item.last_worn_at else item.last_worn_at
            updated.append(
                {
                    "item_id": str(item.id),
                    "wear_count": item.wear_count,
                    "last_worn_at": item.last_worn_at.isoformat() if item.last_worn_at else None,
                    "cost_per_wear": cost_per_wear(item.purchase_price, item.wear_count),
                }
            )
        if outfit_id:
            outfit = await self.session.get(Outfit, outfit_id)
            if outfit:
                outfit.wear_count = max(0, outfit.wear_count + delta)
                if delta > 0:
                    outfit.last_worn_at = worn_date
        return updated

    async def _recompute_last_worn(self, item_id: UUID) -> None:
        last = (
            await self.session.execute(
                select(func.max(WearLog.worn_date))
                .join(WearLogItem, WearLogItem.wear_log_id == WearLog.id)
                .where(
                    WearLogItem.item_id == item_id,
                    WearLog.log_type == "actual",
                    WearLog.deleted_at.is_(None),
                )
            )
        ).scalar_one()
        item = await self.session.get(Item, item_id)
        if item:
            item.last_worn_at = last

    async def _snapshot(self, worn_date: date) -> dict | None:
        profile = await self.session.get(UserProfile, self.user_id)
        if not profile or profile.latitude is None:
            return None
        return await self.weather.snapshot_for_date(float(profile.latitude), float(profile.longitude), worn_date)

    def _log_brief(self, log: WearLog) -> dict:
        cover = None
        name = None
        if log.outfit:
            name = log.outfit.name
            if log.outfit.cover_image_id:
                cover = sign_image_url(self.settings, log.outfit.cover_image_id, "200", self.user_id)
        return {
            "id": str(log.id),
            "log_type": log.log_type,
            "outfit_id": str(log.outfit_id) if log.outfit_id else None,
            "outfit_name": name,
            "cover_url": cover,
            "item_count": len(log.items or []),
            "occasions": log.occasions or [],
        }
