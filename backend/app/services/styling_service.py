from __future__ import annotations

import asyncio
import hashlib
import json
import random
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from uuid import UUID

import structlog
from pydantic import ValidationError
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import Settings
from app.core.errors import AppError, ValidationFailed
from app.core.ids import uuid7
from app.core.rate_limit import RateLimiter
from app.domain.categories import CATEGORY_BY_ID, effective_warmth
from app.domain.colors import COLOR_BY_KEY, NEUTRAL_KEYS, colors_compatible
from app.domain.enums import (
    ADJACENT_OCCASIONS,
    MATERIAL_LABELS,
    OCCASION_LABELS,
    SEASON_LABELS,
    SLOT_LABELS,
    STYLE_LABELS,
    JobType,
    Slot,
    TemperatureBand,
)
from app.domain.outfit_rules import (
    color_clash,
    compose_outfit_layout,
    select_backdrop_for_outfit,
    validate_slot_constraints,
)
from app.domain.styling import (
    NON_THERMAL_IDS,
    STYLING_IDS,
    SUN_IDS,
    WEATHER_SENSITIVE_IDS,
    avoid_suede,
    styling_band,
    warmth_gap,
)
from app.domain.temperature import TemperatureBandDef, build_advice
from app.domain.weather_codes import lookup_weather_code
from app.models.ai import AIFeedback, AISuggestion, AISuggestionItem, AISuggestionOutfit
from app.models.item import Item
from app.models.user import UserProfile
from app.providers.styling.base import StylingProvider, StylingRequest
from app.schemas.styling import FeedbackIn
from app.services.ai_preferences import ai_enabled
from app.services.job_service import JobService
from app.services.outfit_service import OutfitService
from app.services.serializers import serialize_item
from app.services.wardrobe_note_service import WardrobeNoteService
from app.services.weather_service import WeatherService

logger = structlog.get_logger(__name__)

SLOT_CAPS = {
    Slot.TOP: 8,
    Slot.BOTTOM: 6,
    Slot.ONEPIECE: 4,
    Slot.OUTER: 5,
    Slot.SHOES: 5,
    Slot.BAG: 4,
    Slot.ACCESSORY: 6,
}

WARNING_MESSAGES: dict[str, str] = {
    "missing_outer": "当前温度建议搭配外套，但衣柜里暂未找到合适厚度的外套",
    "low_diversity": "当前温度带下可选单品较少，建议补充录入或调整厚薄标记",
    "relaxed_filters": "当前条件下精选单品不足，已自动放宽部分场合或温区限制",
}


TODAY_MAX_OUTFITS = 4
# A never-worn item is worth surfacing even right after it was added.
NEVER_WORN_IDLE_DAYS = 60
# Below this, "not worn for N days" is ordinary rotation and not worth pointing out.
IDLE_MENTION_DAYS = 14


