from __future__ import annotations

import asyncio
from collections import Counter
from datetime import UTC, date, datetime, timedelta
import re
from uuid import UUID, uuid4

from sqlalchemy import delete, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
import structlog

from app.config import Settings
from app.core.errors import AppError
from app.core.ids import uuid7
from app.core.local_time import resolve_local_now
from app.core.rate_limit import RateLimiter
from app.domain.categories import CATEGORY_BY_ID, PENDING_CATEGORY_ID, effective_warmth
from app.domain.colors import COLOR_BY_KEY
from app.domain.enums import (
    MATERIAL_LABELS,
    OCCASION_LABELS,
    SEASON_LABELS,
    SLOT_LABELS,
    STYLE_LABELS,
    Slot,
)
from app.domain.styling import NON_THERMAL_IDS
from app.domain.temperature import BAND_BY_KEY
from app.models.assistant import AssistantDailySuggestion, AssistantSession, WardrobeNote
from app.models.item import Item
from app.models.outfit import Outfit
from app.models.user import RefreshToken, User, UserProfile, UserSettings
from app.models.wear_log import WearLog, WearLogItem
from app.providers.styling.base import StylingProvider
from app.providers.styling.openai_compatible import _sanitize_text
from app.providers.weather.base import WeatherProvider
from app.services.ai_preferences import ai_enabled, require_ai
from app.services.serializers import iso
from app.services.stats_service import dormant_cutoff_date
from app.services.weather_service import WeatherService

logger = structlog.get_logger(__name__)

def _format_dormant_span(days: int) -> str:
    return "1 年" if days == 365 else f"{days} 天"


WEEKDAY_ZH = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
GENDER_ZH = {"female": "女性", "male": "男性", "neutral": "中性"}
DELICATE_MATERIALS = ("wool", "cashmere", "silk", "suede", "down", "leather", "linen")
WARMTH_RELEVANT_SLOTS = {Slot.TOP, Slot.BOTTOM, Slot.OUTER, Slot.ONEPIECE, Slot.SHOES}

QUICK_PROMPT_COUNT = 4
LOCK_TTL_SECONDS = 35
BACKOFF_TTL_SECONDS = 300
HISTORY_RETENTION_DAYS = 30

_BRACKET_ALIAS_RE = re.compile(r"\[\[\s*(?:item:[0-9a-fA-F-]{36}|[a-zA-Z]\d{1,5})\s*\]\]")
_NORM_STRIP_RE = re.compile(r"[\s,，。！？!?、：:；;()（）「」『』\"'“”‘’·\-—_~～]+")
_TAG_CLEAN_RE = re.compile(r"[^A-Z0-9 _-]+")

_RELEASE_LOCK_LUA = """
if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('DEL', KEYS[1])
end
return 0
"""

DAILY_SUGGESTIONS_SYSTEM_PROMPT = """你是私人数字衣橱应用的「每日场景推荐策划师」。
你的任务是根据用户此刻的真实场景快照（日期星期、当地天气及未来变化、用户画像、衣橱实况与材质、近期穿着、已有个人穿搭笔记，以及近期推送历史），一次性生成今天最贴合、最有行动价值的 4 条「衣橱顾问快捷提问」（quick_prompts）。

严格遵守以下原则：
一、真实与防幻觉
1. 只能提及快照中真实出现的单品名、城市、天气、数量、材质与颜色；严禁编造衣橱里没有的衣物或未设置的城市。
2. 所有文案必须是自然中文，禁止出现 `[[i01]]` 标记、Markdown 标题/列表符号或代码格式。
3. 若提供了身高/体重，仅可做客观正向的版型比例参考，禁止任何带有评价或身材焦虑意味的措辞。

二、4 条快捷提问（quick_prompts）要求
1. 必须覆盖 4 个不同切入维度，且可直接作为用户的第一人称提问发给衣橱顾问：
   - 第 1 条：当日/近 2 日天气与温差穿搭（有降温/雨雪/大风时优先切入；未设城市则结合当前季节给日常穿搭提问）。
   - 第 2 条：衣橱激活与单品联动（优先围绕快照中真实的「近 14 天新入单品」「从未穿过/闲置单品」或「近期高频重复单品」；若衣橱少于 5 件，改为围绕现有单品构建百搭胶囊或补齐建议）。
   - 第 3 条：贴合今天星期的生活场景（周四/五/六可切入周末出行、约会或短途胶囊打包；周日/一/二/三可切入工作日通勤轮换、叠穿层次或一衣多穿）。
   - 第 4 条：衣橱体检、温区缺口、娇贵材质保养或理性买前参谋。
2. 每条字段约束：
   - `tag`：2~10 个大写英文字母/数字短标签（如 TODAY、RAIN、COLD、NEW IN、REVIVE、WEEKEND、COMMUTE、GAP、CARE、MIX）。
   - `title`：6~20 字简洁标题，一眼看懂场景。
   - `text`：20~95 字第一人称完整提问，具体且自然。

三、每日新鲜度
- 避免重复「近期已推送标题」中的标题和切入角度，换用新的场景或表述方式。

四、输出格式
- 只输出严格合法的 JSON，不要任何解释文字或 Markdown 代码块：
{"quick_prompts":[{"tag":"TODAY","title":"...","text":"..."}]}
"""


def _norm_text(value: str) -> str:
    return _NORM_STRIP_RE.sub("", (value or "").strip().lower())


def _clean_text(value: str, max_len: int) -> str:
    cleaned = _BRACKET_ALIAS_RE.sub("", str(value or ""))
    cleaned = re.sub(r"[`#*]+", "", cleaned)
    return _sanitize_text(cleaned, max_len)


def _sanitize_tag(raw: str, fallback: str) -> str:
    cleaned = _TAG_CLEAN_RE.sub("", str(raw or "").strip().upper())
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if len(cleaned) < 2:
        return fallback
    return cleaned[:10].strip() or fallback


def _day_rhythm_hint(weekday_idx: int) -> str:
    if weekday_idx in (3, 4):
        return "临近周末（适合考虑周末放松穿搭或短途打包）"
    if weekday_idx in (5, 6):
        return "周末（适合休闲外出、约会或为下周做穿搭规划）"
    if weekday_idx == 0:
        return "周初工作日（适合规划本周通勤与高效叠穿）"
    return "工作日（适合通勤实穿、温度适配与一衣多穿）"


def _season_hint(month: int) -> str:
    if month in (3, 4, 5):
        return "春季"
    if month in (6, 7, 8):
        return "夏季"
    if month in (9, 10, 11):
        return "秋季"
    return "冬季"


