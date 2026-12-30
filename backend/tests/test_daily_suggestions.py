from __future__ import annotations

from datetime import UTC, date, datetime
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest

from app.config import Settings
from app.core.errors import AppError
from app.models.assistant import AssistantDailySuggestion
from app.models.user import UserProfile, UserSettings
from app.providers.styling.base import StylingProvider
from app.services.daily_suggestion_service import (
    DailySuggestionService,
    enqueue_user_daily_prewarm,
    prewarm_daily_suggestions,
    resolve_local_now,
)


def _make_settings(**overrides) -> Settings:
    base = {
        "APP_SECRET_KEY": "test-secret",
        "DATABASE_URL": "postgresql+asyncpg://u:p@localhost:5432/db",
        "STYLING_ENABLED": True,
        "STYLING_API_KEY": "sk-test-key",
        "STYLING_MODEL": "deepseek-flash",
        "ASSISTANT_ENABLED": True,
        "ASSISTANT_DAILY_SUGGESTIONS_ENABLED": True,
        "ASSISTANT_DAILY_MANUAL_REFRESH_LIMIT": 3,
        "CHAT_DAILY_LIMIT_PER_USER": 200,
    }
    base.update(overrides)
    return Settings(**base)


class _FakeRedis:
    """In-memory async Redis supporting locks, backoff keys, and RateLimiter Lua reserve."""

    def __init__(self, initial: dict[str, str] | None = None) -> None:
        self.store: dict[str, str] = dict(initial or {})

    async def get(self, key: str):
        return self.store.get(key)

    async def set(self, key: str, value: str, *, nx: bool = False, ex: int | None = None):
        if nx and key in self.store:
            return False
        self.store[key] = str(value)
        return True

    async def delete(self, key: str):
        return 1 if self.store.pop(key, None) is not None else 0

    async def eval(self, script: str, numkeys: int, key: str, *args):
        if "INCRBY" in script:
            amount = int(args[0])
            limit = int(args[1])
            used = int(self.store.get(key, "0"))
            if used + amount > limit:
                return 0
            self.store[key] = str(used + amount)
            return 1
        if "redis.call('DEL'" in script:
            token = str(args[0])
            if self.store.get(key) == token:
                self.store.pop(key, None)
                return 1
            return 0
        raise NotImplementedError(script)

    def chat_day_used(self, user_id: UUID) -> int:
        prefix = f"rl:chat_day:{user_id}:"
        for k, v in self.store.items():
            if k.startswith(prefix):
                return int(v)
        return 0


class _FakeSession:
    def __init__(
        self,
        *,
        profile: SimpleNamespace | None = None,
        user_settings: SimpleNamespace | None = None,
    ) -> None:
        self.profile = profile
        self.user_settings = user_settings
        self.rows: dict[tuple[UUID, date], AssistantDailySuggestion] = {}
        self.commits = 0

    async def get(self, model, pk, **kwargs):
        if model is UserProfile:
            return self.profile
        if model is UserSettings:
            return self.user_settings
        return None

    def add(self, obj) -> None:
        if isinstance(obj, AssistantDailySuggestion):
            self.rows[(obj.user_id, obj.target_date)] = obj

    async def commit(self) -> None:
        self.commits += 1

    async def rollback(self) -> None:
        pass


class _FakeProvider(StylingProvider):
    name = "fake"

    def __init__(self, responses: list[dict] | None = None, *, fail: bool = False) -> None:
        self.responses = list(responses or [])
        self.fail = fail
        self.calls: list[dict] = []

    async def generate_daily_suggestions(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        temperature: float = 0.75,
        timeout_seconds: float | None = None,
    ) -> dict:
        self.calls.append(
            {
                "system_prompt": system_prompt,
                "user_prompt": user_prompt,
                "temperature": temperature,
            }
        )
        if self.fail:
            raise RuntimeError("upstream timeout")
        payload = self.responses.pop(0) if self.responses else _sample_ai_payload(len(self.calls))
        return {
            "data": payload,
            "model_name": "fake-daily-model",
            "prompt_tokens": 420,
            "completion_tokens": 260,
            "duration_ms": 650,
        }