class StylingService:
    def __init__(
        self,
        session: AsyncSession,
        settings: Settings,
        provider: StylingProvider,
        weather: WeatherService,
        jobs: JobService,
        user_id: UUID,
        redis=None,
    ) -> None:
        self.session = session
        self.settings = settings
        self.provider = provider
        self.weather = weather
        self.jobs = jobs
        self.user_id = user_id
        self.redis = redis

    async def suggest(self, body: dict) -> dict:
        await self._enforce_rate_limit()

        items = [i for i in await self._active_items() if _eligible(i)]
        if len(items) < self.settings.AI_STYLING_MIN_ITEMS:
            raise AppError(
                "WARDROBE_TOO_SMALL",
                "衣柜单品不足，无法生成搭配",
                422,
                {"current": len(items), "required": self.settings.AI_STYLING_MIN_ITEMS},
            )
        slots = {_slot(i) for i in items}
        if Slot.TOP not in slots and Slot.ONEPIECE not in slots:
            raise ValidationFailed("衣柜缺少上装或连体装", None)
        if Slot.BOTTOM not in slots and Slot.ONEPIECE not in slots:
            raise ValidationFailed("衣柜缺少下装或连体装", None)

        target = date.fromisoformat(body.get("target_date") or date.today().isoformat())
        occasion = body.get("occasion") or "commute"
        must = _request_ids(body.get("must_include_item_ids"))
        exclude = set(_request_ids(body.get("exclude_item_ids")))
        _validate_must(items, must, exclude)
        style_hint = (body.get("style_hint") or "").strip() or None
        user_note = (body.get("user_note") or "").strip()[:120] or None
        count = max(1, min(4, int(body.get("count") or 3)))
        force_refresh = bool(body.get("force_refresh"))

        profile = await self.session.get(UserProfile, self.user_id)
        weather, city_name = await self._weather_context(target, profile)
        band = styling_band(weather)
        hints = [style_hint] if style_hint else (list(profile.style_tags or []) if profile else [])

        use_model = bool(self.settings.STYLING_ENABLED and self.settings.STYLING_API_KEY and await ai_enabled(self.session, self.user_id))
        personal_notes = await self._load_personal_notes() if use_model else []
        notes_fp = WardrobeNoteService.fingerprint(personal_notes)
        cache_key = self._cache_key(
            target, occasion, must, exclude, style_hint, user_note, count, notes_fp=notes_fp,
            context=(weather, hints, sorted((str(i.id), str(getattr(i, "updated_at", ""))) for i in items)),
        )
        if use_model and self.jobs is not None and self.jobs.redis is not None:
            # Serialize the cache/active check with reservation and durable enqueue.
            await self.session.get(UserProfile, self.user_id, with_for_update=True)
        if use_model and not force_refresh and self.redis is not None and self.settings.STYLING_CACHE_TTL > 0:
            cached_id = await self.redis.get(cache_key)
            if cached_id:
                try:
                    existing = await self.session.get(AISuggestion, UUID(cached_id))
                    if existing and existing.user_id == self.user_id and existing.status == "succeeded":
                        return {
                            "suggestion_id": str(existing.id),
                            "job_id": None,
                            "status": "succeeded",
                            "cached": True,
                        }
                except Exception:
                    pass

        # Reuse an identical in-flight styling job to avoid duplicate LLM calls on double-tap
        if use_model and self.jobs is not None and self.jobs.redis is not None:
            active_jobs = await self.jobs.list_active(self.user_id, job_types=[JobType.AI_STYLING])
            for aj in active_jobs:
                if (aj.payload or {}).get("cache_key") == cache_key and aj.target_id:
                    pos, wait = await self.jobs.queue_meta(aj)
                    return {
                        "suggestion_id": str(aj.target_id),
                        "job_id": str(aj.id),
                        "status": aj.status,
                        "queue_position": pos,
                        "estimated_wait_seconds": wait,
                        "cached": False,
                    }


        signals = await self._load_feedback_signals()
        scores: dict[UUID, float] = {}
        candidates, warnings = self._recall(
            items, band, weather, occasion, exclude, hints, must, signals, scores=scores, today=target,
        )

        if use_model:
            await self._charge_model_quota()
        can_enqueue = bool(use_model and self.jobs is not None and self.jobs.redis is not None)

        suggestion = AISuggestion(
            id=uuid7(),
            user_id=self.user_id,
            target_date=target,
            request_context={
                "occasion": occasion,
                "weather": weather,
                "city_name": city_name,
                "must": [str(x) for x in must],
                "exclude": [str(x) for x in exclude],
                "style_hints": hints,
                "user_note": user_note,
                "count": count,
                "cache_key": cache_key,
            },
            candidate_item_ids=[c.id for c in candidates],
            provider=self.provider.name,
            model_name=self.settings.STYLING_MODEL,
            generation_mode="model" if use_model else "rule",
            status="pending" if can_enqueue else "processing",
            warnings=warnings,
        )
        self.session.add(suggestion)
        await self.session.flush()

        if can_enqueue:
            job = await self.jobs.enqueue(
                user_id=self.user_id,
                job_type=JobType.AI_STYLING,
                target_type="suggestion",
                target_id=suggestion.id,
                payload={
                    "suggestion_id": str(suggestion.id),
                    "target_date": target.isoformat(),
                    "occasion": occasion,
                    "city_name": city_name,
                    "weather": weather,
                    "must": [str(x) for x in must],
                    "hints": hints,
                    "user_note": user_note,
                    "count": count,
                    "cache_key": cache_key,
                },
            )
            pos, wait = await self.jobs.queue_meta(job)
            return {
                "suggestion_id": str(suggestion.id),
                "job_id": str(job.id),
                "status": job.status,
                "queue_position": pos,
                "estimated_wait_seconds": wait,
                "cached": False,
            }

        await self._run_and_persist_suggestion(
            suggestion=suggestion,
            candidates=candidates,
            weather=weather,
            city_name=city_name,
            target_date=target.isoformat(),
            occasion=occasion,
            must=must,
            hints=hints,
            user_note=user_note,
            band=band,
            count=count,
            cache_key=cache_key,
            signals=signals,
            scores=scores,
        )
        return {
            "suggestion_id": str(suggestion.id),
            "job_id": None,
            "status": suggestion.status,
            "cached": False,
        }

    async def execute_suggestion(self, suggestion_id: UUID, *, payload: dict | None = None, job=None) -> dict:
        suggestion = await self.session.get(AISuggestion, suggestion_id)
        if not suggestion or suggestion.user_id != self.user_id:
            raise ValidationFailed("推荐不存在")

        suggestion.status = "processing"
        await self._set_job_progress(job, 15)

        ctx = {**(suggestion.request_context or {}), **(payload or {})}
        target_date = str(ctx.get("target_date") or suggestion.target_date.isoformat())
        occasion = str(ctx.get("occasion") or "commute")
        weather = ctx.get("weather") or {}
        city_name = str(ctx.get("city_name") or "")
        must = [UUID(str(x)) for x in (ctx.get("must") or []) if x]
        hints = list(ctx.get("hints") or ctx.get("style_hints") or [])
        user_note = ctx.get("user_note")
        count = max(1, min(4, int(ctx.get("count") or 3)))
        cache_key = ctx.get("cache_key")
        band = styling_band(weather)

        # Recheck edits made while queued without expanding beyond the original shortlist.
        items = await self._load_candidates_by_ids(suggestion.candidate_item_ids or [])
        signals = await self._load_feedback_signals()
        scores: dict[UUID, float] = {}
        candidates, warnings = self._recall(
            items, band, weather, occasion, set(_request_ids(ctx.get("exclude"))), hints,
            must, signals, scores=scores, today=date.fromisoformat(target_date),
        )
        suggestion.warnings = warnings
        outfits = await self._run_and_persist_suggestion(
            suggestion=suggestion,
            candidates=candidates,
            weather=weather,
            city_name=city_name,
            target_date=target_date,
            occasion=occasion,
            must=must,
            hints=hints,
            user_note=user_note,
            band=band,
            count=count,
            cache_key=cache_key,
            signals=signals,
            scores=scores,
            job=job,
        )
        return {
            "suggestion_id": str(suggestion.id),
            "generation_mode": suggestion.generation_mode,
            "model_name": suggestion.model_name if suggestion.generation_mode == "model" else "rule",
            "outfits_count": len(outfits),
            "latency_ms": suggestion.latency_ms,
            "retry_count": suggestion.retry_count,
        }

    async def _run_and_persist_suggestion(
        self,
        *,
        suggestion: AISuggestion,
        candidates: list[Item],
        weather: dict,
        city_name: str,
        target_date: str,
        occasion: str,
        must: list[UUID],
        hints: list[str],
        user_note: str | None,
        band,
        count: int,
        cache_key: str | None,
        signals: dict,
        scores: dict[UUID, float],
        job=None,
    ) -> list[dict]:
        few_shot = await self._load_few_shot_examples()
        personal_notes = await self._load_personal_notes()
        outfits: list[dict] = []
        mode = "rule"
        if self.settings.STYLING_ENABLED and self.settings.STYLING_API_KEY and await ai_enabled(self.session, self.user_id):
            async def _on_attempt(attempt: int) -> None:
                # 35% on first LLM call, 62% on retry 1, 78% on retry 2
                steps = (35, 62, 78)
                pct = steps[min(attempt, len(steps) - 1)]
                await self._set_job_progress(job, pct)

            outfits, meta = await self._run_model_with_retries(
                candidates=candidates,
                weather=weather,
                city_name=city_name,
                target_date=target_date,
                occasion=occasion,
                must=must,
                hints=hints,
                user_note=user_note,
                personal_notes=personal_notes,
                few_shot=few_shot,
                band=band,
                count=count,
                on_attempt=_on_attempt,
            )
            suggestion.prompt_tokens = meta.get("prompt_tokens")
            suggestion.completion_tokens = meta.get("completion_tokens")
            suggestion.latency_ms = meta.get("latency_ms")
            suggestion.retry_count = meta.get("retry_count", 0)
            suggestion.raw_response = meta.get("raw_response")
            suggestion.prompt_version = meta.get("prompt_version")
            suggestion.error_code = meta.get("error_code")
            if outfits:
                mode = "model"

        if not outfits:
            outfits = self._rule_outfits(
                candidates,
                band,
                weather,
                occasion,
                must,
                count,
                signals.get("clashed_color_pairs") or set(),
                scores=scores,
            )
            mode = "rule"
        if not outfits:
            raise ValidationFailed("当前条件下无法组成完整搭配，请调整必穿单品或场合")

        await self._set_job_progress(job, 90)
        await self.session.execute(
            delete(AISuggestionOutfit).where(AISuggestionOutfit.suggestion_id == suggestion.id)
        )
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
        commit = getattr(self.session, "commit", None)
        if commit is not None:
            await commit()

        if cache_key and self.redis is not None and self.settings.STYLING_CACHE_TTL > 0 and mode == "model":
            try:
                await self.redis.setex(cache_key, self.settings.STYLING_CACHE_TTL, str(suggestion.id))
            except Exception as exc:
                logger.warning("styling_cache_write_failed", error=str(exc))

        return outfits

    async def _load_candidates_by_ids(self, item_ids: list[UUID]) -> list[Item]:
        if not item_ids:
            return []
        rows = (
            await self.session.execute(
                select(Item)
                .where(
                    Item.id.in_(item_ids),
                    Item.user_id == self.user_id,
                    Item.deleted_at.is_(None),
                    Item.status == "active",
                )
                .options(selectinload(Item.tags))
            )
        ).scalars().all()
        by_id = {it.id: it for it in rows}
        return [by_id[iid] for iid in item_ids if iid in by_id]

    async def _set_job_progress(self, job, progress: int) -> None:
        if job is None:
            return
        job.progress = max(0, min(100, int(progress)))
        commit = getattr(self.session, "commit", None)
        if commit is not None:
            await commit()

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
        items = await self._load_display_items([it.item_id for o in row.outfits for it in o.items])
        occ_hint = (row.request_context or {}).get("occasion")
        occ_list = [occ_hint] if occ_hint else []
        outfits = [
            {
                "id": str(o.id),
                "title": o.title,
                "reason": o.reason,
                **self._present_outfit([(items[it.item_id], it.slot) for it in o.items if it.item_id in items], occ_list),
                "adopted_outfit_id": str(o.adopted_outfit_id) if o.adopted_outfit_id else None,
            }
            for o in row.outfits
        ]
        warning_list = [
            {"code": w, "message": WARNING_MESSAGES.get(w, w)}
            for w in (row.warnings or [])
        ]
        if row.generation_mode == "rule" and (row.request_context or {}).get("user_note"):
            warning_list.append({
                "code": "note_not_applied",
                "message": "本次使用本地规则，未采用文字需求。可指定必穿单品后重新生成。",
            })
        return {
            "id": str(row.id),
            "status": row.status,
            "error_code": row.error_code,
            "generation_mode": row.generation_mode,
            "model_name": row.model_name if row.generation_mode == "model" else "rule",
            "retry_count": row.retry_count,
            "target_date": row.target_date.isoformat(),
            "context": row.request_context,
            "warnings": warning_list,
            "outfits": outfits,
        }

    async def _load_display_items(self, item_ids: list[UUID]) -> dict[UUID, Item]:
        if not item_ids:
            return {}
        fetched = (
            await self.session.execute(
                select(Item)
                .where(Item.id.in_(item_ids), Item.user_id == self.user_id)
                .options(
                    selectinload(Item.cutout_image),
                    selectinload(Item.original_image),
                    selectinload(Item.category),
                    selectinload(Item.tags),
                )
            )
        ).scalars().all()
        return {i.id: i for i in fetched}

    def _present_outfit(self, pairs: list[tuple[Item, str]], occasions: list[str]) -> dict:
        serialized_items = []
        meta_items = []
        for item, slot in pairs:
            ser = serialize_item(self.settings, item, self.user_id)
            serialized_items.append(
                {**ser, "slot": slot, "thumb_url": (ser.get("image_urls") or {}).get("thumb")}
            )
            dims = ser.get("image_dimensions") or {}
            meta_items.append(
                {
                    "item_id": ser["id"],
                    "slot": slot,
                    "width": dims.get("w"),
                    "height": dims.get("h"),
                    "primary_color": (ser.get("primary_color") or {}).get("key"),
                    "material": ser.get("material"),
                    "occasions": ser.get("occasions") or [],
                    "seasons": ser.get("seasons") or [],
                    "tags": [t["name"] for t in (ser.get("tags") or [])],
                }
            )
        return {
            "items": serialized_items,
            "suggested_background": select_backdrop_for_outfit(meta_items, occasions=occasions),
            "suggested_layers": compose_outfit_layout(meta_items),
        }

    async def today(self, target: date, occasion: str | None = None) -> dict:
        """Rule-only picks for the home page: no model call, no job, no rate-limit cost."""
        occasion = occasion or ("commute" if target.weekday() < 5 else "casual")
        if occasion not in OCCASION_LABELS:
            raise ValidationFailed("请选择有效的场合", [{"field": "occasion", "message": "场合不存在"}])

        def respond(status: str, *, weather: dict | None = None, **extra) -> dict:
            return {
                "date": target.isoformat(),
                "status": status,
                "occasion": occasion,
                "weather": weather,
                "missing_slots": [],
                "outfits": [],
                **extra,
            }

        # Sorted so the seeded random source always sees the same order.
        items = sorted(
            (i for i in await self._active_items() if _eligible(i)),
            key=lambda i: str(i.id),
        )
        if missing := _missing_core_slots(items):
            return respond("not_enough_items", missing_slots=missing)

        profile = await self.session.get(UserProfile, self.user_id)
        if not profile or profile.latitude is None:
            return respond("no_city")
        weather, city_name = await self._weather_context(target, profile)
        band = styling_band(weather)
        if not band or weather.get("date") != target.isoformat():
            return respond("weather_unavailable")
        weather_brief = {
            "city_name": city_name,
            "apparent_temp_min": weather.get("apparent_temp_min"),
            "apparent_temp_max": weather.get("apparent_temp_max"),
            "temperature_band": band.key,
            "temperature_band_text": band.name_zh,
            "needs_outer": band.needs_outer,
        }

        wearable = [i for i in items if _weather_gap(i, band, weather) <= 1]
        if missing := _missing_core_slots(wearable):
            return respond("no_match", weather=weather_brief, missing_slots=missing)

        rng = random.Random(f"{self.user_id}:{target.isoformat()}:{occasion}")
        signals = await self._load_feedback_signals()
        scores: dict[UUID, float] = {}
        candidates, _ = self._recall(
            items,
            band,
            weather,
            occasion,
            set(),
            list(profile.style_tags or []),
            signals=signals,
            rng=rng,
            today=target,
            scores=scores,
        )
        picks = self._today_picks(candidates, band, weather, occasion, target, signals, rng, scores)
        display = await self._load_display_items([i.id for p in picks for i in p["items"]])
        outfits = []
        for pick in picks:
            anchor = pick["anchor"]
            outfits.append(
                {
                    "key": "-".join(sorted(str(i.id) for i in pick["items"])),
                    "reason": pick["reason"],
                    "notes": pick["notes"],
                    "anchor": {
                        "id": str(anchor.id),
                        "name": anchor.name,
                        "never_worn": anchor.wear_count == 0,
                        "idle_days": _idle_days(anchor, target) if anchor.wear_count else None,
                    },
                    **self._present_outfit(
                        [(display[i.id], _slot(i)) for i in pick["items"] if i.id in display], [occasion]
                    ),
                }
            )
        return respond("ok" if outfits else "no_match", weather=weather_brief, outfits=outfits)

    def _today_picks(
        self,
        candidates: list[Item],
        band,
        weather: dict,
        occasion: str,
        target: date,
        signals: dict,
        rng: random.Random,
        scores: dict[UUID, float],
    ) -> list[dict]:
        """Build each outfit around one long-unworn garment that suits the temperature."""
        needs_outer = band.needs_outer
        anchor_slots = {Slot.TOP, Slot.BOTTOM, Slot.ONEPIECE} | ({Slot.OUTER} if needs_outer else set())
        anchors = [i for i in candidates if _slot(i) in anchor_slots]
        rng.shuffle(anchors)
        anchors.sort(key=lambda i: -_idle_days(i, target))

        picks: list[dict] = []
        seen: set[frozenset[UUID]] = set()
        used: set[UUID] = set()
        # First pass gives every outfit a new anchor; the second only fills up small wardrobes.
        for allow_reuse in (False, True):
            for anchor in anchors:
                if len(picks) >= TODAY_MAX_OUTFITS:
                    return _prefer_distinct_cores(picks)
                if anchor.id in used and not allow_reuse:
                    continue
                # Otherwise the rule engine may layer a separate top over a dress.
                pool = (
                    [c for c in candidates if _slot(c) != Slot.ONEPIECE]
                    if _slot(anchor) in (Slot.TOP, Slot.BOTTOM)
                    else candidates
                )
                built = self._rule_outfits(
                    pool,
                    band,
                    weather,
                    occasion,
                    [anchor.id],
                    1,
                    signals.get("clashed_color_pairs") or set(),
                    rng=rng,
                    scores=scores,
                )
                if not built:
                    continue
                chosen = built[0]["items"]
                signature = frozenset(i.id for i in chosen)
                if signature in seen:
                    continue
                seen.add(signature)
                used.update(i.id for i in chosen if _slot(i) in anchor_slots)
                picks.append(
                    {
                        "anchor": anchor,
                        "items": chosen,
                        "notes": _today_warmth_notes(chosen, band),
                        "reason": _today_reason(anchor, target),
                    }
                )
        return _prefer_distinct_cores(picks)

    async def adopt(self, suggestion_id: UUID, outfit_id: UUID, body: dict) -> dict:
        detail = await self.get(suggestion_id)
        target = next((o for o in detail["outfits"] if o["id"] == str(outfit_id)), None)
        if not target:
            raise ValidationFailed("方案不存在")
        occ = detail["context"].get("occasion")
        occ_list = [occ] if occ else []
        meta_items = [
            {
                "item_id": it["id"],
                "slot": it.get("slot") or "top",
                "width": (it.get("image_dimensions") or {}).get("w"),
                "height": (it.get("image_dimensions") or {}).get("h"),
                "primary_color": (it.get("primary_color") or {}).get("key") if isinstance(it.get("primary_color"), dict) else it.get("primary_color"),
                "material": it.get("material"),
                "occasions": it.get("occasions") or [],
                "seasons": it.get("seasons") or [],
                "tags": [t["name"] for t in (it.get("tags") or [])],
            }
            for it in target["items"]
        ]
        layers = compose_outfit_layout(meta_items)
        bg = select_backdrop_for_outfit(meta_items, occasions=occ_list)
        action = body.get("action") or "save"
        if action == "to_canvas":
            return {"layers": layers, "canvas_background": bg}
        outfits = OutfitService(self.session, self.settings, self.jobs, self.user_id, redis=self.redis)
        row = await self.session.scalar(
            select(AISuggestionOutfit).join(AISuggestion)
            .where(AISuggestionOutfit.id == outfit_id, AISuggestion.id == suggestion_id,
                   AISuggestion.user_id == self.user_id)
            .with_for_update(of=AISuggestionOutfit).execution_options(populate_existing=True)
        )
        if not row:
            raise ValidationFailed("方案不存在")
        if row.adopted_outfit_id:
            existing = await outfits.detail(row.adopted_outfit_id)
            return {"outfit": existing, "layers": layers} if action == "to_calendar" else existing
        outfit, job = await outfits.stage_create(
            {
                "name": body.get("name") or target["title"],
                "occasions": occ_list,
                "canvas_background": bg,
                "source": "ai" if detail["generation_mode"] == "model" else "rule",
                "layers": layers,
            }
        )
        row.adopted_outfit_id = outfit.id
        row.adopted_at = datetime.now(UTC)
        await self.jobs.commit_and_publish([job])
        created = await outfits.detail(outfit.id)
        created["cover_job_id"] = str(job.id)
        if action == "to_calendar":
            return {"outfit": created, "layers": layers}
        return created

    async def feedback(self, body: FeedbackIn | dict) -> dict:
        try:
            data = FeedbackIn.model_validate(body)
        except ValidationError as exc:
            raise ValidationFailed("反馈参数无效") from exc
        stmt = (
            select(AISuggestionOutfit.id)
            .join(AISuggestion)
            .where(AISuggestionOutfit.id == data.suggestion_outfit_id, AISuggestion.user_id == self.user_id)
        )
        if data.disliked_item_id:
            stmt = (
                stmt.join(AISuggestionOutfit.items)
                .join(AISuggestionItem.item)
                .where(Item.id == data.disliked_item_id, Item.user_id == self.user_id, Item.deleted_at.is_(None))
            )
        if not await self.session.scalar(stmt):
            raise ValidationFailed("搭配方案或单品无效")
        self.session.add(AIFeedback(id=uuid7(), user_id=self.user_id, **data.model_dump()))
        await self.session.commit()
        return {"ok": True}

    async def _enforce_rate_limit(self) -> None:
        if self.redis is None:
            return
        limiter = RateLimiter(self.redis)
        ok_min, _ = await limiter.hit(f"styling_min:{self.user_id}", 5, 60)
        if not ok_min:
            raise AppError("RATE_LIMITED", "请求过于频繁，请稍后再试", 429)

    async def _charge_model_quota(self) -> None:
        if self.redis is None:
            return
        ok_day = await RateLimiter(self.redis).reserve(
            f"chat_day:{self.user_id}", 1,
            self.settings.CHAT_DAILY_LIMIT_PER_USER,
            86400,
        )
        if not ok_day:
            raise AppError(
                "RATE_LIMITED",
                f"今日对话模型额度已达上限（{self.settings.CHAT_DAILY_LIMIT_PER_USER} 次）",
                429,
            )

    def _cache_key(
        self,
        target: date,
        occasion: str,
        must: list[UUID],
        exclude: set[UUID],
        style_hint: str | None,
        user_note: str | None,
        count: int,
        *,
        notes_fp: str = "",
        context: tuple = (),
    ) -> str:
        raw = json.dumps(
            {
                "d": target.isoformat(),
                "o": occasion,
                "m": sorted(str(x) for x in must),
                "e": sorted(str(x) for x in exclude),
                "s": style_hint or "",
                "n": user_note or "",
                "c": count,
                "p": notes_fp,
                "context": context,
            },
            sort_keys=True,
            ensure_ascii=False,
        )
        digest = hashlib.sha256(raw.encode()).hexdigest()[:16]
        return f"styling_cache:{self.user_id}:{digest}"

    async def _active_items(self) -> list[Item]:
        return list(
            (
                await self.session.execute(
                    select(Item)
                    .where(
                        Item.user_id == self.user_id,
                        Item.deleted_at.is_(None),
                        Item.status == "active",
                    )
                    .options(selectinload(Item.tags))
                )
            ).scalars().all()
        )

    async def _weather_context(self, target: date, profile: UserProfile | None) -> tuple[dict, str]:
        if not profile or profile.latitude is None:
            return {}, (profile.city_name or "") if profile else ""
        city_name = profile.city_name or ""
        try:
            data = await self.weather.forecast(float(profile.latitude), float(profile.longitude), self.user_id, 16)
            daily_list = data.get("daily") or []
            chosen = next((d for d in daily_list if d.get("date") == target.isoformat()), None)
            if not chosen:
                return {}, city_name
            code = lookup_weather_code(chosen.get("weather_code"))
            advice = build_advice(
                apparent_max=_float_or(chosen.get("apparent_temp_max"), 20),
                apparent_min=_float_or(chosen.get("apparent_temp_min"), 15),
                weather_code=int(chosen.get("weather_code") or 0),
                precipitation_probability=chosen.get("precipitation_probability_max"),
                wind_speed_max=chosen.get("wind_speed_max"),
                uv_index_max=chosen.get("uv_index_max"),
                relative_humidity=chosen.get("relative_humidity"),
                is_precipitation=code.is_precipitation,
                severity=code.severity,
            )
            enriched = {
                **chosen,
                "severity": code.severity,
                "is_precipitation": code.is_precipitation,
                "band_description": advice["description"],
                "band_advice": "；".join([advice["headline"], *advice["notes"][:2]]),
                "needs_outer": advice["needs_outer"],
                "temperature_band": advice["band"],
                "warmth_range": advice["warmth_range"],
                "warmth_core": advice["warmth_core"],
            }
            return enriched, city_name
        except Exception:
            return {}, city_name

    async def _load_feedback_signals(self) -> dict:
        cutoff = datetime.now(UTC) - timedelta(days=30)
        now = datetime.now(UTC)
        item_mult: dict[UUID, float] = defaultdict(lambda: 1.0)
        occ_penalty: dict[tuple[UUID, str], float] = defaultdict(lambda: 1.0)
        temp_penalty: dict[tuple[UUID, str], float] = defaultdict(lambda: 1.0)
        clashed_color_pairs: set[tuple[str, str]] = set()

        def decayed(base_factor: float, created_at: datetime | None) -> float:
            if not created_at:
                return base_factor
            ref = created_at if created_at.tzinfo else created_at.replace(tzinfo=UTC)
            age_days = max(0.0, (now - ref).total_seconds() / 86400.0)
            if age_days >= 30.0:
                return 1.0
            ratio = 1.0 - age_days / 30.0
            return 1.0 + (base_factor - 1.0) * ratio

        try:
            fb_rows = (
                await self.session.execute(
                    select(AIFeedback)
                    .where(AIFeedback.user_id == self.user_id, AIFeedback.created_at >= cutoff)
                    .order_by(AIFeedback.created_at.desc())
                    .limit(100)
                )
            ).scalars().all()

            outfit_ids = {f.suggestion_outfit_id for f in fb_rows}
            outfits_map: dict[UUID, AISuggestionOutfit] = {}
            suggestions_map: dict[UUID, AISuggestion] = {}
            if outfit_ids:
                o_rows = (
                    await self.session.execute(
                        select(AISuggestionOutfit)
                        .join(AISuggestion)
                        .where(AISuggestionOutfit.id.in_(outfit_ids), AISuggestion.user_id == self.user_id)
                        .options(
                            selectinload(AISuggestionOutfit.items).selectinload(AISuggestionItem.item),
                            selectinload(AISuggestionOutfit.suggestion),
                        )
                    )
                ).scalars().all()
                for outfit in o_rows:
                    outfits_map[outfit.id] = outfit
                    if outfit.suggestion:
                        suggestions_map[outfit.id] = outfit.suggestion

            for fb in fb_rows:
                o = outfits_map.get(fb.suggestion_outfit_id)
                if not o or any(not it.item or it.item.user_id != self.user_id for it in o.items):
                    continue
                if fb.disliked_item_id and not any(it.item_id == fb.disliked_item_id for it in o.items):
                    continue
                s = suggestions_map.get(fb.suggestion_outfit_id)
                if fb.sentiment == "like" and o:
                    factor = decayed(1.3, fb.created_at)
                    for it in o.items:
                        item_mult[it.item_id] *= factor
                elif fb.sentiment == "dislike":
                    reason = fb.reason_code or "item_disliked"
                    if reason == "item_disliked":
                        if fb.disliked_item_id:
                            item_mult[fb.disliked_item_id] *= decayed(0.5, fb.created_at)
                        elif o:
                            factor = decayed(0.75, fb.created_at)
                            for it in o.items:
                                item_mult[it.item_id] *= factor
                    elif reason == "occasion_mismatch" and o and s:
                        occ = (s.request_context or {}).get("occasion")
                        if occ:
                            factor = decayed(0.55, fb.created_at)
                            for it in o.items:
                                occ_penalty[(it.item_id, occ)] *= factor
                    elif reason == "temperature_mismatch" and o and s:
                        band_key = ((s.request_context or {}).get("weather") or {}).get("temperature_band")
                        if band_key:
                            factor = decayed(0.55, fb.created_at)
                            for it in o.items:
                                if it.item and it.item.category_id not in NON_THERMAL_IDS:
                                    temp_penalty[(it.item_id, band_key)] *= factor
                    elif reason == "color_clash" and o:
                        cols = sorted(
                            {
                                it.item.primary_color
                                for it in o.items
                                if it.item and it.item.primary_color
                            }
                        )
                        for idx_a in range(len(cols)):
                            for idx_b in range(idx_a + 1, len(cols)):
                                clashed_color_pairs.add((cols[idx_a], cols[idx_b]))

            adopted_rows = (
                await self.session.execute(
                    select(AISuggestionOutfit)
                    .join(AISuggestion, AISuggestion.id == AISuggestionOutfit.suggestion_id)
                    .where(
                        AISuggestion.user_id == self.user_id,
                        AISuggestionOutfit.adopted_at.is_not(None),
                        AISuggestionOutfit.adopted_at >= cutoff,
                    )
                    .options(selectinload(AISuggestionOutfit.items))
                    .limit(30)
                )
            ).scalars().all()
            for ao in adopted_rows:
                factor = decayed(1.4, ao.adopted_at)
                for it in ao.items:
                    item_mult[it.item_id] *= factor
        except Exception as exc:
            logger.warning("load_feedback_signals_failed", error=str(exc))

        return {
            "item_mult": item_mult,
            "occ_penalty": occ_penalty,
            "temp_penalty": temp_penalty,
            "clashed_color_pairs": clashed_color_pairs,
        }

    async def _load_personal_notes(self) -> list[dict]:
        if self.session is None:
            return []
        try:
            svc = WardrobeNoteService(self.session, self.settings, self.user_id)
            return await svc.notes_for_prompt()
        except Exception as exc:
            logger.warning("load_personal_notes_failed", error=str(exc))
            return []

    async def _load_few_shot_examples(self) -> list[dict]:
        try:
            rows = (
                await self.session.execute(
                    select(AISuggestionOutfit)
                    .join(AISuggestion, AISuggestion.id == AISuggestionOutfit.suggestion_id)
                    .where(
                        AISuggestion.user_id == self.user_id,
                        AISuggestionOutfit.adopted_at.is_not(None),
                    )
                    .options(selectinload(AISuggestionOutfit.items).selectinload(AISuggestionItem.item))
                    .order_by(AISuggestionOutfit.adopted_at.desc())
                    .limit(2)
                )
            ).scalars().all()
            examples = []
            for row in rows:
                names = [it.item.name for it in row.items if it.item and it.item.name]
                if names:
                    examples.append({"title": row.title, "items": names})
            return examples
        except Exception:
            return []

    def _recall(
        self,
        items: list[Item],
        band,
        weather: dict,
        occasion: str,
        exclude: set[UUID],
        hints: list[str],
        must: list[UUID] | None = None,
        signals: dict | None = None,
        *,
        rng: random.Random | None = None,
        today: date | None = None,
        scores: dict[UUID, float] | None = None,
    ) -> tuple[list[Item], list[str]]:
        rand = rng or random
        required = _validate_must(items, must or [], exclude)
        must_set = set(must or [])
        required_slots = {_slot(i) for i in required}
        signals = signals or {}
        needs_outer = weather.get("needs_outer", bool(band and band.needs_outer))
        adjacent = ADJACENT_OCCASIONS.get(occasion, set())
        norm_hints = {h.strip().lower() for h in hints if h.strip()}
        norm_hints |= {STYLE_LABELS[h].lower() for h in norm_hints if h in STYLE_LABELS}

        # Each item is scored once. Tiers are strict, relaxed occasion, then one
        # warmth level outside the range. Never widen an already viable slot.
        groups: dict[str, list[tuple[int, float, Item]]] = defaultdict(list)
        for item in items:
            if not _eligible(item) or item.id in exclude:
                continue
            slot = _slot(item)
            fixed = item.id in must_set
            if slot == Slot.OUTER and not needs_outer and not fixed:
                continue
            gap = _weather_gap(item, band, weather)
            if gap > 1:
                if fixed:
                    raise ValidationFailed(f"必穿单品「{item.name}」不适合当前天气，请更换")
                continue
            occ = set(item.occasions or [])
            if occasion in occ:
                occ_fit = 1.0
            elif occ & adjacent:
                occ_fit = 0.7
            else:
                occ_fit = 0.3 if occ else 0.5
            mismatch = bool(occ and occasion not in occ and not occ & adjacent)
            tier = 2 if gap else int(mismatch and not fixed)
            if slot in (Slot.ACCESSORY, Slot.BAG) and tier and not fixed:
                continue

            style_fit = 0.5
            if norm_hints:
                tags = {t.name.strip().lower() for t in (item.tags or []) if t.name}
                if tags:
                    style_fit = 0.3 + 0.7 * len(tags & norm_hints) / len(norm_hints)
            fresh = _freshness_score(item, today)
            thermal = item.category_id not in NON_THERMAL_IDS
            mult = signals.get("item_mult", {}).get(item.id, 1.0) * signals.get(
                "occ_penalty", {}
            ).get((item.id, occasion), 1.0)
            if thermal and band:
                mult *= signals.get("temp_penalty", {}).get((item.id, band.key), 1.0)
            feedback = max(0.0, min(1.0, (mult - 0.3) / 1.4))
            score = 0.10 * feedback + 0.05 * rand.random()
            if thermal:
                warmth = effective_warmth(item.warmth_level, item.category_id)
                fit = 1.0 - abs(warmth - band.core_warmth) / 4.0 if band else 0.5
                score += 0.30 * fit + 0.20 * occ_fit + 0.15 * style_fit + 0.20 * fresh
            else:
                # Reserve the remaining 20% for color harmony once an outfit exists.
                score += 0.25 * occ_fit + 0.25 * style_fit + 0.15 * fresh
                if item.category_id in SUN_IDS:
                    score += 0.15 if (weather.get("uv_index_max") or 0) >= 6 else -0.10
            groups[slot].append((tier, score, item))

        # A mandatory bottom cannot be satisfied by a dress alone.
        tiers = {slot: min(t for t, _, _ in group) for slot, group in groups.items()}
        separates = max(tiers.get(Slot.TOP, 3), tiers.get(Slot.BOTTOM, 3))
        dress = 3 if Slot.BOTTOM in required_slots else tiers.get(Slot.ONEPIECE, 3)
        core_tier = min(separates, dress)
        if core_tier == 3:
            missing = [k for k in (Slot.TOP, Slot.BOTTOM) if k not in tiers]
            labels = "、".join(SLOT_LABELS[k] for k in missing)
            raise ValidationFailed(f"当前条件下缺少适穿的{labels}", {"missing_slots": missing})

        def _rank_key(row: tuple[int, float, Item]) -> tuple[bool, float]:
            _, score, item = row
            # Compare like scales before the outfit-specific color score is available.
            if item.category_id in NON_THERMAL_IDS:
                score /= 0.80
            return item.id not in must_set, -score

        warnings: list[str] = []
        picked: list[Item] = []
        for slot, cap in SLOT_CAPS.items():
            if slot not in groups:
                continue
            group = sorted(groups[slot], key=_rank_key)
            selected = 0
            for tier, score, item in group:
                if item.id not in must_set:
                    if tier > tiers[slot]:
                        continue
                    if slot in (Slot.TOP, Slot.BOTTOM, Slot.ONEPIECE) and tier > core_tier:
                        continue
                if tier and "relaxed_filters" not in warnings:
                    warnings.append("relaxed_filters")
                picked.append(item)
                if scores is not None:
                    scores[item.id] = score
                selected += 1
                if selected == cap:
                    break

        if needs_outer and Slot.OUTER not in tiers:
            warnings.append("missing_outer")
        if len(picked) < 8:
            warnings.append("low_diversity")
        return picked, warnings

    async def _run_model_with_retries(
        self,
        *,
        candidates: list[Item],
        weather: dict,
        city_name: str,
        target_date: str,
        occasion: str,
        must: list[UUID],
        hints: list[str],
        user_note: str | None,
        few_shot: list[dict],
        band,
        count: int,
        personal_notes: list[dict] | None = None,
        on_attempt=None,
    ) -> tuple[list[dict], dict]:
        alias_map, cand_payload = self._alias(candidates)
        max_retries = max(0, int(self.settings.STYLING_MAX_RETRIES))
        total_prompt = 0
        total_completion = 0
        total_latency = 0
        retry_count = 0
        raw_response: str | None = None
        prompt_version: str | None = None
        last_error: str | None = None
        corrections: list[str] = []

        async def _execute() -> list[dict]:
            nonlocal total_prompt, total_completion, total_latency, retry_count
            nonlocal raw_response, prompt_version, last_error, corrections
            for attempt in range(max_retries + 1):
                if attempt > 0:
                    retry_count += 1
                if on_attempt is not None:
                    await on_attempt(attempt)
                try:
                    result = await self.provider.generate_outfits(
                        StylingRequest(
                            candidates=cand_payload,
                            weather=weather or {},
                            occasion=OCCASION_LABELS.get(occasion, occasion),
                            must_include_ids=[alias_map_rev(alias_map, i) for i in must if alias_map_rev(alias_map, i)],
                            style_hints=[STYLE_LABELS.get(h, h) for h in hints],
                            count=count,
                            target_date=target_date,
                            city_name=city_name,
                            user_note=user_note,
                            personal_notes=list(personal_notes or []),
                            few_shot_examples=few_shot,
                            correction_feedback=corrections,
                        )
                    )
                    raw_response = result.raw_response
                    prompt_version = result.prompt_version
                    total_prompt += int(result.prompt_tokens or 0)
                    total_completion += int(result.completion_tokens or 0)
                    total_latency += int(result.duration_ms or 0)

                    valid, violations = self._validate_model(
                        result.outfits, alias_map, candidates, must, band, weather
                    )
                    if valid:
                        last_error = None
                        return valid[:count]
                    corrections = violations or ["未能解析出任何符合部位约束的有效搭配方案"]
                    last_error = "VALIDATION_FAILED"
                    logger.warning(
                        "styling_validation_retry",
                        attempt=attempt + 1,
                        violations=corrections[:5],
                    )
                except Exception as exc:
                    last_error = type(exc).__name__[:48]
                    logger.warning("styling_model_error", attempt=attempt + 1, error=str(exc))
                    corrections = []
            return []

        try:
            outfits = await asyncio.wait_for(_execute(), timeout=90.0)
        except TimeoutError:
            last_error = "STYLING_TIMEOUT"
            outfits = []

        return outfits, {
            "prompt_tokens": total_prompt or None,
            "completion_tokens": total_completion or None,
            "latency_ms": total_latency or None,
            "retry_count": retry_count,
            "raw_response": raw_response[:8000] if raw_response else None,
            "prompt_version": prompt_version,
            "error_code": last_error if not outfits else None,
        }

    def _alias(self, items: list[Item]) -> tuple[dict[str, Item], list[dict]]:
        mapping = {}
        payload = []
        for idx, item in enumerate(items, start=1):
            alias = f"i{idx:02d}"
            mapping[alias] = item
            cat = CATEGORY_BY_ID.get(item.category_id)
            pc = COLOR_BY_KEY.get(item.primary_color).name_zh if item.primary_color in COLOR_BY_KEY else item.primary_color
            sc = COLOR_BY_KEY.get(item.secondary_color).name_zh if item.secondary_color in COLOR_BY_KEY else item.secondary_color
            payload.append(
                {
                    "alias": alias,
                    "name": item.name,
                    "slot": cat.slot if cat else "top",
                    "category_name": cat.name_zh if cat else "单品",
                    "primary_color": pc,
                    "secondary_color": sc,
                    "material": MATERIAL_LABELS.get(item.material, item.material) if item.material else None,
                    "warmth_level": None if item.category_id in NON_THERMAL_IDS else effective_warmth(
                        item.warmth_level, item.category_id
                    ),
                    "seasons": [SEASON_LABELS.get(s, s) for s in (item.seasons or [])],
                    "occasions": [OCCASION_LABELS.get(o, o) for o in (item.occasions or [])],
                    "tags": [t.name for t in (item.tags or []) if t.name],
                }
            )
        return mapping, payload

    def _validate_model(
        self,
        outfits: list[dict],
        alias_map: dict[str, Item],
        candidates: list[Item],
        must: list[UUID],
        band=None,
        weather: dict | None = None,
    ) -> tuple[list[dict], list[str]]:
        cand_ids = {i.id for i in candidates}
        valid: list[dict] = []
        violations: list[str] = []
        seen: set[tuple[str, ...]] = set()

        for idx, raw in enumerate(outfits, start=1):
            if not isinstance(raw, dict):
                violations.append(f"方案 {idx} 不是合法对象")
                continue
            raw_ids = raw.get("item_ids") or []
            if not isinstance(raw_ids, list) or not raw_ids:
                violations.append(f"方案 {idx} 缺少 item_ids")
                continue

            # V1: strict whitelist — any fabricated/unknown alias discards the outfit
            unknown = [str(a) for a in raw_ids if str(a) not in alias_map]
            if unknown:
                violations.append(f"方案 {idx} 中的 id {unknown} 不在候选清单中")
                continue

            ids: list[Item] = []
            seen_in_outfit: set[UUID] = set()
            for alias in raw_ids:
                item = alias_map[str(alias)]
                if item.id not in seen_in_outfit:
                    seen_in_outfit.add(item.id)
                    ids.append(item)

            errors = _outfit_errors(ids, cand_ids, must, band, weather or {})
            if errors:
                violations.append(f"方案 {idx}：{'; '.join(errors)}")
                continue

            # V7: deduplicate identical item sets
            key = tuple(sorted(str(i.id) for i in ids))
            if key in seen:
                continue
            seen.add(key)

            # V9: warmth sanity monitoring (warn only, do not discard due to valid layering)
            if band:
                core_warmths = [
                    effective_warmth(i.warmth_level, i.category_id)
                    for i in ids
                    if _slot(i) in (Slot.TOP, Slot.BOTTOM, Slot.ONEPIECE, Slot.OUTER)
                ]
                if core_warmths:
                    avg_w = sum(core_warmths) / len(core_warmths)
                    if abs(avg_w - band.core_warmth) > 1.5:
                        logger.warning(
                            "styling_warmth_drift",
                            avg_warmth=round(avg_w, 2),
                            band_core=band.core_warmth,
                        )

            valid.append(
                {
                    "title": (str(raw.get("title") or "今日搭配").strip() or "今日搭配")[:24],
                    "reason": (str(raw.get("reason") or "结合今日温度与场合从衣柜中精选搭配。").strip())[:200],
                    "items": ids,
                }
            )
        return _prefer_distinct_cores(valid), violations

    def _rule_outfits(
        self,
        candidates: list[Item],
        band,
        weather: dict,
        occasion: str,
        must: list[UUID],
        count: int,
        clashed_color_pairs: set[tuple[str, str]],
        *,
        rng: random.Random | None = None,
        scores: dict[UUID, float] | None = None,
    ) -> list[dict]:
        rand = rng or random
        scores = scores or {}
        by_slot: dict[str, list[Item]] = defaultdict(list)
        for item in candidates:
            if _eligible(item) and _weather_gap(item, band, weather) <= 1:
                by_slot[_slot(item)].append(item)
        candidate_ids = {i.id for i in candidates}
        required = [i for i in candidates if i.id in must]
        required_slots = {_slot(i) for i in required}
        needs_outer = weather.get("needs_outer", bool(band and band.needs_outer))
        results: list[dict] = []
        seen_sets: set[tuple[str, ...]] = set()
        occ_zh = OCCASION_LABELS.get(occasion, occasion)

        def pick_compatible(slot: str, chosen: list[Item]) -> Item | None:
            pool = by_slot[slot]
            if not pool:
                return None
            colors = [c.primary_color for c in chosen if c.primary_color]
            compatible = []
            for item in pool:
                color = item.primary_color
                if color_clash([*colors, color]):
                    continue
                if color and any(tuple(sorted((color, c))) in clashed_color_pairs for c in colors):
                    continue
                compatible.append(item)
            if not compatible and slot in (Slot.ACCESSORY, Slot.BAG):
                return None
            pool = compatible or pool
            weights = []
            for item in pool:
                score = scores.get(item.id, 0.5)
                if item.category_id in NON_THERMAL_IDS:
                    color = item.primary_color
                    if color and (color in colors or color in NEUTRAL_KEYS):
                        harmony = 1.0
                    elif color and colors and all(colors_compatible(color, c) for c in colors):
                        harmony = 0.75
                    else:
                        harmony = 0.5
                    score += 0.20 * harmony
                weights.append(max(0.01, score) ** 2)
            return rand.choices(pool, weights=weights, k=1)[0]

        for _ in range(count * 6):
            chosen = required.copy()
            use_onepiece = Slot.ONEPIECE in required_slots or (
                bool(by_slot[Slot.ONEPIECE])
                and Slot.BOTTOM not in required_slots
                and (
                    not by_slot[Slot.TOP]
                    or not by_slot[Slot.BOTTOM]
                    or (Slot.TOP not in required_slots and rand.random() < 0.35)
                )
            )
            slots = [Slot.ONEPIECE] if use_onepiece else [Slot.BOTTOM, Slot.TOP]
            if needs_outer:
                slots.append(Slot.OUTER)
            slots.append(Slot.SHOES)
            for slot in (Slot.BAG, Slot.ACCESSORY):
                if slot not in required_slots and by_slot[slot] and rand.random() < 0.6:
                    slots.append(slot)
            for slot in slots:
                if slot not in required_slots and (item := pick_compatible(slot, chosen)):
                    chosen.append(item)

            unique = list({c.id: c for c in chosen}.values())
            if _outfit_errors(unique, candidate_ids, must, band, weather):
                continue
            sig = tuple(sorted(str(c.id) for c in unique))
            if sig in seen_sets:
                continue
            seen_sets.add(sig)

            band_name = band.name_zh if band else "今日"
            core = "连体装" if use_onepiece else "上装和下装"
            composition = f"{core}配外套" if any(_slot(i) == Slot.OUTER for i in unique) else core
            t_min = weather.get("apparent_temp_min") if weather else None
            t_max = weather.get("apparent_temp_max") if weather else None
            temp_desc = f"（体感 {round(t_min)} ~ {round(t_max)}°C）" if t_min is not None and t_max is not None else ""
            reason = (
                f"{band_name}{temp_desc}，为{occ_zh}选择了{composition}。"
                if band and temp_desc else f"为{occ_zh}选择了{composition}。暂无当天预报，出门前请确认天气。"
            )
            results.append({"reason": reason, "items": unique})
            if count == 1:
                break

        selected = _prefer_distinct_cores(results)[:count]
        for idx, outfit in enumerate(selected):
            outfit["title"] = f"{occ_zh}方案 {idx + 1}"
        return selected


