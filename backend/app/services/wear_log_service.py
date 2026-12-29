from __future__ import annotations

from datetime import UTC, date, datetime
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import Settings
from app.core.errors import Conflict, NotFound, ValidationFailed
from app.core.ids import uuid7
from app.core.local_time import resolve_local_now
from app.core.security import sign_image_url
from app.domain.categories import CATEGORY_BY_ID
from app.models.item import Item
from app.models.outfit import Outfit, OutfitRender
from app.models.user import User, UserProfile
from app.models.wear_log import WearLog, WearLogItem
from app.services.serializers import cost_per_wear, resolve_outfit_cover, resolve_outfit_cover_urls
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
        if not 0 <= (end - start).days < 93:
            raise ValidationFailed("日历查询需按日期先后排序，单次最多查询 93 天")
        logs = (
            await self.session.execute(
                select(WearLog)
                .where(
                    WearLog.user_id == self.user_id,
                    WearLog.deleted_at.is_(None),
                    WearLog.worn_date >= start,
                    WearLog.worn_date <= end,
                )
                .options(
                    selectinload(WearLog.items).selectinload(WearLogItem.item),
                    selectinload(WearLog.outfit).selectinload(Outfit.cover_image),
                    selectinload(WearLog.outfit)
                    .selectinload(Outfit.featured_render)
                    .selectinload(OutfitRender.image_asset),
                )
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
        for ordinal in range(start.toordinal(), end.toordinal() + 1):
            cursor = date.fromordinal(ordinal)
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
        return {"days": days}

    async def create(self, body: dict, force: bool = False) -> dict:
        worn_date = date.fromisoformat(body["worn_date"])
        log_type = body["log_type"]
        outfit_id = UUID(body["outfit_id"]) if body.get("outfit_id") else None
        item_ids = [UUID(i) for i in body.get("item_ids") or []]
        matching_outfit_id = None
        if body.get("matching_outfit_id") is not None:
            if outfit_id or not item_ids:
                raise ValidationFailed("关联搭配需要提供单品列表，不能同时指定搭配")
            try:
                matching_outfit_id = UUID(str(body["matching_outfit_id"]))
            except ValueError as exc:
                raise ValidationFailed("关联搭配参数无效") from exc
        if not outfit_id and not item_ids:
            raise ValidationFailed("请选择搭配或单品")
        if log_type not in ("actual", "planned"):
            raise ValidationFailed("请选择已穿或计划")
        if log_type == "actual":
            await self._check_date(worn_date)
        # A weather cache miss may commit the session. Finish it before taking locks.
        snapshot = await self._snapshot(worn_date)
        await self._lock_history()
        items = await self._resolve_items(outfit_id, item_ids)
        if not items:
            raise ValidationFailed("请选择有效的单品")
        # The advisor card is a snapshot. A later canvas edit must never replace its items.
        if matching_outfit_id:
            outfit = await self.session.scalar(
                select(Outfit)
                .where(
                    Outfit.id == matching_outfit_id,
                    Outfit.user_id == self.user_id,
                    Outfit.deleted_at.is_(None),
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            if outfit and {layer.item_id for layer in outfit.layers} == set(item_ids):
                outfit_id = outfit.id
        if not force:
            await self._check_duplicate(worn_date, log_type, items, outfit_id)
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
            updated = await self._sync_counts(items, outfit_id)
        await self.session.commit()
        return {
            "id": str(log.id),
            "worn_date": worn_date.isoformat(),
            "log_type": log_type,
            "items": [{"id": str(i.id), "name": i.name, "slot": slot} for i, slot in items],
            "weather_snapshot": snapshot,
            "updated_item_stats": updated,
        }

    async def confirm(self, log_id: UUID, force: bool = False) -> dict:
        day = await self.session.scalar(select(WearLog.worn_date).where(
            WearLog.id == log_id, WearLog.user_id == self.user_id, WearLog.deleted_at.is_(None),
        ))
        if not day:
            raise NotFound("WEAR_LOG_NOT_FOUND", "穿着记录不存在")
        await self._check_date(day)
        snapshot = await self._snapshot(day)
        await self._lock_history()
        log = await self._get(log_id)
        if log.log_type != "planned":
            raise ValidationFailed("仅计划穿搭可确认")
        items = await self._items_of(log)
        if not force:
            await self._check_duplicate(log.worn_date, "actual", items, log.outfit_id)
        log.log_type = "actual"
        log.confirmed_at = datetime.now(UTC)
        if snapshot:
            log.weather_snapshot = snapshot
        updated = await self._sync_counts(items, log.outfit_id)
        await self.session.commit()
        return {"id": str(log.id), "log_type": log.log_type, "updated_item_stats": updated}

    async def update(self, log_id: UUID, body: dict, force: bool = False) -> dict:
        await self._lock_history()
        log = await self._get(log_id)
        old_items = await self._items_of(log)
        old_ids = {r.item_id for r in log.items}
        old_outfit_id = log.outfit_id

        if "item_ids" in body:
            raw_ids = body.get("item_ids")
            if not isinstance(raw_ids, list) or not raw_ids:
                raise ValidationFailed("请至少保留一件单品")
            try:
                item_ids = [UUID(str(i)) for i in raw_ids]
            except (ValueError, TypeError) as exc:
                raise ValidationFailed("单品参数无效") from exc
            new_items = await self._resolve_items(None, item_ids)
            if not new_items:
                raise ValidationFailed("请选择有效的单品")
        else:
            new_items = old_items

        new_ids = {item.id for item, _ in new_items}
        items_changed = new_ids != old_ids
        next_outfit_id = None if items_changed else old_outfit_id

        if items_changed and not force:
            await self._check_duplicate(
                log.worn_date,
                log.log_type,
                new_items,
                next_outfit_id,
                exclude_log_id=log.id,
            )

        if items_changed:
            log.outfit_id = None
            new_slot_by_id = {item.id: slot for item, slot in new_items}
            kept = []
            for row in list(log.items):
                if row.item_id in new_slot_by_id:
                    row.slot = new_slot_by_id[row.item_id]
                    kept.append(row)
            log.items[:] = kept
            await self.session.flush()
            existing_ids = {row.item_id for row in log.items}
            for item, slot in new_items:
                if item.id not in existing_ids:
                    log.items.append(WearLogItem(wear_log_id=log.id, item_id=item.id, slot=slot))

        if "occasions" in body:
            log.occasions = body.get("occasions") or []
        if "location" in body:
            log.location = body.get("location")
        if "note" in body:
            log.note = body.get("note")

        updated = []
        if log.log_type == "actual" and items_changed:
            affected_by_id: dict[UUID, tuple[Item, str]] = {}
            for item, slot in old_items:
                affected_by_id[item.id] = (item, slot)
            for item, slot in new_items:
                affected_by_id[item.id] = (item, slot)
            updated = await self._sync_counts(list(affected_by_id.values()), old_outfit_id)

        await self.session.commit()
        return {
            "id": str(log.id),
            "worn_date": log.worn_date.isoformat(),
            "log_type": log.log_type,
            "outfit_id": str(log.outfit_id) if log.outfit_id else None,
            "items": [{"id": str(i.id), "name": i.name, "slot": slot} for i, slot in new_items],
            "occasions": log.occasions or [],
            "note": log.note,
            "location": log.location,
            "updated_item_stats": updated,
        }

    async def delete(self, log_id: UUID) -> dict:
        await self._lock_history()
        log = await self._get(log_id)
        items = await self._items_of(log)
        log.deleted_at = datetime.now(UTC)
        await self.session.flush()
        if log.log_type == "actual":
            await self._sync_counts(items, log.outfit_id)
        await self.session.commit()
        return {"deleted": True}

    async def suggestions(self, target: date | None = None) -> dict:
        # The server may run in UTC, so the client's local date decides what "today" is.
        today = target or date.today()
        planned = (
            await self.session.execute(
                select(WearLog)
                .where(
                    WearLog.user_id == self.user_id,
                    WearLog.worn_date == today,
                    WearLog.log_type == "planned",
                    WearLog.deleted_at.is_(None),
                )
                .options(
                    selectinload(WearLog.outfit).selectinload(Outfit.cover_image),
                    selectinload(WearLog.outfit)
                    .selectinload(Outfit.featured_render)
                    .selectinload(OutfitRender.image_asset),
                    selectinload(WearLog.items).selectinload(WearLogItem.item),
                )
                .limit(1)
            )
        ).scalar_one_or_none()
        today_actual = (
            await self.session.execute(
                select(WearLog)
                .where(
                    WearLog.user_id == self.user_id,
                    WearLog.worn_date == today,
                    WearLog.log_type == "actual",
                    WearLog.deleted_at.is_(None),
                )
                .options(
                    selectinload(WearLog.outfit).selectinload(Outfit.cover_image),
                    selectinload(WearLog.outfit)
                    .selectinload(Outfit.featured_render)
                    .selectinload(OutfitRender.image_asset),
                    selectinload(WearLog.items).selectinload(WearLogItem.item),
                )
                .order_by(WearLog.created_at.desc())
            )
        ).scalars().unique().all()
        frequent = (
            await self.session.execute(
                select(Outfit)
                .where(Outfit.user_id == self.user_id, Outfit.deleted_at.is_(None), Outfit.wear_count > 0)
                .options(
                    selectinload(Outfit.cover_image),
                    selectinload(Outfit.featured_render).selectinload(OutfitRender.image_asset),
                )
                .order_by(Outfit.wear_count.desc())
                .limit(6)
            )
        ).scalars().unique().all()
        recent = (
            await self.session.execute(
                select(Outfit)
                .where(Outfit.user_id == self.user_id, Outfit.deleted_at.is_(None))
                .options(
                    selectinload(Outfit.layers),
                    selectinload(Outfit.cover_image),
                    selectinload(Outfit.featured_render).selectinload(OutfitRender.image_asset),
                )
                .order_by(Outfit.created_at.desc())
                .limit(8)
            )
        ).scalars().unique().all()
        return {
            "planned_today": self._log_brief(planned) if planned else None,
            "today_actual": [self._log_brief(log) for log in today_actual],
            "frequent_outfits": [
                self._outfit_suggestion_card(o, size="600")
                for o in frequent
            ],
            "recent_outfits": [
                self._outfit_suggestion_card(o, size="600", include_counts=True)
                for o in recent
            ],
            "weather_recommended": [],
        }

    def _outfit_suggestion_card(self, o: Outfit, *, size: str = "600", include_counts: bool = False) -> dict:
        cover_url, _, cover_is_ai, cover_ai_mode = resolve_outfit_cover(self.settings, o, self.user_id, size=size)
        card = {
            "id": str(o.id),
            "name": o.name,
            "cover_url": cover_url,
            "cover_urls": resolve_outfit_cover_urls(self.settings, o, self.user_id, size=size),
            "cover_is_ai": cover_is_ai,
            "cover_ai_mode": cover_ai_mode,
            "wear_count": o.wear_count,
        }
        if include_counts:
            card["cover_status"] = o.cover_status
            card["item_count"] = len(o.layers or [])
        return card

    async def _lock_history(self) -> None:
        # Serialize check + write for this closet, including concurrent retries.
        await self.session.execute(select(User.id).where(User.id == self.user_id).with_for_update())

    async def _check_date(self, worn_date: date) -> None:
        profile = await self.session.get(UserProfile, self.user_id)
        today = resolve_local_now(profile.timezone if profile else None, self.settings.ASSISTANT_DAILY_DEFAULT_TIMEZONE).date()
        if worn_date > today:
            raise ValidationFailed("未来日期只能加入计划，请到当天再确认穿着")

    async def _check_duplicate(
        self,
        day: date,
        kind: str,
        items: list[tuple[Item, str]],
        outfit_id: UUID | None,
        *,
        exclude_log_id: UUID | None = None,
    ) -> None:
        logs = (await self.session.scalars(
            select(WearLog).where(
                WearLog.user_id == self.user_id, WearLog.worn_date == day,
                WearLog.log_type == kind, WearLog.deleted_at.is_(None),
            ).options(selectinload(WearLog.items))
        )).all()
        ids = {item.id for item, _ in items}
        for log in logs:
            if exclude_log_id and log.id == exclude_log_id:
                continue
            if (outfit_id and log.outfit_id == outfit_id) or {i.item_id for i in log.items} == ids:
                raise Conflict("DUPLICATE_WEAR_LOG", "这天已安排过该组合" if kind == "planned" else "这天已记录过该组合")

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
        for iid in dict.fromkeys(ids):
            item = by_id.get(iid)
            if not item:
                raise ValidationFailed("单品不存在，请重新选择")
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

    async def _sync_counts(
        self, items: list[tuple[Item, str]], outfit_id: UUID | None
    ) -> list[dict]:
        await self.session.flush()
        actual = (
            WearLog.user_id == self.user_id, WearLog.log_type == "actual", WearLog.deleted_at.is_(None),
        )
        rows = await self.session.execute(
            select(WearLogItem.item_id, func.count(), func.max(WearLog.worn_date))
            .join(WearLog).where(*actual, WearLogItem.item_id.in_([i.id for i, _ in items]))
            .group_by(WearLogItem.item_id)
        )
        by_id = {iid: (count, last) for iid, count, last in rows}
        updated = []
        for item, _ in items:
            item.wear_count, item.last_worn_at = by_id.get(item.id, (0, None))
            updated.append({
                "item_id": str(item.id), "wear_count": item.wear_count,
                "last_worn_at": item.last_worn_at.isoformat() if item.last_worn_at else None,
                "cost_per_wear": cost_per_wear(item.purchase_price, item.wear_count),
            })
        if outfit_id:
            outfit = await self.session.get(Outfit, outfit_id)
            if outfit:
                outfit.wear_count, outfit.last_worn_at = (await self.session.execute(
                    select(func.count(), func.max(WearLog.worn_date)).where(*actual, WearLog.outfit_id == outfit_id)
                )).one()
        return updated

    async def _snapshot(self, worn_date: date) -> dict | None:
        profile = await self.session.get(UserProfile, self.user_id)
        if not profile or profile.latitude is None:
            return None
        return await self.weather.snapshot_for_date(float(profile.latitude), float(profile.longitude), worn_date)

    def _log_brief(self, log: WearLog) -> dict:
        cover = None
        cover_urls = None
        name = None
        if log.outfit:
            name = log.outfit.name
            cover, _, _, _ = resolve_outfit_cover(self.settings, log.outfit, self.user_id, size="200")
            cover_urls = resolve_outfit_cover_urls(self.settings, log.outfit, self.user_id, size="200")
        brief_items = []
        for row in log.items or []:
            item = getattr(row, "item", None)
            if not item:
                continue
            asset_id = item.cutout_image_id or item.original_image_id
            thumb = sign_image_url(self.settings, asset_id, "200", self.user_id) if asset_id else None
            if not cover and thumb:
                cover = thumb
            brief_items.append({"id": str(item.id), "name": item.name, "slot": row.slot, "thumb_url": thumb})
        return {
            "id": str(log.id),
            "log_type": log.log_type,
            "outfit_id": str(log.outfit_id) if log.outfit_id else None,
            "outfit_name": name,
            "cover_url": cover,
            "cover_urls": cover_urls,
            "item_count": len(log.items or []),
            "items": brief_items,
            "occasions": log.occasions or [],
            "note": log.note,
            "location": log.location,
        }