def _sample_ai_payload(batch: int = 1) -> dict:
    return {
        "quick_prompts": [
            {
                "tag": "COLD",
                "title": f"北京降温叠穿方案第{batch}批",
                "text": f"结合北京明天降温 6°C 和我的羊毛大衣，帮我搭 2 套第{batch}批保暖通勤造型。",
            },
            {
                "tag": "NEW IN",
                "title": f"新入灯芯绒衬衫搭法第{batch}批",
                "text": f"帮我把刚入手的焦糖色灯芯绒衬衫和衣柜现有下装搭出 2 套第{batch}批穿法。",
            },
            {
                "tag": "WEEKEND",
                "title": f"周末聚餐放松造型第{batch}批",
                "text": f"周五晚上和朋友聚餐，结合天气从衣柜里挑一套轻松又显气质的第{batch}批搭配。",
            },
            {
                "tag": "GAP",
                "title": f"寒冷温区单品缺口体检第{batch}批",
                "text": f"分析一下我寒冷温区还缺什么内搭或鞋履，如果要补 1 件百搭款第{batch}批推荐什么？",
            },
        ],
    }


def _sample_snapshot(
    *,
    target_date: date = date(2026, 12, 25),
    existing_notes: list[dict] | None = None,
    recent_prompts: list[str] | None = None,
) -> dict:
    notes = list(existing_notes or [])
    return {
        "target_date": target_date,
        "weekday_idx": target_date.weekday(),
        "weekday_zh": "周五",
        "day_rhythm": "临近周末（适合考虑周末放松穿搭或短途打包）",
        "season_zh": "冬季",
        "profile": {
            "gender_zh": "女性",
            "height_cm": 165,
            "weight_kg": None,
            "city_name": "北京",
            "style_tags_zh": ["简约", "通勤"],
        },
        "weather": {
            "city": "北京",
            "weather_text": "多云",
            "apparent_temp_min": -4,
            "apparent_temp_max": 3,
            "temperature_band": "cold",
            "temperature_band_text": "寒冷",
            "precip_prob": 20,
            "wind_max": 18,
            "uv_max": 3,
            "trend_notes": ["明天降温约 6°C"],
        },
        "wardrobe": {
            "active_count": 18,
            "stored_count": 4,
            "pending_disposal_count": 1,
            "outfit_count": 5,
            "slot_summary": ["上装7件", "下装5件", "外套4件", "鞋履2件"],
            "top_colors": ["黑色(6)", "藏青(4)", "米白(3)"],
            "delicate_materials": ["羊毛", "麂皮"],
            "top_occasions": ["通勤(12)", "休闲(8)"],
            "seasons": ["冬", "秋"],
            "never_worn_count": 3,
            "never_worn_samples": ["焦糖色灯芯绒衬衫", "灰色羊绒围巾"],
            "dormant_count": 2,
            "dormant_days": 365,
            "dormant_samples": ["墨绿百褶裙"],
            "recent_added_samples": ["焦糖色灯芯绒衬衫"],
            "current_band_available": 4,
        },
        "wear_recent": {
            "log_count_14d": 6,
            "top_occasions": ["通勤"],
            "repeated_items": ["黑色直筒西裤（近14天穿4次）"],
        },
        "existing_notes": notes,
        "recent_prompt_titles": list(recent_prompts or []),
        "summary_meta": {"date": target_date.isoformat(), "city": "北京", "active_items": 18},
    }


def _wire_service(
    monkeypatch,
    *,
    user_id: UUID,
    session: _FakeSession,
    provider: StylingProvider,
    redis: _FakeRedis | None,
    settings: Settings | None = None,
    notes_box: list[dict] | None = None,
) -> DailySuggestionService:
    svc = DailySuggestionService(
        session=session,  # type: ignore[arg-type]
        settings=settings or _make_settings(),
        provider=provider,
        weather=None,  # type: ignore[arg-type]
        user_id=user_id,
        redis=redis,
    )
    shared_notes = notes_box if notes_box is not None else []

    async def _fake_get_row(target_date: date):
        return session.rows.get((user_id, target_date))

    async def _fake_load_notes():
        return list(shared_notes)

    async def _fake_build_snapshot(
        profile,
        local_now,
        *,
        include_history: bool,
        extra_recent_prompts=None,
    ):
        return _sample_snapshot(
            target_date=local_now.date(),
            existing_notes=list(shared_notes),
            recent_prompts=extra_recent_prompts,
        )

    monkeypatch.setattr(svc, "_get_row", _fake_get_row)
    monkeypatch.setattr(svc, "_load_all_notes", _fake_load_notes)
    monkeypatch.setattr(svc, "_build_context_snapshot", _fake_build_snapshot)
    return svc