def _prefer_distinct_cores(outfits: list[dict]) -> list[dict]:
    """Keep the first result for each clothing combination ahead of accessory variants."""
    seen: set[frozenset[UUID]] = set()
    primary, variants = [], []
    for outfit in outfits:
        core = frozenset(
            i.id for i in outfit["items"]
            if _slot(i) in (Slot.TOP, Slot.BOTTOM, Slot.ONEPIECE, Slot.OUTER)
        )
        (variants if core in seen else primary).append(outfit)
        seen.add(core)
    return primary + variants


def _eligible(item: Item) -> bool:
    return (
        item.status == "active" and not getattr(item, "deleted_at", None)
        and item.category_id in STYLING_IDS
    )


def _request_ids(values: list | None) -> list[UUID]:
    if values is None:
        return []
    if not isinstance(values, list):
        raise ValidationFailed("单品 ID 必须是列表")
    try:
        return list(dict.fromkeys(UUID(str(v)) for v in values))
    except ValueError as exc:
        raise ValidationFailed("无效的单品 ID") from exc


def _validate_must(items: list[Item], must: list[UUID], exclude: set[UUID]) -> list[Item]:
    if not must:
        return []
    if len(must) > 3:
        raise ValidationFailed("最多指定 3 件必穿单品")
    if exclude.intersection(must):
        raise ValidationFailed("必穿单品不能同时排除")
    by_id = {i.id: i for i in items if _eligible(i)}
    if any(mid not in by_id for mid in must):
        raise ValidationFailed("必穿单品不存在、不可用或不支持搭配")
    required = [by_id[mid] for mid in must]
    errors = validate_slot_constraints([_slot(i) for i in required], partial=True)
    if errors:
        raise ValidationFailed("必穿单品冲突，请检查部位和数量", errors)
    return required


