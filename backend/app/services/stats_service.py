from __future__ import annotations

from collections import Counter, defaultdict
from datetime import date, timedelta
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.core.local_time import resolve_local_now
from app.core.security import sign_image_url
from app.domain.categories import CATEGORY_BY_ID, PENDING_CATEGORY_ID, effective_warmth
from app.domain.colors import color_payload
from app.domain.enums import ItemStatus, Slot
from app.domain.temperature import BAND_BY_KEY, TEMPERATURE_BANDS
from app.models.item import Item
from app.models.outfit import Outfit
from app.models.user import UserProfile, UserSettings
from app.models.wear_log import WearLog, WearLogItem
from app.services.serializers import cost_per_wear, money


# Bags and accessories mostly default to warmth 1 and would hide real gaps in hot weather.
WARMTH_RELEVANT_SLOTS = {Slot.TOP, Slot.BOTTOM, Slot.OUTER, Slot.ONEPIECE, Slot.SHOES}
UTILIZATION_WINDOW_DAYS = 365


def dormant_cutoff_date(today: date, threshold_days: int) -> date:
    """Items with last_worn_at earlier than this date fall outside the active window."""
    return today - timedelta(days=max(threshold_days - 1, 0))


def _gap_level(available: int) -> str | None:
    if available < 4:
        return "severe"
    return "few" if available <= 8 else None