def test_resolve_local_now_handles_valid_and_invalid_timezones():
    utc_dt = datetime(2026, 12, 25, 1, 30, tzinfo=UTC)
    sh = resolve_local_now("Asia/Shanghai", now_utc=utc_dt)
    ny = resolve_local_now("America/New_York", now_utc=utc_dt)
    fallback = resolve_local_now("Invalid/Zone", default_tz="Asia/Shanghai", now_utc=utc_dt)

    assert sh.date() == date(2026, 12, 25)
    assert sh.hour == 9
    assert ny.date() == date(2026, 12, 24)
    assert ny.hour == 20
    assert fallback.date() == date(2026, 12, 25)
    assert fallback.hour == 9


def test_format_user_prompt_includes_key_context_signals():
    svc = DailySuggestionService(
        session=None,  # type: ignore[arg-type]
        settings=_make_settings(),
        provider=None,  # type: ignore[arg-type]
        weather=None,  # type: ignore[arg-type]
        user_id=uuid4(),
    )
    snap = _sample_snapshot(
        existing_notes=[{"content": "日常偏好极简黑白灰配色"}],
        recent_prompts=["昨天推过的标题"],
    )
    prompt = svc._format_user_prompt(snap)

    assert "明天降温约 6°C" in prompt
    assert "羊毛、麂皮" in prompt
    assert "焦糖色灯芯绒衬衫" in prompt
    assert "黑色直筒西裤（近14天穿4次）" in prompt
    assert "日常偏好极简黑白灰配色" in prompt
    assert "昨天推过的标题" in prompt


def test_validation_strips_markers_and_pads_quick_prompts():
    svc = DailySuggestionService(
        session=None,  # type: ignore[arg-type]
        settings=_make_settings(),
        provider=None,  # type: ignore[arg-type]
        weather=None,  # type: ignore[arg-type]
        user_id=uuid4(),
    )
    existing = [{"content": "工作日通勤避免露肩和超短下装"}]
    snap = _sample_snapshot(existing_notes=existing)
    fb_prompts = svc._build_fallback_items(snap)

    raw_prompts = [
        {"tag": "!!rain!!", "title": "明天降温[[i01]]怎么穿？", "text": "帮我用羊毛大衣[[i02]]配两套明天降温的通勤造型。"},
        {"tag": "new in", "title": "新入衬衫搭法", "text": "焦糖色灯芯绒衬衫怎么和衣柜里的深色长裤搭配？"},
        # Duplicate title should be skipped
        {"tag": "DUP", "title": "新入衬衫搭法", "text": "重复标题测试文本，应该被自动过滤掉。"},
    ]
    prompts, valid_p = svc._validate_quick_prompts(raw_prompts, fb_prompts)
    assert valid_p == 2
    assert len(prompts) == 4
    assert prompts[0]["tag"] == "RAIN"
    assert "[[i01]]" not in prompts[0]["title"]
    assert "[[i02]]" not in prompts[0]["text"]
    assert prompts[1]["tag"] == "NEW IN"


@pytest.mark.asyncio
async def test_get_today_caches_in_db_and_charges_quota_once(monkeypatch):
    uid = uuid4()
    session = _FakeSession(
        profile=SimpleNamespace(timezone="Asia/Shanghai"),
        user_settings=SimpleNamespace(ai_enabled=True, daily_ai_enabled=True),
    )
    redis = _FakeRedis()
    provider = _FakeProvider([_sample_ai_payload(1)])
    svc = _wire_service(monkeypatch, user_id=uid, session=session, provider=provider, redis=redis)

    first = await svc.get_today()
    assert first["generation_mode"] == "ai"
    assert first["is_cached"] is False
    assert first["can_refresh"] is True
    assert first["manual_refresh_used"] == 0
    assert first["manual_refresh_remaining"] == 3
    assert len(first["quick_prompts"]) == 4
    assert "note_templates" not in first
    assert len(provider.calls) == 1
    assert redis.chat_day_used(uid) == 1

    second = await svc.get_today()
    assert second["generation_mode"] == "ai"
    assert second["is_cached"] is True
    assert len(provider.calls) == 1
    assert redis.chat_day_used(uid) == 1