class DailySuggestionService:
    def __init__(
        self,
        session: AsyncSession,
        settings: Settings,
        provider: StylingProvider,
        weather: WeatherService,
        user_id: UUID,
        redis=None,
    ) -> None:
        self.session = session
        self.settings = settings
        self.provider = provider
        self.weather = weather
        self.user_id = user_id
        self.redis = redis

    # ---- Public API ----

    async def get_today(self) -> dict:
        profile = await self.session.get(UserProfile, self.user_id)
        local_now = resolve_local_now(
            profile.timezone if profile else None,
            self.settings.ASSISTANT_DAILY_DEFAULT_TIMEZONE,
        )
        target_date = local_now.date()

        ai_on = await ai_enabled(self.session, self.user_id)
        ai_available = bool(ai_on and self._daily_ai_ready())

        existing = await self._get_row(target_date)
        if existing is not None:
            await self._mark_warmed(target_date)
            return self._serialize_row(
                existing,
                is_cached=True,
                ai_available=ai_available,
            )

        if not ai_available or not await self._background_allowed() or await self._in_backoff(target_date):
            snapshot = await self._build_context_snapshot(profile, local_now, include_history=False)
            return self._build_fallback_response(
                snapshot=snapshot,
                target_date=target_date,
                ai_available=ai_available,
                refresh_count=0,
            )

        lock_token = await self._acquire_lock(target_date)
        if lock_token is None:
            waited_row = await self._wait_for_inflight_row(target_date)
            if waited_row is not None:
                return self._serialize_row(
                    waited_row,
                    is_cached=True,
                    ai_available=ai_available,
                )
            snapshot = await self._build_context_snapshot(profile, local_now, include_history=False)
            return self._build_fallback_response(
                snapshot=snapshot,
                target_date=target_date,
                ai_available=ai_available,
                refresh_count=0,
            )

        try:
            # Double-check after acquiring lock
            existing = await self._get_row(target_date)
            if existing is not None:
                return self._serialize_row(
                    existing,
                    is_cached=True,
                    ai_available=ai_available,
                )

            snapshot = await self._build_context_snapshot(profile, local_now, include_history=True)
            if not await self._background_allowed() or not await self._reserve_chat_quota():
                return self._build_fallback_response(
                    snapshot=snapshot,
                    target_date=target_date,
                    ai_available=ai_available,
                    refresh_count=0,
                )

            # Release read transaction before external LLM call
            await self.session.commit()

            generated = await self._generate_with_ai(snapshot, temperature=0.75)
            if generated is None:
                await self._set_backoff(target_date)
                return self._build_fallback_response(
                    snapshot=snapshot,
                    target_date=target_date,
                    ai_available=ai_available,
                    refresh_count=0,
                )

            row = await self._save_row(
                target_date=target_date,
                generated=generated,
                context_summary=snapshot["summary_meta"],
                increment_refresh=False,
            )
            return self._serialize_row(
                row,
                is_cached=False,
                ai_available=ai_available,
            )
        finally:
            await self._release_lock(target_date, lock_token)

    async def refresh_today(self) -> dict:
        await require_ai(self.session, self.user_id)
        if not self._daily_ai_ready():
            raise AppError("ASSISTANT_NOT_CONFIGURED", "尚未配置 AI 顾问模型密钥", 503)

        profile = await self.session.get(UserProfile, self.user_id)
        local_now = resolve_local_now(
            profile.timezone if profile else None,
            self.settings.ASSISTANT_DAILY_DEFAULT_TIMEZONE,
        )
        target_date = local_now.date()
        manual_limit = max(1, int(self.settings.ASSISTANT_DAILY_MANUAL_REFRESH_LIMIT))

        existing = await self._get_row(target_date)
        if existing is not None and int(existing.refresh_count or 0) >= manual_limit:
            raise AppError(
                "RATE_LIMITED",
                f"今日换一批次数已达上限（{manual_limit} 次），明天会自动更新",
                429,
            )

        lock_token = await self._acquire_lock(target_date)
        if lock_token is None:
            raise AppError("DAILY_SUGGESTIONS_BUSY", "正在为你生成新一批建议，请稍候", 409)

        try:
            existing = await self._get_row(target_date)
            if existing is not None and int(existing.refresh_count or 0) >= manual_limit:
                raise AppError(
                    "RATE_LIMITED",
                    f"今日换一批次数已达上限（{manual_limit} 次），明天会自动更新",
                    429,
                )

            if not await self._reserve_refresh_minute_limit():
                raise AppError("RATE_LIMITED", "换一批太频繁了，请稍后再试", 429)

            day_limit = int(self.settings.CHAT_DAILY_LIMIT_PER_USER)
            if not await self._reserve_chat_quota():
                raise AppError("RATE_LIMITED", f"今日对话模型额度已达上限（{day_limit} 次）", 429)

            extra_prompts = [
                str(p.get("title") or "")
                for p in ((existing.quick_prompts if existing else None) or [])
                if isinstance(p, dict) and p.get("title")
            ]

            snapshot = await self._build_context_snapshot(
                profile,
                local_now,
                include_history=True,
                extra_recent_prompts=extra_prompts,
            )

            # Release read transaction before external LLM call
            await self.session.commit()

            generated = await self._generate_with_ai(snapshot, temperature=0.85)
            if generated is None:
                raise AppError("DAILY_SUGGESTIONS_UNAVAILABLE", "暂时无法换一批，请稍后重试", 503)

            row = await self._save_row(
                target_date=target_date,
                generated=generated,
                context_summary=snapshot["summary_meta"],
                increment_refresh=True,
            )
            await self._clear_backoff(target_date)
            return self._serialize_row(
                row,
                is_cached=False,
                ai_available=True,
            )
        finally:
            await self._release_lock(target_date, lock_token)

    async def _background_allowed(self) -> bool:
        prefs = await self.session.get(UserSettings, self.user_id, populate_existing=True)
        return bool(prefs and prefs.ai_enabled and prefs.daily_ai_enabled)

    async def prewarm_if_needed(self) -> str:
        """Background pre-warm entrypoint called by ARQ cron for a single user."""
        if not self._daily_ai_ready():
            return "skipped_ai"
        if not await self._background_allowed():
            return "skipped_ai"

        profile = await self.session.get(UserProfile, self.user_id)
        local_now = resolve_local_now(
            profile.timezone if profile else None,
            self.settings.ASSISTANT_DAILY_DEFAULT_TIMEZONE,
        )
        target_date = local_now.date()

        if await self._get_row(target_date) is not None:
            await self._mark_warmed(target_date)
            return "exists"
        if await self._in_backoff(target_date):
            return "skipped_backoff"

        lock_token = await self._acquire_lock(target_date)
        if lock_token is None:
            return "skipped_lock"

        try:
            if await self._get_row(target_date) is not None:
                return "exists"

            snapshot = await self._build_context_snapshot(profile, local_now, include_history=True)
            if not await self._background_allowed():
                return "skipped_ai"
            if not await self._reserve_chat_quota():
                return "skipped_quota"

            await self.session.commit()

            generated = await self._generate_with_ai(snapshot, temperature=0.75)
            if generated is None:
                await self._set_backoff(target_date)
                return "failed"

            await self._save_row(
                target_date=target_date,
                generated=generated,
                context_summary=snapshot["summary_meta"],
                increment_refresh=False,
            )
            return "generated"
        finally:
            await self._release_lock(target_date, lock_token)

    # ---- Context Snapshot Assembly ----

    async def _build_context_snapshot(
        self,
        profile: UserProfile | None,
        local_now: datetime,
        *,
        include_history: bool,
        extra_recent_prompts: list[str] | None = None,
    ) -> dict:
        target_date = local_now.date()
        weekday_idx = local_now.weekday()
        weekday_zh = WEEKDAY_ZH[weekday_idx]

        # 1. Wardrobe items
        items = list(
            (
                await self.session.execute(
                    select(Item)
                    .where(
                        Item.user_id == self.user_id,
                        Item.deleted_at.is_(None),
                        Item.status.in_(["active", "stored", "pending_disposal"]),
                        Item.category_id != PENDING_CATEGORY_ID,
                    )
                    .order_by(Item.created_at.desc())
                )
            )
            .scalars()
            .all()
        )
        active_items = [it for it in items if it.status == "active"]
        stored_count = sum(1 for it in items if it.status == "stored")
        pending_disposal_count = sum(1 for it in items if it.status == "pending_disposal")

        outfit_count = int(
            (
                await self.session.execute(
                    select(func.count())
                    .select_from(Outfit)
                    .where(Outfit.user_id == self.user_id, Outfit.deleted_at.is_(None))
                )
            ).scalar_one()
            or 0
        )

        user_settings = await self.session.get(UserSettings, self.user_id)
        dormant_days = int(
            user_settings.dormant_threshold_days
            if user_settings and user_settings.dormant_threshold_days
            else self.settings.DORMANT_DEFAULT_DAYS
        )
        dormant_cutoff = dormant_cutoff_date(target_date, dormant_days)
        recent_added_cutoff = datetime.now(UTC) - timedelta(days=14)

        slot_counts: Counter[str] = Counter()
        color_counts: Counter[str] = Counter()
        material_counts: Counter[str] = Counter()
        occasion_counts: Counter[str] = Counter()
        season_counts: Counter[str] = Counter()
        never_worn_items: list[Item] = []
        dormant_items: list[Item] = []
        recent_added_items: list[Item] = []

        for it in active_items:
            cat = CATEGORY_BY_ID.get(it.category_id)
            if cat:
                slot_counts[cat.slot] += 1
            if it.primary_color:
                color_counts[it.primary_color] += 1
            if it.material:
                material_counts[it.material] += 1
            for occ in it.occasions or []:
                occasion_counts[occ] += 1
            for sea in it.seasons or []:
                season_counts[sea] += 1
            if int(it.wear_count or 0) == 0:
                never_worn_items.append(it)
            elif it.last_worn_at is None or it.last_worn_at < dormant_cutoff:
                dormant_items.append(it)
            if it.created_at is not None:
                created = it.created_at if it.created_at.tzinfo else it.created_at.replace(tzinfo=UTC)
                if created >= recent_added_cutoff:
                    recent_added_items.append(it)

        # 2. Weather 3-day outlook (gracefully skipped if city unset or weather unavailable)
        weather_info = await self._fetch_weather_snapshot(profile, target_date)

        # Current temperature band gap check
        band_key = weather_info.get("temperature_band") if weather_info else None
        current_band_available: int | None = None
        if band_key and band_key in BAND_BY_KEY:
            bdef = BAND_BY_KEY[band_key]
            avail = 0
            for it in active_items:
                cat = CATEGORY_BY_ID.get(it.category_id)
                if not cat or cat.slot not in WARMTH_RELEVANT_SLOTS:
                    continue
                eff_w = effective_warmth(it.warmth_level, it.category_id)
                if bdef.warmth_min <= eff_w <= bdef.warmth_max:
                    avail += 1
            current_band_available = avail

        # 3. Recent 14-day wear logs
        wear_cutoff = target_date - timedelta(days=14)
        wear_logs = list(
            (
                await self.session.execute(
                    select(WearLog)
                    .where(
                        WearLog.user_id == self.user_id,
                        WearLog.deleted_at.is_(None),
                        WearLog.log_type == "actual",
                        WearLog.worn_date >= wear_cutoff,
                    )
                    .options(selectinload(WearLog.items).selectinload(WearLogItem.item))
                    .order_by(WearLog.worn_date.desc())
                    .limit(30)
                )
            )
            .scalars()
            .all()
        )
        recent_occ_counts: Counter[str] = Counter()
        recent_item_counts: Counter[str] = Counter()
        for wl in wear_logs:
            for occ in wl.occasions or []:
                recent_occ_counts[occ] += 1
            for wli in wl.items or []:
                if wli.item and wli.item.deleted_at is None and wli.item.name:
                    recent_item_counts[_sanitize_text(wli.item.name, 24)] += 1

        repeated_items = [
            f"{name}（近14天穿{cnt}次）"
            for name, cnt in recent_item_counts.most_common(3)
            if cnt >= 3
        ]

        # 4. Existing personal wardrobe notes (all non-deleted)
        existing_notes = await self._load_all_notes()

        # 5. Anti-repetition history from past 3 days
        recent_prompt_titles: list[str] = []
        if include_history:
            hist_rows = list(
                (
                    await self.session.execute(
                        select(AssistantDailySuggestion)
                        .where(
                            AssistantDailySuggestion.user_id == self.user_id,
                            AssistantDailySuggestion.target_date >= target_date - timedelta(days=3),
                            AssistantDailySuggestion.target_date < target_date,
                        )
                        .order_by(AssistantDailySuggestion.target_date.desc())
                        .limit(3)
                    )
                )
                .scalars()
                .all()
            )
            for hr in hist_rows:
                for p in hr.quick_prompts or []:
                    if isinstance(p, dict) and p.get("title"):
                        recent_prompt_titles.append(str(p["title"]))

        if extra_recent_prompts:
            recent_prompt_titles = list(dict.fromkeys([*extra_recent_prompts, *recent_prompt_titles]))[:16]

        delicate_owned = [
            MATERIAL_LABELS[m]
            for m in DELICATE_MATERIALS
            if material_counts.get(m, 0) > 0 and m in MATERIAL_LABELS
        ]
        top_colors = [
            f"{COLOR_BY_KEY[c].name_zh if c in COLOR_BY_KEY else c}({cnt})"
            for c, cnt in color_counts.most_common(4)
        ]
        top_occasions = [
            f"{OCCASION_LABELS.get(o, o)}({cnt})"
            for o, cnt in occasion_counts.most_common(4)
        ]
        slot_summary = [
            f"{SLOT_LABELS.get(s, s)}{cnt}件"
            for s, cnt in slot_counts.most_common()
            if cnt > 0
        ]

        # Prioritize never-worn items that fit current temperature band if known
        never_worn_sorted = never_worn_items
        if band_key and band_key in BAND_BY_KEY:
            bdef = BAND_BY_KEY[band_key]
            never_worn_sorted = sorted(
                never_worn_items,
                key=lambda it: 0 if it.category_id in NON_THERMAL_IDS else abs(
                    effective_warmth(it.warmth_level, it.category_id) - bdef.core_warmth
                ),
            )

        summary_meta = {
            "date": target_date.isoformat(),
            "weekday": weekday_zh,
            "city": weather_info.get("city") if weather_info else None,
            "temperature_band": band_key,
            "active_items": len(active_items),
            "never_worn": len(never_worn_items),
            "dormant": len(dormant_items),
            "notes_count": len(existing_notes),
        }

        return {
            "target_date": target_date,
            "weekday_idx": weekday_idx,
            "weekday_zh": weekday_zh,
            "day_rhythm": _day_rhythm_hint(weekday_idx),
            "season_zh": _season_hint(target_date.month),
            "profile": {
                "gender_zh": GENDER_ZH.get(profile.gender_preference, "中性") if profile else "中性",
                "height_cm": profile.height_cm if profile else None,
                "weight_kg": profile.weight_kg if profile else None,
                "city_name": _sanitize_text(profile.city_name or "", 30) if profile and profile.city_name else None,
                "style_tags_zh": [
                    STYLE_LABELS.get(s, s) for s in (profile.style_tags or [])
                ]
                if profile
                else [],
            },
            "weather": weather_info,
            "wardrobe": {
                "active_count": len(active_items),
                "stored_count": stored_count,
                "pending_disposal_count": pending_disposal_count,
                "outfit_count": outfit_count,
                "slot_summary": slot_summary,
                "top_colors": top_colors,
                "delicate_materials": delicate_owned,
                "top_occasions": top_occasions,
                "seasons": [SEASON_LABELS.get(s, s) for s, _ in season_counts.most_common(4)],
                "never_worn_count": len(never_worn_items),
                "never_worn_samples": [_sanitize_text(it.name, 24) for it in never_worn_sorted[:3] if it.name],
                "dormant_count": len(dormant_items),
                "dormant_days": dormant_days,
                "dormant_samples": [_sanitize_text(it.name, 24) for it in dormant_items[:2] if it.name],
                "recent_added_samples": [_sanitize_text(it.name, 24) for it in recent_added_items[:3] if it.name],
                "current_band_available": current_band_available,
            },
            "wear_recent": {
                "log_count_14d": len(wear_logs),
                "top_occasions": [OCCASION_LABELS.get(o, o) for o, _ in recent_occ_counts.most_common(3)],
                "repeated_items": repeated_items,
            },
            "existing_notes": existing_notes,
            "recent_prompt_titles": recent_prompt_titles,
            "summary_meta": summary_meta,
        }

    async def _fetch_weather_snapshot(self, profile: UserProfile | None, target_date: date) -> dict | None:
        if not profile or profile.latitude is None or profile.longitude is None or self.weather is None:
            return None
        try:
            fc = await self.weather.forecast(float(profile.latitude), float(profile.longitude), self.user_id, 3)
        except Exception as exc:
            logger.debug("daily_suggestions_weather_skipped", user_id=str(self.user_id), error=str(exc))
            return None

        daily = fc.get("daily") or []
        if not daily:
            return None

        today_w = next((d for d in daily if d.get("date") == target_date.isoformat()), daily[0])
        today_idx = daily.index(today_w) if today_w in daily else 0
        next_days = daily[today_idx + 1 : today_idx + 3]

        trend_notes: list[str] = []
        try:
            t_max = float(today_w.get("apparent_temp_max"))
            t_min = float(today_w.get("apparent_temp_min"))
            if t_max - t_min >= 9:
                trend_notes.append(f"今日昼夜温差大（{round(t_max - t_min)}°C）")
        except (TypeError, ValueError):
            t_max = None

        for offset, nd in enumerate(next_days, start=1):
            label = "明天" if offset == 1 else "后天"
            try:
                n_max = float(nd.get("apparent_temp_max"))
                if t_max is not None and abs(n_max - t_max) >= 5:
                    delta = round(n_max - t_max)
                    trend_notes.append(f"{label}{'升温' if delta > 0 else '降温'}约 {abs(delta)}°C")
            except (TypeError, ValueError):
                pass
            pprob = nd.get("precipitation_probability_max")
            if pprob is not None and int(pprob) >= 60:
                trend_notes.append(f"{label}降水概率较高（{int(pprob)}%，{nd.get('weather_text') or '有降水'}）")

        return {
            "city": _sanitize_text(profile.city_name or fc.get("location", {}).get("name") or "", 24),
            "weather_text": today_w.get("weather_text"),
            "apparent_temp_min": today_w.get("apparent_temp_min"),
            "apparent_temp_max": today_w.get("apparent_temp_max"),
            "temperature_band": today_w.get("temperature_band"),
            "temperature_band_text": today_w.get("temperature_band_text"),
            "precip_prob": today_w.get("precipitation_probability_max"),
            "wind_max": today_w.get("wind_speed_max"),
            "uv_max": today_w.get("uv_index_max"),
            "trend_notes": trend_notes[:3],
        }

    def _format_user_prompt(self, snapshot: dict) -> str:
        target_date: date = snapshot["target_date"]
        prof = snapshot["profile"]
        w = snapshot["weather"]
        wd = snapshot["wardrobe"]
        wr = snapshot["wear_recent"]
        notes = snapshot["existing_notes"]

        lines = [
            "## 今日时间节律",
            f"- 本地日期：{target_date.isoformat()}（{snapshot['weekday_zh']}，{snapshot['season_zh']}）",
            f"- 节律提示：{snapshot['day_rhythm']}",
            "",
            "## 用户画像",
        ]
        prof_bits = [f"穿衣倾向：{prof['gender_zh']}"]
        if prof.get("city_name"):
            prof_bits.append(f"常驻城市：{prof['city_name']}")
        if prof.get("style_tags_zh"):
            prof_bits.append(f"风格标签：{', '.join(prof['style_tags_zh'])}")
        if prof.get("height_cm"):
            prof_bits.append(f"身高：{prof['height_cm']}cm")
        if prof.get("weight_kg"):
            prof_bits.append(f"体重：{prof['weight_kg']}kg")
        lines.append("- " + " | ".join(prof_bits))

        lines.append("\n## 当地天气与近两日变化")
        if w:
            lines.append(
                f"- {w['city'] or '常驻城市'}：{w.get('weather_text') or '未知'}，"
                f"体感 {w.get('apparent_temp_min')}°C ~ {w.get('apparent_temp_max')}°C"
                f"（{w.get('temperature_band_text') or '温和'}），"
                f"降水概率 {w.get('precip_prob') or 0}%，风速 {w.get('wind_max') or 0} km/h，"
                f"紫外线 {w.get('uv_max') if w.get('uv_max') is not None else '-'}"
            )
            if w.get("trend_notes"):
                lines.append("- 趋势提示：" + "；".join(w["trend_notes"]))
        else:
            lines.append("- 用户暂未设置常驻城市（不要编造具体城市名或气温数字）。")

        lines.append("\n## 衣橱实况摘要")
        lines.append(
            f"- 在柜 {wd['active_count']} 件，收纳 {wd['stored_count']} 件，"
            f"待处理 {wd['pending_disposal_count']} 件，已保存搭配 {wd['outfit_count']} 套"
        )
        if wd["slot_summary"]:
            lines.append("- 部位构成：" + "、".join(wd["slot_summary"]))
        if wd["top_colors"]:
            lines.append("- 主色分布：" + "、".join(wd["top_colors"]))
        if wd["delicate_materials"]:
            lines.append("- 拥有重点/娇贵材质：" + "、".join(wd["delicate_materials"]))
        if wd["top_occasions"]:
            lines.append("- 衣橱主要场合：" + "、".join(wd["top_occasions"]))
        if wd["current_band_available"] is not None and w:
            gap_note = "（数量偏少，可关注缺口）" if wd["current_band_available"] <= 6 else ""
            lines.append(
                f"- 适配今日「{w.get('temperature_band_text') or ''}」温度带的单品：{wd['current_band_available']} 件{gap_note}"
            )
        if wd["recent_added_samples"]:
            lines.append("- 近 14 天新入单品：" + "、".join(wd["recent_added_samples"]))
        if wd["never_worn_count"] > 0:
            samples = f"（如：{'、'.join(wd['never_worn_samples'])}）" if wd["never_worn_samples"] else ""
            lines.append(f"- 从未穿过：{wd['never_worn_count']} 件{samples}")
        if wd["dormant_count"] > 0:
            samples = f"（如：{'、'.join(wd['dormant_samples'])}）" if wd["dormant_samples"] else ""
            lines.append(
                f"- 超过 {_format_dormant_span(wd['dormant_days'])}未穿：{wd['dormant_count']} 件{samples}"
            )

        lines.append("\n## 近 14 天穿着行为")
        lines.append(f"- 记录次数：{wr['log_count_14d']} 次")
        if wr["top_occasions"]:
            lines.append("- 高频场合：" + "、".join(wr["top_occasions"]))
        if wr["repeated_items"]:
            lines.append("- 高频重复单品：" + "、".join(wr["repeated_items"]))

        lines.append("\n## 已有个人穿搭笔记")
        if notes:
            for n in notes[:20]:
                content = _sanitize_text(n.get("content") or "", 100)
                if content:
                    lines.append(f"- {content}")
        else:
            lines.append("- 暂无个人穿搭笔记。")

        if snapshot["recent_prompt_titles"]:
            lines.append("\n## 近期已推送标题（今天请换一批新的角度与标题）")
            lines.append("- 近期快捷问题：" + " | ".join(snapshot["recent_prompt_titles"][:12]))

        lines.append("\n请严格返回包含 4 条 quick_prompts 的合法 JSON。")
        return "\n".join(lines)

    # ---- AI Generation & Validation ----

    async def _generate_with_ai(self, snapshot: dict, *, temperature: float) -> dict | None:
        user_prompt = self._format_user_prompt(snapshot)
        try:
            result = await self.provider.generate_daily_suggestions(
                DAILY_SUGGESTIONS_SYSTEM_PROMPT,
                user_prompt,
                temperature=temperature,
                timeout_seconds=float(self.settings.ASSISTANT_DAILY_SUGGESTIONS_TIMEOUT),
            )
        except Exception as exc:
            logger.warning("daily_suggestions_ai_failed", user_id=str(self.user_id), error=repr(exc))
            return None

        raw_data = result.get("data") if isinstance(result, dict) else None
        if not isinstance(raw_data, dict):
            logger.warning("daily_suggestions_ai_empty_payload", user_id=str(self.user_id))
            return None

        fallback_prompts = self._build_fallback_items(snapshot)
        prompts, valid_ai_prompts = self._validate_quick_prompts(
            raw_data.get("quick_prompts"),
            fallback_prompts,
        )

        # Require meaningful AI output; otherwise let caller fall back / report error
        if valid_ai_prompts < 2:
            logger.warning(
                "daily_suggestions_ai_insufficient",
                user_id=str(self.user_id),
                valid_prompts=valid_ai_prompts,
            )
            return None

        return {
            "quick_prompts": prompts,
            "model_name": result.get("model_name") or self.settings.effective_assistant_model,
            "prompt_tokens": result.get("prompt_tokens"),
            "completion_tokens": result.get("completion_tokens"),
            "latency_ms": result.get("duration_ms"),
        }

    def _validate_quick_prompts(
        self,
        raw_items,
        fallback_pool: list[dict],
    ) -> tuple[list[dict], int]:
        default_tags = ["TODAY", "STYLE", "SCENE", "INSIGHT"]
        cleaned: list[dict] = []
        seen_titles: set[str] = set()

        if isinstance(raw_items, list):
            for idx, entry in enumerate(raw_items):
                if len(cleaned) >= QUICK_PROMPT_COUNT:
                    break
                if not isinstance(entry, dict):
                    continue
                title = _clean_text(entry.get("title") or "", 28)
                text = _clean_text(entry.get("text") or "", 140)
                if len(title) < 4 or len(text) < 10:
                    continue
                norm_t = _norm_text(title)
                if not norm_t or norm_t in seen_titles:
                    continue
                seen_titles.add(norm_t)
                tag = _sanitize_tag(
                    entry.get("tag") or "",
                    default_tags[min(idx, len(default_tags) - 1)],
                )
                cleaned.append({"tag": tag, "title": title, "text": text})

        valid_ai_count = len(cleaned)
        for fb in fallback_pool:
            if len(cleaned) >= QUICK_PROMPT_COUNT:
                break
            norm_t = _norm_text(fb["title"])
            if norm_t in seen_titles:
                continue
            seen_titles.add(norm_t)
            cleaned.append(dict(fb))

        return cleaned[:QUICK_PROMPT_COUNT], valid_ai_count

    # ---- Smart Local Rule-Based Fallback ----

    def _build_fallback_items(self, snapshot: dict) -> list[dict]:
        w = snapshot["weather"]
        wd = snapshot["wardrobe"]
        weekday_idx: int = snapshot["weekday_idx"]
        season_zh: str = snapshot["season_zh"]
        day_seed = snapshot["target_date"].toordinal()

        # Slot 1: Weather / Today
        if w and w.get("city"):
            band_zh = w.get("temperature_band_text") or ""
            precip = int(w.get("precip_prob") or 0)
            if precip >= 60:
                p1 = {
                    "tag": "RAIN",
                    "title": f"{w['city']}有雨，今天怎么穿不狼狈？",
                    "text": f"结合{w['city']}今天高降水概率和我的个人笔记，从衣柜里选 2 套既耐脏防水又好看的搭配。",
                }
            elif w.get("trend_notes"):
                p1 = {
                    "tag": "TODAY",
                    "title": f"{w['city']}{band_zh}天，今天穿什么最合适？",
                    "text": f"结合{w['city']}今天的天气变化和我的个人笔记，从衣柜里推荐 2 套今天穿的搭配并说明理由。",
                }
            else:
                p1 = {
                    "tag": "TODAY",
                    "title": "今天穿什么最合适？",
                    "text": f"结合{w['city']}今天{band_zh}天气和我的个人笔记，从衣柜里给我推荐 2 套今天穿的搭配并说明理由。",
                }
        else:
            p1 = {
                "tag": "TODAY",
                "title": f"{season_zh}日常怎么搭更出彩？",
                "text": f"结合当前{season_zh}气温和我的个人笔记，从衣柜里给我推荐 2 套今天穿的搭配，并说明配色与层次理由。",
            }

        # Slot 2: Wardrobe activation (new / never-worn / dormant / cold-start)
        if wd["active_count"] < 5:
            p2 = {
                "tag": "STARTER",
                "title": "现有单品怎么搭出最多造型？",
                "text": "帮我看看衣柜里现有的几件衣服能互相组合出哪些造型，如果先补 2 件最百搭的基础款建议买什么？",
            }
        elif wd["recent_added_samples"] and day_seed % 2 == 0:
            newest = wd["recent_added_samples"][0]
            p2 = {
                "tag": "NEW IN",
                "title": f"新入的「{newest[:10]}」怎么搭？",
                "text": f"我最近刚录入了「{newest}」，帮我用衣柜里已有的单品给它搭出 2~3 套不同场合的穿法。",
            }
        elif wd["never_worn_count"] > 0:
            p2 = {
                "tag": "REVIVE",
                "title": f"救活 {wd['never_worn_count']} 件还没穿过的衣服",
                "text": "帮我盘点衣柜里从未穿过的衣服，挑出适合当前季节的单品和现有主力衣物配成可穿搭配。",
            }
        else:
            p2 = {
                "tag": "AUDIT",
                "title": "盘点闲置与久未上身的衣服",
                "text": (
                    f"帮我盘点衣柜里超过 {_format_dormant_span(wd['dormant_days'])}没穿的衣服，"
                    "看看哪些还能救活，哪些建议断舍离？"
                ),
            }

        # Slot 3: Weekday / Scene
        if weekday_idx in (3, 4, 5):
            p3 = {
                "tag": "PACKING",
                "title": "周末 3 天短途胶囊打包",
                "text": "我周末要出门 3 天，请结合近期天气帮我从衣柜挑一个最精简、可以互相叠穿的胶囊行李清单。",
            }
        else:
            p3 = {
                "tag": "COMMUTE",
                "title": "本周 3 天不重样通勤搭配",
                "text": "结合近期天气和我的穿着习惯，帮我从衣柜规划 3 套风格略有区分、早晚温差也舒适的通勤穿搭。",
            }

        # Slot 4: Gap / Structure / Care
        if wd["delicate_materials"] and day_seed % 3 == 0:
            mats = "、".join(wd["delicate_materials"][:2])
            p4 = {
                "tag": "CARE",
                "title": f"{mats}单品换季收纳与护理",
                "text": f"我衣柜里有不少{mats}材质的衣服，帮我梳理一下日常穿着避雷和洗护保养要点。",
            }
        else:
            p4 = {
                "tag": "GAP",
                "title": "衣橱体检：最缺什么单品？",
                "text": "分析一下我现在的衣橱结构和温区分布，我最缺什么品类的单品？如果要补 1~2 件最百搭的，建议买什么？",
            }

        return [p1, p2, p3, p4]

    def _build_fallback_response(
        self,
        *,
        snapshot: dict,
        target_date: date,
        ai_available: bool,
        refresh_count: int,
    ) -> dict:
        prompts = self._build_fallback_items(snapshot)
        manual_limit = max(1, int(self.settings.ASSISTANT_DAILY_MANUAL_REFRESH_LIMIT))
        remaining = max(0, manual_limit - refresh_count)
        return {
            "date": target_date.isoformat(),
            "generation_mode": "fallback",
            "generated_at": None,
            "is_cached": False,
            "ai_available": ai_available,
            "can_refresh": bool(ai_available and remaining > 0),
            "manual_refresh_used": refresh_count,
            "manual_refresh_limit": manual_limit,
            "manual_refresh_remaining": remaining,
            "quick_prompts": prompts[:QUICK_PROMPT_COUNT],
        }

    # ---- Persistence & Serialization ----

    async def _get_row(self, target_date: date) -> AssistantDailySuggestion | None:
        return await self.session.scalar(
            select(AssistantDailySuggestion).where(
                AssistantDailySuggestion.user_id == self.user_id,
                AssistantDailySuggestion.target_date == target_date,
            )
        )

    async def _save_row(
        self,
        *,
        target_date: date,
        generated: dict,
        context_summary: dict,
        increment_refresh: bool,
    ) -> AssistantDailySuggestion:
        now = datetime.now(UTC)
        existing = await self._get_row(target_date)
        if existing is not None:
            existing.generation_mode = "ai"
            existing.quick_prompts = generated["quick_prompts"]
            existing.context_summary = context_summary
            existing.model_name = generated.get("model_name")
            existing.prompt_tokens = generated.get("prompt_tokens")
            existing.completion_tokens = generated.get("completion_tokens")
            existing.latency_ms = generated.get("latency_ms")
            if increment_refresh:
                existing.refresh_count = int(existing.refresh_count or 0) + 1
            existing.generated_at = now
            await self.session.commit()
            await self._mark_warmed(target_date)
            return existing

        row = AssistantDailySuggestion(
            id=uuid7(),
            user_id=self.user_id,
            target_date=target_date,
            generation_mode="ai",
            quick_prompts=generated["quick_prompts"],
            context_summary=context_summary,
            model_name=generated.get("model_name"),
            prompt_tokens=generated.get("prompt_tokens"),
            completion_tokens=generated.get("completion_tokens"),
            latency_ms=generated.get("latency_ms"),
            refresh_count=1 if increment_refresh else 0,
            generated_at=now,
        )
        self.session.add(row)
        try:
            await self.session.commit()
            await self._mark_warmed(target_date)
            return row
        except IntegrityError:
            await self.session.rollback()
            existing = await self._get_row(target_date)
            if existing is None:
                raise
            if increment_refresh:
                existing.quick_prompts = generated["quick_prompts"]
                existing.context_summary = context_summary
                existing.model_name = generated.get("model_name")
                existing.prompt_tokens = generated.get("prompt_tokens")
                existing.completion_tokens = generated.get("completion_tokens")
                existing.latency_ms = generated.get("latency_ms")
                existing.refresh_count = int(existing.refresh_count or 0) + 1
                existing.generated_at = now
                await self.session.commit()
            await self._mark_warmed(target_date)
            return existing

    def _serialize_row(
        self,
        row: AssistantDailySuggestion,
        *,
        is_cached: bool,
        ai_available: bool,
    ) -> dict:
        manual_limit = max(1, int(self.settings.ASSISTANT_DAILY_MANUAL_REFRESH_LIMIT))
        used = max(0, int(row.refresh_count or 0))
        remaining = max(0, manual_limit - used)
        return {
            "date": row.target_date.isoformat(),
            "generation_mode": row.generation_mode,
            "generated_at": iso(row.generated_at),
            "is_cached": is_cached,
            "ai_available": ai_available,
            "can_refresh": bool(ai_available and remaining > 0),
            "manual_refresh_used": used,
            "manual_refresh_limit": manual_limit,
            "manual_refresh_remaining": remaining,
            "quick_prompts": list(row.quick_prompts or []),
        }

    async def _load_all_notes(self) -> list[dict]:
        rows = (
            await self.session.execute(
                select(WardrobeNote)
                .where(
                    WardrobeNote.user_id == self.user_id,
                    WardrobeNote.deleted_at.is_(None),
                )
                .order_by(WardrobeNote.created_at.desc())
            )
        ).scalars().all()
        return [{"id": str(r.id), "content": r.content} for r in rows]

    # ---- Redis Lock, Backoff & Quotas ----

    def _daily_ai_ready(self) -> bool:
        return bool(
            self.settings.ASSISTANT_DAILY_SUGGESTIONS_ENABLED
            and self.settings.ASSISTANT_ENABLED
            and self.settings.STYLING_API_KEY.strip()
        )

    def _lock_key(self, target_date: date) -> str:
        return f"assistant_daily_lock:{self.user_id}:{target_date.isoformat()}"

    def _backoff_key(self, target_date: date) -> str:
        return f"assistant_daily_backoff:{self.user_id}:{target_date.isoformat()}"

    def _warmed_key(self, target_date: date) -> str:
        return f"assistant_daily_warmed:{self.user_id}:{target_date.isoformat()}"

    async def _mark_warmed(self, target_date: date) -> None:
        if self.redis is None:
            return
        try:
            await self.redis.set(self._warmed_key(target_date), "1", ex=86400)
        except Exception:
            pass

    async def _acquire_lock(self, target_date: date) -> str | None:
        if self.redis is None:
            return "no-redis"
        token = str(uuid4())
        try:
            ok = await self.redis.set(self._lock_key(target_date), token, nx=True, ex=LOCK_TTL_SECONDS)
            return token if ok else None
        except Exception as exc:
            logger.warning("daily_suggestions_lock_error", user_id=str(self.user_id), error=str(exc))
            return "lock-fallback"

    async def _release_lock(self, target_date: date, token: str) -> None:
        if self.redis is None or token in ("no-redis", "lock-fallback"):
            return
        try:
            await self.redis.eval(_RELEASE_LOCK_LUA, 1, self._lock_key(target_date), token)
        except Exception:
            pass

    async def _wait_for_inflight_row(self, target_date: date) -> AssistantDailySuggestion | None:
        max_wait = min(max(6.0, float(self.settings.ASSISTANT_DAILY_SUGGESTIONS_TIMEOUT)), 20.0)
        interval = 0.4
        steps = max(1, int(max_wait / interval))
        for _ in range(steps):
            await asyncio.sleep(interval)
            row = await self._get_row(target_date)
            if row is not None:
                return row
            if self.redis is not None:
                try:
                    if not await self.redis.get(self._lock_key(target_date)):
                        # Worker finished or failed early; re-check DB once and stop waiting.
                        return await self._get_row(target_date)
                except Exception:
                    pass
        return None

    async def _in_backoff(self, target_date: date) -> bool:
        if self.redis is None:
            return False
        try:
            return bool(await self.redis.get(self._backoff_key(target_date)))
        except Exception:
            return False

    async def _set_backoff(self, target_date: date) -> None:
        if self.redis is None:
            return
        try:
            await self.redis.set(self._backoff_key(target_date), "1", ex=BACKOFF_TTL_SECONDS)
        except Exception:
            pass

    async def _clear_backoff(self, target_date: date) -> None:
        if self.redis is None:
            return
        try:
            await self.redis.delete(self._backoff_key(target_date))
        except Exception:
            pass

    async def _reserve_chat_quota(self) -> bool:
        if self.redis is None:
            return True
        try:
            limiter = RateLimiter(self.redis)
            return await limiter.reserve(
                f"chat_day:{self.user_id}",
                1,
                int(self.settings.CHAT_DAILY_LIMIT_PER_USER),
                86400,
            )
        except Exception as exc:
            logger.warning("daily_suggestions_quota_check_failed", user_id=str(self.user_id), error=str(exc))
            return True

    async def _reserve_refresh_minute_limit(self) -> bool:
        if self.redis is None:
            return True
        try:
            limiter = RateLimiter(self.redis)
            return await limiter.reserve(f"assistant_daily_refresh_min:{self.user_id}", 1, 2, 60)
        except Exception:
            return True


