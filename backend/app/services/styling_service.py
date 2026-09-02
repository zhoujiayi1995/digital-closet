from __future__ import annotations

import random
from collections import defaultdict
from datetime import date
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import Settings
from app.core.errors import AppError, ValidationFailed
from app.core.ids import uuid7
from app.domain.categories import CATEGORY_BY_ID
from app.domain.enums import OCCASION_LABELS, Slot
from app.domain.outfit_rules import is_complete_outfit, placement_for_slot, validate_slot_constraints
from app.domain.temperature import BAND_BY_KEY
from app.models.ai import AIFeedback, AISuggestion, AISuggestionItem, AISuggestionOutfit
from app.models.item import Item
from app.models.user import UserProfile
from app.providers.styling.base import StylingProvider, StylingRequest
from app.services.job_service import JobService
from app.services.outfit_service import OutfitService
from app.services.serializers import serialize_item
from app.services.weather_service import WeatherService

SLOT_CAPS = {
    Slot.TOP: 8,
    Slot.BOTTOM: 6,
    Slot.ONEPIECE: 4,
    Slot.OUTER: 5,
    Slot.SHOES: 5,
    Slot.BAG: 4,
    Slot.ACCESSORY: 6,
}


class StylingService:
    def __init__(
        self,
        session: AsyncSession,
        settings: Settings,
        provider: StylingProvider,
        weather: WeatherService,
        jobs: JobService,
        user_id: UUID,
    ) -> None:
        self.session = session
        self.settings = settings
        self.provider = provider
        self.weather = weather
        self.jobs = jobs
        self.user_id = user_id

    async def suggest(self, body: dict) -> dict:
        items = await self._active_items()
        if len(items) < self.settings.AI_STYLING_MIN_ITEMS:
            raise AppError(
                "WARDROBE_TOO_SMALL",
                "衣柜单品不足，无法生成搭配",
                422,
                {"current": len(items), "required": self.settings.AI_STYLING_MIN_ITEMS},
            )
        slots = {CATEGORY_BY_ID.get(i.category_id).slot for i in items if CATEGORY_BY_ID.get(i.category_id)}
        if Slot.TOP not in slots and Slot.ONEPIECE not in slots:
            raise ValidationFailed("衣柜缺少上装或连体装", None)
        if Slot.BOTTOM not in slots and Slot.ONEPIECE not in slots:
            raise ValidationFailed("衣柜缺少下装或连体装", None)

        target = date.fromisoformat(body.get("target_date") or date.today().isoformat())
        occasion = body.get("occasion") or "commute"
        weather = await self._weather_context(target)
        band = BAND_BY_KEY.get((weather or {}).get("temperature_band") or "mild")
        must = [UUID(x) for x in body.get("must_include_item_ids") or []]
        exclude = {UUID(x) for x in body.get("exclude_item_ids") or []}
        profile = await self.session.get(UserProfile, self.user_id)
        style_hints = body.get("style_hint")
        hints = [style_hints] if style_hints else list(profile.style_tags or []) if profile else []

        candidates = self._recall(items, band, occasion, exclude, hints)
        suggestion = AISuggestion(
            id=uuid7(),
            user_id=self.user_id,
            target_date=target,
            request_context={"occasion": occasion, "weather": weather, "must": [str(x) for x in must]},
            candidate_item_ids=[c.id for c in candidates],
            provider=self.provider.name,
            model_name=self.settings.STYLING_MODEL,
            generation_mode="rule",
            status="processing",
        )
        self.session.add(suggestion)
        await self.session.flush()

        outfits = []
        mode = "rule"
        if self.settings.STYLING_ENABLED and self.settings.STYLING_API_KEY:
            try:
                alias_map, cand_payload = self._alias(candidates)
                result = await self.provider.generate_outfits(
                    StylingRequest(
                        candidates=cand_payload,
                        weather=weather or {},
                        occasion=OCCASION_LABELS.get(occasion, occasion),
                        must_include_ids=[alias_map_rev(alias_map, i) for i in must],
                        style_hints=hints,
                        count=int(body.get("count") or 3),
                    )
                )
                parsed = self._validate_model(result.outfits, alias_map, candidates, must)
                if parsed:
                    outfits = parsed
                    mode = "model"
                    suggestion.prompt_tokens = result.prompt_tokens
                    suggestion.completion_tokens = result.completion_tokens
                    suggestion.latency_ms = result.duration_ms
            except Exception:
                outfits = []
        if not outfits:
            outfits = self._rule_outfits(candidates, band, occasion, must, int(body.get("count") or 3))
            mode = "rule"

        suggestion.generation_mode = mode
        suggestion.status = "succeeded"
        for idx, outfit in enumerate(outfits):
            row = AISuggestionOutfit(
                id=uuid7(),
                suggestion_id=suggestion.id,
                title=outfit["title"][:50],
                reason=outfit["reason"][:300],
                display_order=idx,
            )
            self.session.add(row)
            await self.session.flush()
            for item in outfit["items"]:
                self.session.add(
                    AISuggestionItem(suggestion_outfit_id=row.id, item_id=item.id, slot=_slot(item))
                )
        await self.session.commit()
        return {"suggestion_id": str(suggestion.id), "job_id": str(suggestion.id), "status": "succeeded"}

    async def get(self, suggestion_id: UUID) -> dict:
        row = (
            await self.session.execute(
                select(AISuggestion)
                .where(AISuggestion.id == suggestion_id, AISuggestion.user_id == self.user_id)
                .options(selectinload(AISuggestion.outfits).selectinload(AISuggestionOutfit.items))
            )
        ).scalar_one_or_none()
        if not row:
            raise ValidationFailed("推荐不存在")
        item_ids = [it.item_id for o in row.outfits for it in o.items]
        items = {}
        if item_ids:
            fetched = (
                await self.session.execute(
                    select(Item)
                    .where(Item.id.in_(item_ids))
                    .options(selectinload(Item.cutout_image), selectinload(Item.category), selectinload(Item.tags))
                )
            ).scalars().all()
            items = {i.id: i for i in fetched}
        outfits = []
        for o in row.outfits:
            outfits.append(
                {
                    "id": str(o.id),
                    "title": o.title,
                    "reason": o.reason,
                    "items": [
                        {
                            **serialize_item(self.settings, items[it.item_id], self.user_id),
                            "slot": it.slot,
                            "thumb_url": serialize_item(self.settings, items[it.item_id], self.user_id)
                            .get("image_urls", {})
                            .get("thumb")
                            if it.item_id in items
                            else None,
                        }
                        for it in o.items
                        if it.item_id in items
                    ],
                    "adopted_outfit_id": str(o.adopted_outfit_id) if o.adopted_outfit_id else None,
                }
            )
        return {
            "id": str(row.id),
            "status": row.status,
            "generation_mode": row.generation_mode,
            "target_date": row.target_date.isoformat(),
            "context": row.request_context,
            "outfits": outfits,
        }

    async def adopt(self, suggestion_id: UUID, outfit_id: UUID, body: dict) -> dict:
        detail = await self.get(suggestion_id)
        target = next((o for o in detail["outfits"] if o["id"] == outfit_id), None)
        if not target:
            raise ValidationFailed("方案不存在")
        layers = []
        accessory_idx = 0
        for i, it in enumerate(target["items"]):
            slot = it.get("slot") or "top"
            place = placement_for_slot(slot, accessory_idx if slot == "accessory" else 0)
            if slot == "accessory":
                accessory_idx += 1
            layers.append({"item_id": it["id"], "z_index": i + 1, **place})
        action = body.get("action") or "save"
        if action == "to_canvas":
            return {"layers": layers}
        outfits = OutfitService(self.session, self.settings, self.jobs, self.user_id)
        created = await outfits.create(
            {
                "name": body.get("name") or target["title"],
                "occasions": [detail["context"].get("occasion")] if detail["context"].get("occasion") else [],
                "canvas_background": "kinari",
                "source": "ai" if detail["generation_mode"] == "model" else "rule",
                "layers": layers,
            }
        )
        row = await self.session.get(AISuggestionOutfit, outfit_id)
        if row:
            from datetime import datetime as dt

            row.adopted_outfit_id = UUID(created["id"])
            row.adopted_at = dt.utcnow()
            await self.session.commit()
        if action == "to_calendar":
            return {"outfit": created, "layers": layers}
        return created

    async def feedback(self, body: dict) -> dict:
        fb = AIFeedback(
            id=uuid7(),
            user_id=self.user_id,
            suggestion_outfit_id=UUID(body["suggestion_outfit_id"]),
            sentiment=body["sentiment"],
            reason_code=body.get("reason_code"),
            disliked_item_id=UUID(body["disliked_item_id"]) if body.get("disliked_item_id") else None,
        )
        self.session.add(fb)
        await self.session.commit()
        return {"ok": True}

    async def _active_items(self) -> list[Item]:
        return list(
            (
                await self.session.execute(
                    select(Item).where(
                        Item.user_id == self.user_id,
                        Item.deleted_at.is_(None),
                        Item.status == "active",
                    )
                )
            ).scalars().all()
        )

    async def _weather_context(self, target: date) -> dict:
        profile = await self.session.get(UserProfile, self.user_id)
        if not profile or profile.latitude is None:
            return {}
        try:
            data = await self.weather.forecast(float(profile.latitude), float(profile.longitude), self.user_id, 16)
            for d in data["daily"]:
                if d["date"] == target.isoformat():
                    return d
            if data["daily"]:
                return data["daily"][0]
        except Exception:
            return {}
        return {}

    def _recall(self, items: list[Item], band, occasion: str, exclude: set[UUID], hints: list[str]) -> list[Item]:
        warmth_min = band.warmth_min if band else 1
        warmth_max = band.warmth_max if band else 5
        scored: dict[str, list[tuple[float, Item]]] = defaultdict(list)
        for item in items:
            if item.id in exclude:
                continue
            cat = CATEGORY_BY_ID.get(item.category_id)
            if not cat or cat.slot == Slot.INTIMATE:
                continue
            warmth = item.warmth_level or cat.default_warmth or 2
            if not (warmth_min <= warmth <= warmth_max):
                continue
            occ = item.occasions or []
            if occ and occasion not in occ:
                continue
            temp_fit = 1 - abs(warmth - (band.core_warmth if band else 2)) / 4
            occ_fit = 1.0 if occasion in occ else (0.5 if not occ else 0.0)
            fresh = 1.0 if item.wear_count == 0 else min(1.0, (item.wear_count and 0.3) + 0.2)
            score = 0.3 * temp_fit + 0.2 * occ_fit + 0.2 * fresh + 0.05 * random.random()
            scored[cat.slot].append((score, item))
        picked: list[Item] = []
        for slot, cap in SLOT_CAPS.items():
            group = sorted(scored.get(slot, []), key=lambda x: -x[0])[:cap]
            picked.extend(i for _, i in group)
        return picked or items[:20]

    def _alias(self, items: list[Item]) -> tuple[dict[str, Item], list[dict]]:
        mapping = {}
        payload = []
        for idx, item in enumerate(items, start=1):
            alias = f"i{idx:02d}"
            mapping[alias] = item
            cat = CATEGORY_BY_ID.get(item.category_id)
            payload.append(
                {
                    "alias": alias,
                    "name": item.name,
                    "slot": cat.slot if cat else "top",
                    "material": item.material,
                    "warmth_level": item.warmth_level,
                    "seasons": item.seasons,
                    "occasions": item.occasions,
                }
            )
        return mapping, payload

    def _validate_model(self, outfits: list[dict], alias_map: dict[str, Item], candidates: list[Item], must: list[UUID]) -> list[dict]:
        cand_ids = {i.id for i in candidates}
        valid = []
        seen = set()
        for raw in outfits:
            ids = []
            for alias in raw.get("item_ids") or []:
                item = alias_map.get(alias)
                if item:
                    ids.append(item)
            if any(i.id not in cand_ids for i in ids):
                continue
            slots = [_slot(i) for i in ids]
            if validate_slot_constraints(slots):
                continue
            if must and any(m not in {i.id for i in ids} for m in must):
                continue
            key = tuple(sorted(str(i.id) for i in ids))
            if key in seen:
                continue
            seen.add(key)
            valid.append(
                {
                    "title": (raw.get("title") or "今日搭配")[:24],
                    "reason": (raw.get("reason") or "")[:100],
                    "items": ids,
                }
            )
        return valid

    def _rule_outfits(self, candidates: list[Item], band, occasion: str, must: list[UUID], count: int) -> list[dict]:
        by_slot: dict[str, list[Item]] = defaultdict(list)
        for item in candidates:
            by_slot[_slot(item)].append(item)
        results = []
        for i in range(count):
            chosen: list[Item] = []
            for mid in must:
                item = next((c for c in candidates if c.id == mid), None)
                if item:
                    chosen.append(item)
            use_onepiece = by_slot[Slot.ONEPIECE] and random.random() < 0.4
            if use_onepiece and not any(_slot(c) == Slot.ONEPIECE for c in chosen):
                chosen.append(random.choice(by_slot[Slot.ONEPIECE]))
            else:
                if not any(_slot(c) == Slot.BOTTOM for c in chosen) and by_slot[Slot.BOTTOM]:
                    chosen.append(random.choice(by_slot[Slot.BOTTOM]))
                if not any(_slot(c) == Slot.TOP for c in chosen) and by_slot[Slot.TOP]:
                    chosen.append(random.choice(by_slot[Slot.TOP]))
            if band and band.needs_outer and by_slot[Slot.OUTER]:
                chosen.append(by_slot[Slot.OUTER][0])
            if by_slot[Slot.SHOES]:
                chosen.append(random.choice(by_slot[Slot.SHOES]))
            if by_slot[Slot.BAG] and random.random() < 0.6:
                chosen.append(random.choice(by_slot[Slot.BAG]))
            unique = list({c.id: c for c in chosen}.values())
            if not is_complete_outfit([_slot(c) for c in unique]):
                continue
            band_name = band.name_zh if band else "今日"
            title = ["基础通勤", "轻松日常", "利落出门", "舒适组合"][i % 4]
            reason = f"今天{band_name}，按温度与场合从衣柜中组合的基础推荐。"
            results.append({"title": title, "reason": reason, "items": unique})
        return results[:count] or results


def _slot(item: Item) -> str:
    cat = CATEGORY_BY_ID.get(item.category_id)
    return cat.slot if cat else "top"


def alias_map_rev(alias_map: dict[str, Item], item_id: UUID) -> str:
    for alias, item in alias_map.items():
        if item.id == item_id:
            return alias
    return ""