def _weather_gap(item: Item, band, weather: dict) -> int:
    if item.category_id in WEATHER_SENSITIVE_IDS and item.material == "suede" and avoid_suede(weather):
        return 2  # Outside even the relaxed range.
    if item.category_id in NON_THERMAL_IDS:
        return 0
    return warmth_gap(effective_warmth(item.warmth_level, item.category_id), band)


def _outfit_errors(items: list[Item], candidate_ids: set[UUID], must: list[UUID], band, weather: dict) -> list[str]:
    if any(i.id not in candidate_ids or not _eligible(i) for i in items):
        return ["包含不可用单品"]
    if set(must).difference(i.id for i in items):
        return ["缺少必穿单品"]
    if any(_weather_gap(i, band, weather) > 1 for i in items):
        return ["包含不适合当前天气的单品"]
    return validate_slot_constraints([_slot(i) for i in items])


def _float_or(value: float | None, default: float) -> float:
    return float(value) if value is not None else default


def _idle_days(item: Item, today: date) -> int:
    """Days since the item was last worn; never-worn items count as long unworn."""
    if item.wear_count and item.last_worn_at:
        return max(0, (today - item.last_worn_at).days)
    created_at = getattr(item, "created_at", None)
    owned_days = (today - created_at.date()).days if created_at else 0
    return max(NEVER_WORN_IDLE_DAYS, owned_days)