class StatsService:
    def __init__(self, session: AsyncSession, settings: Settings, user_id: UUID) -> None:
        self.session = session
        self.settings = settings
        self.user_id = user_id

    async def overview(self) -> dict:
        items = (
            await self.session.execute(
                select(Item).where(Item.user_id == self.user_id, Item.deleted_at.is_(None))
            )
        ).scalars().all()
        counted = [i for i in items if i.status in ("active", "stored", "pending_disposal")]
        active = [i for i in counted if i.status == "active"]
        stored = [i for i in counted if i.status == "stored"]
        eligible = [i for i in counted if i.status in ("active", "stored")]
        disposed = [i for i in items if i.status == "disposed"]
        total_value = sum((i.purchase_price or Decimal("0")) for i in counted)
        without_price = sum(1 for i in counted if i.purchase_price is None)
        profile = await self.session.get(UserProfile, self.user_id)
        today = resolve_local_now(profile.timezone if profile else None, self.settings.ASSISTANT_DAILY_DEFAULT_TIMEZONE).date()
        cutoff = today - timedelta(days=UTILIZATION_WINDOW_DAYS - 1)
        worn_365 = {
            r[0]
            for r in (
                await self.session.execute(
                    select(WearLogItem.item_id)
                    .join(WearLog)
                    .where(
                        WearLog.user_id == self.user_id,
                        WearLog.log_type == "actual",
                        WearLog.deleted_at.is_(None),
                        WearLog.worn_date.between(cutoff, today),
                    )
                )
            ).all()
        }
        eligible_ids = {i.id for i in eligible}
        worn_in_eligible = len(eligible_ids & worn_365)
        rate = (worn_in_eligible / len(eligible)) if eligible else 0
        never_worn = sum(1 for i in active if i.wear_count == 0)
        settings = await self.session.get(UserSettings, self.user_id)
        threshold = (
            settings.dormant_threshold_days
            if settings and settings.dormant_threshold_days
            else self.settings.DORMANT_DEFAULT_DAYS
        )
        dormant_cut = dormant_cutoff_date(today, threshold)
        dormant = sum(
            1
            for i in active
            if i.wear_count > 0 and (i.last_worn_at is None or i.last_worn_at < dormant_cut)
        )
        priced_worn = [i for i in counted if i.purchase_price and i.wear_count > 0]
        avg_cpw = None
        if priced_worn:
            avg_cpw = sum(i.purchase_price / i.wear_count for i in priced_worn) / len(priced_worn)
        total_wears = sum(i.wear_count for i in counted)
        outfits = (
            await self.session.execute(
                select(func.count()).select_from(Outfit).where(Outfit.user_id == self.user_id, Outfit.deleted_at.is_(None))
            )
        ).scalar_one()
        return {
            "wardrobe": {
                "total_items": len(counted),
                "active_items": len(active),
                "stored_items": len(stored),
                "disposed_items": len(disposed),
                "total_value": money(total_value),
                "currency": "CNY",
                "items_without_price": without_price,
            },
            "utilization": {
                "window_days": UTILIZATION_WINDOW_DAYS,
                "rate_365d": round(rate, 4),
                "worn_items_365d": worn_in_eligible,
                "eligible_items": len(eligible),
                "never_worn_count": never_worn,
                "dormant_count": dormant,
                "dormant_threshold_days": threshold,
            },
            "cost": {
                "average_cost_per_wear": f"{avg_cpw:.2f}" if avg_cpw is not None else None,
                "total_wears": total_wears,
            },
            "trend": [],
            "total_outfits": outfits,
        }

    async def distribution(self, dimension: str, level: int = 1) -> dict:
        items = (
            await self.session.execute(
                select(Item).where(
                    Item.user_id == self.user_id,
                    Item.deleted_at.is_(None),
                    Item.status.in_(["active", "stored", "pending_disposal"]),
                )
            )
        ).scalars().all()
        buckets: dict[str, dict] = {}
        for item in items:
            keys: list[tuple[str, str]] = []
            if dimension == "category":
                leaf = CATEGORY_BY_ID.get(item.category_id)
                cid = item.category_id
                label = leaf.name_zh if leaf else "未知"
                if leaf and level == 1:
                    p = CATEGORY_BY_ID.get(leaf.parent_id) if leaf.parent_id else None
                    g = CATEGORY_BY_ID.get(p.parent_id) if p and p.parent_id else None
                    node = g or p or leaf
                    cid = node.id
                    label = node.name_zh
                keys = [(str(cid), label)]
            elif dimension == "color":
                if item.primary_color:
                    c = color_payload(item.primary_color)
                    keys = [(item.primary_color, c["name_zh"] if c else item.primary_color)]
            elif dimension == "season":
                keys = [(s, s) for s in (item.seasons or [])]
            elif dimension == "occasion":
                keys = [(o, o) for o in (item.occasions or [])]
            elif dimension == "warmth":
                if item.warmth_level:
                    keys = [(str(item.warmth_level), f"{item.warmth_level} 级")]
            elif dimension == "brand":
                if item.brand:
                    keys = [(item.brand, item.brand)]
            for key, label in keys:
                b = buckets.setdefault(key, {"key": key, "label": label, "count": 0, "total_value": Decimal("0")})
                b["count"] += 1
                b["total_value"] += item.purchase_price or Decimal("0")
        total = len(items) or 1
        out = []
        for b in sorted(buckets.values(), key=lambda x: -x["count"]):
            out.append(
                {
                    "key": b["key"],
                    "label": b["label"],
                    "count": b["count"],
                    "percentage": round(b["count"] / total, 4),
                    "total_value": money(b["total_value"]),
                }
            )
        return {"dimension": dimension, "total": len(items), "buckets": out}

    async def items(self, kind: str) -> dict:
        settings = await self.session.get(UserSettings, self.user_id)
        threshold = (
            settings.dormant_threshold_days
            if settings and settings.dormant_threshold_days
            else self.settings.DORMANT_DEFAULT_DAYS
        )
        items = (
            await self.session.execute(
                select(Item).where(
                    Item.user_id == self.user_id,
                    Item.deleted_at.is_(None),
                    Item.status == ItemStatus.ACTIVE,
                )
            )
        ).scalars().all()
        profile = await self.session.get(UserProfile, self.user_id)
        today = resolve_local_now(profile.timezone if profile else None, self.settings.ASSISTANT_DAILY_DEFAULT_TIMEZONE).date()
        dormant_cut = dormant_cutoff_date(today, threshold)
        if kind == "never_worn":
            picked = [i for i in items if i.wear_count == 0]
        elif kind == "dormant":
            picked = [i for i in items if i.wear_count > 0 and (not i.last_worn_at or i.last_worn_at < dormant_cut)]
        elif kind == "most_worn":
            picked = sorted(items, key=lambda i: -i.wear_count)[:30]
        elif kind == "least_worn":
            picked = sorted([i for i in items if i.wear_count > 0], key=lambda i: i.wear_count)[:30]
        elif kind == "best_cpw":
            priced = [i for i in items if i.purchase_price and i.wear_count > 0]
            picked = sorted(priced, key=lambda i: i.purchase_price / i.wear_count)[:30]
        elif kind == "worst_cpw":
            priced = [i for i in items if i.purchase_price and i.wear_count >= 0]
            picked = sorted(priced, key=lambda i: -(float(i.purchase_price) / max(i.wear_count, 1)))[:30]
        else:
            picked = items[:30]
        return {
            "type": kind,
            "items": [
                {
                    "id": str(i.id),
                    "name": i.name,
                    "purchase_price": money(i.purchase_price),
                    "wear_count": i.wear_count,
                    "cost_per_wear": cost_per_wear(i.purchase_price, i.wear_count) or ("尚未穿着" if i.wear_count == 0 else None),
                    "last_worn_at": i.last_worn_at.isoformat() if i.last_worn_at else None,
                    "thumb_url": self._thumb_url(i),
                }
                for i in picked
            ],
        }

    async def temperature(self) -> dict:
        rows = (
            await self.session.execute(
                select(WearLog.id, WearLog.weather_snapshot).where(
                    WearLog.user_id == self.user_id,
                    WearLog.log_type == "actual",
                    WearLog.deleted_at.is_(None),
                )
            )
        ).all()
        # A JSON null snapshot is not SQL NULL, so filter on the band key itself.
        band_by_log = {
            log_id: snapshot["temperature_band"]
            for log_id, snapshot in rows
            if snapshot and snapshot.get("temperature_band") in BAND_BY_KEY
        }
        sample = len(band_by_log)
        required = self.settings.TEMPERATURE_INSIGHT_MIN_SAMPLES
        if sample < required:
            return {"sufficient": False, "sample_size": sample, "required": required}

        active = (
            await self.session.execute(
                select(Item).where(
                    Item.user_id == self.user_id,
                    Item.deleted_at.is_(None),
                    Item.status == ItemStatus.ACTIVE,
                    Item.category_id != PENDING_CATEGORY_ID,
                )
            )
        ).scalars().all()
        clothing = [
            i
            for i in active
            if (cat := CATEGORY_BY_ID.get(i.category_id)) and cat.slot in WARMTH_RELEVANT_SLOTS
        ]
        by_id = {i.id: i for i in clothing}
        worn_rows = (
            await self.session.execute(
                select(WearLogItem.wear_log_id, WearLogItem.item_id)
                .join(WearLog, WearLog.id == WearLogItem.wear_log_id)
                .where(
                    WearLog.user_id == self.user_id,
                    WearLog.log_type == "actual",
                    WearLog.deleted_at.is_(None),
                )
            )
        ).all()
        log_counts = Counter(band_by_log.values())
        item_counts: dict[str, Counter] = defaultdict(Counter)
        for log_id, item_id in worn_rows:
            band_key = band_by_log.get(log_id)
            if band_key and item_id in by_id:
                item_counts[band_key][item_id] += 1

        bands = []
        for band in TEMPERATURE_BANDS:
            worn = log_counts.get(band.key, 0)
            if not worn:
                continue
            available = sum(
                1
                for i in clothing
                if band.warmth_min <= effective_warmth(i.warmth_level, i.category_id) <= band.warmth_max
            )
            bands.append(
                {
                    "band": band.key,
                    "band_text": band.name_zh,
                    "range": {"min": band.min_temp, "max": band.max_temp},
                    "wear_count": worn,
                    "top_items": [
                        {
                            "id": str(item_id),
                            "name": by_id[item_id].name,
                            "thumb_url": self._thumb_url(by_id[item_id]),
                            "count": count,
                        }
                        for item_id, count in item_counts[band.key].most_common(3)
                    ],
                    "available_items": available,
                    "gap_warning": _gap_level(available) is not None,
                    "gap_level": _gap_level(available),
                }
            )
        return {"sufficient": True, "sample_size": sample, "bands": bands}

    def _thumb_url(self, item: Item) -> str | None:
        asset_id = item.cutout_image_id or item.original_image_id
        return sign_image_url(self.settings, asset_id, "200", self.user_id) if asset_id else None

    async def sustainability(self) -> dict:
        items = (
            await self.session.execute(
                select(Item).where(Item.user_id == self.user_id, Item.deleted_at.is_(None), Item.status == "active")
            )
        ).scalars().all()
        reached = [i for i in items if i.wear_count >= 30]
        return {
            "goal": 30,
            "reached_count": len(reached),
            "reached_ratio": (len(reached) / len(items)) if items else 0,
            "progress": [
                {
                    "id": str(i.id),
                    "name": i.name,
                    "wear_count": i.wear_count,
                    "ratio": min(1, i.wear_count / 30),
                    "thumb_url": self._thumb_url(i),
                }
                for i in sorted(items, key=lambda x: -x.wear_count)[:20]
            ],
        }