@pytest.mark.asyncio
async def test_get_today_respects_ai_disabled_and_never_calls_provider(monkeypatch):
    uid = uuid4()
    session = _FakeSession(
        profile=SimpleNamespace(timezone="Asia/Shanghai"),
        user_settings=SimpleNamespace(ai_enabled=False),
    )
    redis = _FakeRedis()
    provider = _FakeProvider()
    svc = _wire_service(monkeypatch, user_id=uid, session=session, provider=provider, redis=redis)

    res = await svc.get_today()
    assert res["generation_mode"] == "fallback"
    assert res["ai_available"] is False
    assert res["can_refresh"] is False
    assert len(res["quick_prompts"]) == 4
    assert "note_templates" not in res
    assert len(provider.calls) == 0
    assert redis.chat_day_used(uid) == 0
    assert len(session.rows) == 0


@pytest.mark.asyncio
async def test_get_today_silently_falls_back_when_chat_quota_exhausted(monkeypatch):
    uid = uuid4()
    import time

    bucket = int(time.time()) // 86400
    redis = _FakeRedis({f"rl:chat_day:{uid}:{bucket}": "200"})
    session = _FakeSession(
        profile=SimpleNamespace(timezone="Asia/Shanghai"),
        user_settings=SimpleNamespace(ai_enabled=True, daily_ai_enabled=True),
    )
    provider = _FakeProvider()
    svc = _wire_service(monkeypatch, user_id=uid, session=session, provider=provider, redis=redis)

    res = await svc.get_today()
    assert res["generation_mode"] == "fallback"
    assert len(res["quick_prompts"]) == 4
    assert len(provider.calls) == 0
    assert redis.chat_day_used(uid) == 200


@pytest.mark.asyncio
async def test_get_today_sets_backoff_on_upstream_failure_without_persisting(monkeypatch):
    uid = uuid4()
    session = _FakeSession(
        profile=SimpleNamespace(timezone="Asia/Shanghai"),
        user_settings=SimpleNamespace(ai_enabled=True, daily_ai_enabled=True),
    )
    redis = _FakeRedis()
    provider = _FakeProvider(fail=True)
    svc = _wire_service(monkeypatch, user_id=uid, session=session, provider=provider, redis=redis)

    res1 = await svc.get_today()
    assert res1["generation_mode"] == "fallback"
    assert len(session.rows) == 0
    assert len(provider.calls) == 1
    assert any(k.startswith(f"assistant_daily_backoff:{uid}:") for k in redis.store)

    # Second call during backoff skips provider
    res2 = await svc.get_today()
    assert res2["generation_mode"] == "fallback"
    assert len(provider.calls) == 1


@pytest.mark.asyncio
async def test_refresh_today_caps_at_three_passes_previous_titles_and_preserves_on_failure(monkeypatch):
    uid = uuid4()
    session = _FakeSession(
        profile=SimpleNamespace(timezone="Asia/Shanghai"),
        user_settings=SimpleNamespace(ai_enabled=True, daily_ai_enabled=True),
    )
    redis = _FakeRedis()
    provider = _FakeProvider(
        [
            _sample_ai_payload(1),
            _sample_ai_payload(2),
            _sample_ai_payload(3),
            _sample_ai_payload(4),
        ]
    )
    svc = _wire_service(monkeypatch, user_id=uid, session=session, provider=provider, redis=redis)

    # Initial auto generation
    initial = await svc.get_today()
    assert initial["manual_refresh_used"] == 0

    # Manual refresh 1 (allow bypassing per-minute limit between calls by clearing minute key)
    r1 = await svc.refresh_today()
    assert r1["manual_refresh_used"] == 1
    assert r1["manual_refresh_remaining"] == 2
    assert r1["quick_prompts"][0]["title"] == "北京降温叠穿方案第2批"
    # Confirm previous batch titles were passed to avoid repetition
    assert "北京降温叠穿方案第1批" in provider.calls[-1]["user_prompt"]

    # Simulate upstream failure on an attempted refresh -> preserves batch 2 and keeps count at 1
    provider.fail = True
    redis.store.pop(next(k for k in list(redis.store) if "assistant_daily_refresh_min" in k), None)
    with pytest.raises(AppError) as exc_fail:
        await svc.refresh_today()
    assert exc_fail.value.http_status == 503
    kept = await svc.get_today()
    assert kept["quick_prompts"][0]["title"] == "北京降温叠穿方案第2批"
    assert kept["manual_refresh_used"] == 1

    # Resume succeeding for refresh 2 and 3
    provider.fail = False
    for key in [k for k in list(redis.store) if "assistant_daily_refresh_min" in k]:
        redis.store.pop(key, None)
    r2 = await svc.refresh_today()
    assert r2["manual_refresh_used"] == 2
    assert r2["manual_refresh_remaining"] == 1

    for key in [k for k in list(redis.store) if "assistant_daily_refresh_min" in k]:
        redis.store.pop(key, None)
    r3 = await svc.refresh_today()
    assert r3["manual_refresh_used"] == 3
    assert r3["manual_refresh_remaining"] == 0
    assert r3["can_refresh"] is False

    # 4th manual refresh is blocked by daily manual cap without charging chat_day
    used_before = redis.chat_day_used(uid)
    for key in [k for k in list(redis.store) if "assistant_daily_refresh_min" in k]:
        redis.store.pop(key, None)
    with pytest.raises(AppError) as exc_cap:
        await svc.refresh_today()
    assert exc_cap.value.http_status == 429
    assert "上限" in exc_cap.value.message
    assert redis.chat_day_used(uid) == used_before