def _today_warmth_notes(items: list[Item], band: TemperatureBandDef) -> list[str]:
    """Give at most one actionable tip for a complete, weather-filtered outfit."""
    levels = {
        _slot(item): effective_warmth(item.warmth_level, item.category_id)
        for item in items
        if _slot(item) in (Slot.TOP, Slot.BOTTOM, Slot.ONEPIECE, Slot.OUTER)
    }
    outer = levels.get(Slot.OUTER)
    if band.needs_outer and outer is None:
        return ["missing_outer"]

    # A one-piece covers both regions. A jacket can compensate for a thin
    # inner layer, but it cannot make a thin bottom warmer in freezing weather.
    onepiece = levels.get(Slot.ONEPIECE)
    upper = onepiece or levels[Slot.TOP]
    lower = onepiece or levels[Slot.BOTTOM]
    freezing = band.key == TemperatureBand.FRIGID
    if outer is not None and outer < band.warmth_min and (upper < band.warmth_min or freezing):
        return ["warmer_outer"]
    if freezing and lower < band.warmth_min:
        return ["warmer_bottom"]

    # Recall allows a one-level gap. Ignore an isolated gap unless the
    # weather is extreme, or both layers on the same body area are too heavy.
    upper_hot = upper > band.warmth_max
    lower_hot = lower > band.warmth_max
    if upper_hot and outer is not None and outer > band.warmth_max:
        return ["lighter_outer"]
    if upper_hot and lower_hot:
        return ["lighter_onepiece" if onepiece else "lighter_outfit"]
    if band.key == TemperatureBand.SWELTERING:
        if upper_hot:
            return ["lighter_top"]
        if lower_hot:
            return ["lighter_bottom"]
    return []