async def enqueue_user_daily_prewarm(
    arq,
    settings: Settings,
    user_id: UUID | str,
    *,
    redis=None,
    tz_name: str | None = None,
) -> bool:
    """Fire-and-forget enqueue of a user's daily AI suggestions into the ARQ worker."""
    if arq is None or not hasattr(arq, "enqueue_job"):
        return False
    if not (
        settings.ASSISTANT_DAILY_SUGGESTIONS_ENABLED
        and settings.ASSISTANT_ENABLED
        and settings.STYLING_API_KEY.strip()
    ):
        return False

    uid_str = str(user_id)
    local_date = resolve_local_now(tz_name, settings.ASSISTANT_DAILY_DEFAULT_TIMEZONE).date().isoformat()
    if redis is not None and hasattr(redis, "get"):
        try:
            if await redis.get(f"assistant_daily_warmed:{uid_str}:{local_date}"):
                return False
            if await redis.get(f"assistant_daily_backoff:{uid_str}:{local_date}"):
                return False
        except Exception:
            pass

    try:
        await arq.enqueue_job(
            "prewarm_user_daily_suggestions",
            uid_str,
            _job_id=f"daily_prewarm:{uid_str}",
        )
        return True
    except Exception as exc:
        logger.debug("daily_suggestions_enqueue_skipped", user_id=uid_str, error=str(exc))
        return False