@pytest.mark.asyncio
async def test_refresh_today_raises_429_when_chat_quota_exhausted(monkeypatch):
    uid = uuid4()
    import time

    bucket = int(time.time()) // 86400
    redis = _FakeRedis({f"rl:chat_day:{uid}:{bucket}": "200"})
    session = _FakeSession(
        profile=SimpleNamespace(timezone="Asia/Shanghai"),
        user_settings=SimpleNamespace(ai_enabled=True, daily_ai_enabled=True),
    )
    provider = _FakeProvider()
    svc = _wire_service(monkeypatch, user_id=uid, session=session, provider=provider, redis=redis)

    with pytest.raises(AppError) as exc:
        await svc.refresh_today()
    assert exc.value.http_status == 429
    assert "额度" in exc.value.message
    assert len(provider.calls) == 0


@pytest.mark.asyncio
async def test_prewarm_daily_suggestions_respects_timezone_hour_and_existing_rows(monkeypatch):
    uid_due = uuid4()
    uid_early = uuid4()
    uid_done = uuid4()

    # UTC 00:05 -> Asia/Shanghai is 08:05 (>= 5, due), America/New_York is 19:05 previous day (>= 5),
    # Europe/London is 00:05 (< 5, too early!)
    now_utc = datetime(2026, 12, 25, 0, 5, tzinfo=UTC)

    class _CronSession:
        def __init__(self) -> None:
            self.step = 0

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def execute(self, stmt):
            self.step += 1
            if self.step == 1:
                return SimpleNamespace(
                    all=lambda: [
                        (uid_due, "Asia/Shanghai"),
                        (uid_early, "Europe/London"),
                        (uid_done, "Asia/Shanghai"),
                    ]
                )
            if self.step == 2:
                return SimpleNamespace(all=lambda: [(uid_done, date(2026, 12, 25))])
            return SimpleNamespace(rowcount=2)

        async def commit(self):
            pass

    prewarmed_uids: list[UUID] = []

    async def _fake_prewarm_if_needed(self):
        prewarmed_uids.append(self.user_id)
        return "generated"

    monkeypatch.setattr(DailySuggestionService, "prewarm_if_needed", _fake_prewarm_if_needed)

    summary = await prewarm_daily_suggestions(
        lambda: _CronSession(),
        _make_settings(ASSISTANT_DAILY_PREWARM_HOUR=5),
        _FakeProvider(),
        None,  # type: ignore[arg-type]
        redis=_FakeRedis(),
        now_utc=now_utc,
    )

    assert prewarmed_uids == [uid_due]
    assert summary["candidates"] == 1
    assert summary["generated"] == 1
    assert summary["pruned"] == 2


@pytest.mark.asyncio
async def test_enqueue_user_daily_prewarm_skips_when_already_warmed_or_unconfigured():
    uid = uuid4()
    enqueued: list[tuple[str, tuple, dict]] = []

    class _FakeArq:
        async def enqueue_job(self, name: str, *args, **kwargs):
            enqueued.append((name, args, kwargs))

    redis = _FakeRedis()
    settings = _make_settings()
    ok = await enqueue_user_daily_prewarm(_FakeArq(), settings, uid, redis=redis, tz_name="Asia/Shanghai")
    assert ok is True
    assert len(enqueued) == 1
    assert enqueued[0][0] == "prewarm_user_daily_suggestions"
    assert enqueued[0][1] == (str(uid),)

    # Once warmed marker exists in Redis for today, skip enqueueing redundantly
    today_iso = resolve_local_now("Asia/Shanghai").date().isoformat()
    redis.store[f"assistant_daily_warmed:{uid}:{today_iso}"] = "1"
    ok_warmed = await enqueue_user_daily_prewarm(_FakeArq(), settings, uid, redis=redis, tz_name="Asia/Shanghai")
    assert ok_warmed is False
    assert len(enqueued) == 1

    # Disabled / missing key also skips
    ok_disabled = await enqueue_user_daily_prewarm(
        _FakeArq(),
        _make_settings(STYLING_API_KEY=""),
        uid,
        redis=_FakeRedis(),
    )
    assert ok_disabled is False