def _today_reason(anchor: Item, today: date) -> str:
    if anchor.wear_count == 0:
        return f"「{anchor.name}」还没穿过，可以试试这套。"
    idle = _idle_days(anchor, today)
    if idle >= IDLE_MENTION_DAYS:
        return f"「{anchor.name}」已经 {idle} 天没穿了，可以轮到它。"
    return f"以「{anchor.name}」为主挑了这套，可以试试看。"


def _missing_core_slots(items: list[Item]) -> list[str]:
    if _has_outfit_skeleton(items):
        return []
    slots = {_slot(i) for i in items}
    return [s for s in (Slot.TOP, Slot.BOTTOM) if s not in slots]


def _freshness_score(item: Item, today: date | None = None) -> float:
    if item.wear_count == 0 or item.last_worn_at is None:
        return 1.0
    days = max(0, ((today or date.today()) - item.last_worn_at).days)
    if days <= 3:
        return 0.1
    if days >= 30:
        return 0.95
    return round(0.1 + 0.85 * ((days - 3) / 27.0), 3)


def _has_outfit_skeleton(items: list[Item]) -> bool:
    slots = {_slot(i) for i in items}
    return (Slot.ONEPIECE in slots) or (Slot.TOP in slots and Slot.BOTTOM in slots)


def _slot(item: Item) -> str:
    cat = CATEGORY_BY_ID.get(item.category_id)
    return cat.slot if cat else "top"


def alias_map_rev(alias_map: dict[str, Item], item_id: UUID) -> str:
    for alias, item in alias_map.items():
        if item.id == item_id:
            return alias
    return ""