async def prewarm_single_user(
    session_factory,
    settings: Settings,
    provider: StylingProvider,
    weather_provider: WeatherProvider,
    user_id: UUID,
    *,
    redis=None,
) -> str:
    """Background worker handler for a single user's daily AI suggestions."""
    async with session_factory() as session:
        weather_svc = WeatherService(session, settings, weather_provider)
        svc = DailySuggestionService(
            session,
            settings,
            provider,
            weather_svc,
            user_id,
            redis=redis,
        )
        outcome = await svc.prewarm_if_needed()
    logger.info("daily_suggestions_user_prewarmed", user_id=str(user_id), outcome=outcome)
    return outcome


async def prewarm_daily_suggestions(
    session_factory,
    settings: Settings,
    provider: StylingProvider,
    weather_provider: WeatherProvider,
    *,
    redis=None,
    now_utc: datetime | None = None,
) -> dict:
    """Hourly ARQ cron job: pre-warm today's AI suggestions for recently active users."""
    if not (
        settings.ASSISTANT_DAILY_PREWARM_ENABLED
        and settings.ASSISTANT_DAILY_SUGGESTIONS_ENABLED
        and settings.ASSISTANT_ENABLED
        and settings.STYLING_API_KEY.strip()
    ):
        return {"candidates": 0, "generated": 0, "skipped": 0, "failed": 0, "pruned": 0}

    now = now_utc or datetime.now(UTC)
    active_cutoff = now - timedelta(days=max(1, int(settings.ASSISTANT_DAILY_PREWARM_ACTIVE_DAYS)))
    prewarm_hour = max(0, min(23, int(settings.ASSISTANT_DAILY_PREWARM_HOUR)))
    batch_limit = max(1, int(settings.ASSISTANT_DAILY_PREWARM_BATCH_LIMIT))

    recent_refresh_exists = select(RefreshToken.id).where(
        RefreshToken.user_id == User.id,
        RefreshToken.created_at >= active_cutoff,
    ).exists()
    recent_session_exists = select(AssistantSession.id).where(
        AssistantSession.user_id == User.id,
        AssistantSession.last_message_at >= active_cutoff,
    ).exists()
    recent_wear_exists = select(WearLog.id).where(
        WearLog.user_id == User.id,
        WearLog.created_at >= active_cutoff,
    ).exists()

    target_user_ids: list[UUID] = []
    pruned = 0

    async with session_factory() as session:
        rows = (
            await session.execute(
                select(User.id, UserProfile.timezone)
                .outerjoin(UserProfile, UserProfile.user_id == User.id)
                .outerjoin(UserSettings, UserSettings.user_id == User.id)
                .where(
                    User.is_active.is_(True),
                    User.deleted_at.is_(None),
                    UserSettings.ai_enabled.is_(True),
                    UserSettings.daily_ai_enabled.is_(True),
                    or_(
                        User.last_login_at >= active_cutoff,
                        recent_refresh_exists,
                        recent_session_exists,
                        recent_wear_exists,
                    ),
                )
            )
        ).all()

        due_pairs: list[tuple[UUID, date]] = []
        candidate_dates: set[date] = set()
        for uid, tz_name in rows:
            local_now = resolve_local_now(
                tz_name,
                settings.ASSISTANT_DAILY_DEFAULT_TIMEZONE,
                now_utc=now,
            )
            if local_now.hour < prewarm_hour:
                continue
            d = local_now.date()
            due_pairs.append((uid, d))
            candidate_dates.add(d)

        existing_pairs: set[tuple[UUID, date]] = set()
        if due_pairs and candidate_dates:
            due_uids = [uid for uid, _ in due_pairs]
            existing_rows = (
                await session.execute(
                    select(
                        AssistantDailySuggestion.user_id,
                        AssistantDailySuggestion.target_date,
                    ).where(
                        AssistantDailySuggestion.user_id.in_(due_uids),
                        AssistantDailySuggestion.target_date.in_(list(candidate_dates)),
                    )
                )
            ).all()
            existing_pairs = {(r[0], r[1]) for r in existing_rows}

        for uid, d in due_pairs:
            if (uid, d) not in existing_pairs:
                target_user_ids.append(uid)
                if len(target_user_ids) >= batch_limit:
                    break

        prune_before = now.date() - timedelta(days=HISTORY_RETENTION_DAYS)
        res = await session.execute(
            delete(AssistantDailySuggestion).where(AssistantDailySuggestion.target_date < prune_before)
        )
        pruned = int(res.rowcount or 0)
        await session.commit()

    sem = asyncio.Semaphore(3)
    counts = Counter[str]()

    async def _run_one(uid: UUID) -> None:
        async with sem:
            try:
                async with session_factory() as user_session:
                    weather_svc = WeatherService(user_session, settings, weather_provider)
                    svc = DailySuggestionService(
                        user_session,
                        settings,
                        provider,
                        weather_svc,
                        uid,
                        redis=redis,
                    )
                    outcome = await svc.prewarm_if_needed()
                    counts[outcome] += 1
            except Exception as exc:
                counts["failed"] += 1
                logger.warning("daily_suggestions_prewarm_user_failed", user_id=str(uid), error=repr(exc))

    if target_user_ids:
        await asyncio.gather(*(_run_one(uid) for uid in target_user_ids))

    summary = {
        "candidates": len(target_user_ids),
        "generated": counts["generated"],
        "skipped": sum(v for k, v in counts.items() if k.startswith("skipped") or k == "exists"),
        "failed": counts["failed"],
        "pruned": pruned,
    }
    logger.info("daily_suggestions_prewarm_completed", **summary)
    return summary