@pytest.mark.asyncio
async def test_wait_for_inflight_row_returns_as_soon_as_worker_finishes(monkeypatch):
    uid = uuid4()
    target = date(2026, 12, 25)
    redis = _FakeRedis({f"assistant_daily_lock:{uid}:{target.isoformat()}": "worker-token"})
    session = _FakeSession(
        profile=SimpleNamespace(timezone="Asia/Shanghai"),
        user_settings=SimpleNamespace(ai_enabled=True, daily_ai_enabled=True),
    )
    svc = DailySuggestionService(
        session=session,  # type: ignore[arg-type]
        settings=_make_settings(),
        provider=_FakeProvider(),
        weather=None,  # type: ignore[arg-type]
        user_id=uid,
        redis=redis,
    )

    checks = 0
    expected_row = AssistantDailySuggestion(
        user_id=uid,
        target_date=target,
        generation_mode="ai",
        quick_prompts=[],
    )

    async def _fast_sleep(_):
        pass

    async def _fake_get_row(d):
        nonlocal checks
        checks += 1
        if checks >= 3:
            redis.store.pop(f"assistant_daily_lock:{uid}:{target.isoformat()}", None)
            return expected_row
        return None

    monkeypatch.setattr("app.services.daily_suggestion_service.asyncio.sleep", _fast_sleep)
    monkeypatch.setattr(svc, "_get_row", _fake_get_row)

    found = await svc._wait_for_inflight_row(target)
    assert found is expected_row
    assert checks == 3


@pytest.mark.asyncio
async def test_background_opt_in_is_separate_from_manual_requests(monkeypatch):
    uid = uuid4()
    session = _FakeSession(
        profile=SimpleNamespace(timezone="Asia/Shanghai"),
        user_settings=SimpleNamespace(ai_enabled=True, daily_ai_enabled=False),
    )
    redis = _FakeRedis()
    provider = _FakeProvider([_sample_ai_payload(1)])
    svc = _wire_service(monkeypatch, user_id=uid, session=session, provider=provider, redis=redis)
    assert (await svc.get_today())["generation_mode"] == "fallback"
    assert await svc.prewarm_if_needed() == "skipped_ai"
    assert not provider.calls and redis.chat_day_used(uid) == 0
    assert (await svc.refresh_today())["generation_mode"] == "ai"
    assert len(provider.calls) == 1 and redis.chat_day_used(uid) == 1


def test_dormant_span_formats_365_days_as_one_year():
    svc = DailySuggestionService(
        session=None,  # type: ignore[arg-type]
        settings=_make_settings(),
        provider=_FakeProvider(),
        weather=None,  # type: ignore[arg-type]
        user_id=uuid4(),
        redis=None,
    )

    ctx_year = _sample_snapshot(target_date=date(2026, 12, 30))
    ctx_year["wardrobe"]["never_worn_count"] = 0
    ctx_year["wardrobe"]["recent_added_samples"] = []
    ctx_year["wardrobe"]["dormant_days"] = 365

    prompt_year = svc._format_user_prompt(ctx_year)
    assert "超过 1 年未穿：2 件" in prompt_year
    fallback_year = svc._build_fallback_items(ctx_year)
    assert any("超过 1 年没穿" in p["text"] for p in fallback_year)

    ctx_custom = _sample_snapshot(target_date=date(2026, 12, 30))
    ctx_custom["wardrobe"]["never_worn_count"] = 0
    ctx_custom["wardrobe"]["recent_added_samples"] = []
    ctx_custom["wardrobe"]["dormant_days"] = 60

    prompt_custom = svc._format_user_prompt(ctx_custom)
    assert "超过 60 天未穿：2 件" in prompt_custom
    fallback_custom = svc._build_fallback_items(ctx_custom)
    assert any("超过 60 天没穿" in p["text"] for p in fallback_custom)
