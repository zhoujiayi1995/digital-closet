from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.domain.categories import CATEGORY_BY_ID
from app.domain.colors import color_payload
from app.domain.enums import ItemStatus
from app.models.item import Item
from app.models.outfit import Outfit
from app.models.user import UserSettings
from app.models.wear_log import WearLog, WearLogItem
from app.services.serializers import cost_per_wear, money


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
        disposed = [i for i in items if i.status == "disposed"]
        total_value = sum((i.purchase_price or Decimal("0")) for i in counted)
        without_price = sum(1 for i in counted if i.purchase_price is None)
        cutoff = date.today() - timedelta(days=90)
        worn_90 = {
            r[0]
            for r in (
                await self.session.execute(
                    select(WearLogItem.item_id)
                    .join(WearLog)
                    .where(
                        WearLog.user_id == self.user_id,
                        WearLog.log_type == "actual",
                        WearLog.deleted_at.is_(None),
                        WearLog.worn_date >= cutoff,
                    )
                )
            ).all()
        }
        active_ids = {i.id for i in active}
        worn_in_active = len(active_ids & worn_90)
        rate = (worn_in_active / len(active)) if active else 0
        never_worn = sum(1 for i in active if i.wear_count == 0)
        settings = await self.session.get(UserSettings, self.user_id)
        threshold = settings.dormant_threshold_days if settings else 90
        dormant_cut = date.today() - timedelta(days=threshold)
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
                "rate_90d": round(rate, 4),
                "worn_items_90d": worn_in_active,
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
        threshold = settings.dormant_threshold_days if settings else 90
        items = (
            await self.session.execute(
                select(Item).where(
                    Item.user_id == self.user_id,
                    Item.deleted_at.is_(None),
                    Item.status == ItemStatus.ACTIVE,
                )
            )
        ).scalars().all()
        dormant_cut = date.today() - timedelta(days=threshold)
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
                }
                for i in picked
            ],
        }

    async def temperature(self) -> dict:
        sample = (
            await self.session.execute(
                select(func.count()).select_from(WearLog).where(
                    WearLog.user_id == self.user_id,
                    WearLog.log_type == "actual",
                    WearLog.deleted_at.is_(None),
                    WearLog.weather_snapshot.is_not(None),
                )
            )
        ).scalar_one()
        required = self.settings.TEMPERATURE_INSIGHT_MIN_SAMPLES
        if sample < required:
            return {"sufficient": False, "sample_size": sample, "required": required}
        return {"sufficient": True, "sample_size": sample, "bands": []}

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
                {"id": str(i.id), "name": i.name, "wear_count": i.wear_count, "ratio": min(1, i.wear_count / 30)}
                for i in sorted(items, key=lambda x: -x.wear_count)[:20]
            ],
        }
