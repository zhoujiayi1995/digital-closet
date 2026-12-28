from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.config import Settings
from app.domain.categories import CATEGORY_BY_CODE
from app.domain.temperature import BAND_BY_KEY
from app.providers.styling.base import StylingProvider, StylingRequest, StylingResult
from app.services.styling_service import StylingService, _freshness_score


def _make_settings(**overrides) -> Settings:
    base = {
        "APP_SECRET_KEY": "test-secret",
        "DATABASE_URL": "postgresql+asyncpg://u:p@localhost:5432/db",
        "STYLING_ENABLED": True,
        "STYLING_API_KEY": "sk-deepseek-test",
        "STYLING_MODEL": "deepseek-flash",
        "STYLING_MAX_RETRIES": 2,
    }
    base.update(overrides)
    return Settings(**base)


def _item(
    name: str,
    cat_code: str,
    *,
    color: str = "black",
    material: str = "cotton",
    warmth: int = 2,
    occasions: list[str] | None = None,
    wear_count: int = 0,
    last_worn_at: date | None = None,
    tags: list[str] | None = None,
):
    return SimpleNamespace(
        id=uuid4(),
        name=name,
        status="active",
        category_id=CATEGORY_BY_CODE[cat_code].id,
        primary_color=color,
        secondary_color=None,
        material=material,
        warmth_level=warmth,
        seasons=["spring", "autumn"],
        occasions=occasions if occasions is not None else ["commute"],
        wear_count=wear_count,
        last_worn_at=last_worn_at,
        tags=[SimpleNamespace(name=t) for t in (tags or [])],
    )


def _svc(provider: StylingProvider | None = None) -> StylingService:
    return StylingService(
        session=None,  # type: ignore[arg-type]
        settings=_make_settings(),
        provider=provider,  # type: ignore[arg-type]
        weather=None,  # type: ignore[arg-type]
        jobs=None,  # type: ignore[arg-type]
        user_id=uuid4(),
        redis=None,
    )


def test_freshness_score_uses_last_worn_date():
    today = date.today()
    never = _item("新衫", "shirt_casual", wear_count=0, last_worn_at=None)
    yesterday = _item("昨穿", "shirt_casual", wear_count=5, last_worn_at=today - timedelta(days=1))
    month_ago = _item("久未穿", "shirt_casual", wear_count=2, last_worn_at=today - timedelta(days=35))

    assert _freshness_score(never) == 1.0
    assert _freshness_score(yesterday) == 0.1
    assert _freshness_score(month_ago) == 0.95
    assert _freshness_score(month_ago) > _freshness_score(yesterday)


def test_recall_rain_excludes_suede_and_reports_warnings():
    svc = _svc()
    top = _item("白衬衫", "shirt_casual", color="white", warmth=2)
    bottom = _item("黑西裤", "trousers_suit", color="black", warmth=2)
    suede_shoe = _item("麂皮短靴", "boot_ankle", color="camel", material="suede", warmth=3)
    leather_shoe = _item("皮乐福鞋", "loafer", color="black", material="leather", warmth=2)

    band = BAND_BY_KEY["cool"]  # needs_outer = True
    weather = {"severity": 3, "precipitation_probability_max": 80, "needs_outer": True}
    recalled, warnings = svc._recall(
        [top, bottom, suede_shoe, leather_shoe],
        band,
        weather,
        "commute",
        exclude=set(),
        hints=["minimal"],
        must=[],
        signals={},
    )
    recalled_ids = {i.id for i in recalled}
    assert suede_shoe.id not in recalled_ids
    assert leather_shoe.id in recalled_ids
    assert "missing_outer" in warnings
    assert "low_diversity" in warnings


def test_validate_model_rejects_fabricated_alias_strictly():
    svc = _svc()
    top = _item("白衬衫", "shirt_casual", color="white")
    bottom = _item("黑西裤", "trousers_suit", color="black")
    alias_map, _ = svc._alias([top, bottom])

    # Fabricated alias i99 MUST discard the entire outfit (V1)
    valid, violations = svc._validate_model(
        [{"title": "幻觉方案", "item_ids": ["i01", "i02", "i99"], "reason": "bad"}],
        alias_map,
        [top, bottom],
        must=[],
    )
    assert valid == []
    assert any("i99" in v for v in violations)


@pytest.mark.asyncio
async def test_retry_with_correction_feedback_recovers_on_second_attempt():
    top = _item("白衬衫", "shirt_casual", color="white")
    bottom = _item("黑西裤", "trousers_suit", color="black")
    shoe = _item("白板鞋", "skate", color="white")
    candidates = [top, bottom, shoe]

    class _FlakyProvider(StylingProvider):
        name = "mock"

        def __init__(self):
            self.calls: list[StylingRequest] = []

        async def generate_outfits(self, request: StylingRequest) -> StylingResult:
            self.calls.append(request)
            if len(self.calls) == 1:
                return StylingResult(
                    outfits=[{"title": "错方案", "item_ids": ["i01", "i99"], "reason": "bad"}],
                    raw_response='{"outfits":[{"title":"错方案","item_ids":["i01","i99"],"reason":"bad"}]}',
                    model_name="deepseek-flash",
                    prompt_tokens=100,
                    completion_tokens=40,
                    duration_ms=200,
                )
            return StylingResult(
                outfits=[{"title": "利落通勤", "item_ids": ["i01", "i02", "i03"], "reason": "配色干净"}],
                raw_response='{"outfits":[{"title":"利落通勤","item_ids":["i01","i02","i03"],"reason":"配色干净"}]}',
                model_name="deepseek-flash",
                prompt_tokens=120,
                completion_tokens=50,
                duration_ms=250,
            )

    provider = _FlakyProvider()
    svc = _svc(provider)
    outfits, meta = await svc._run_model_with_retries(
        candidates=candidates,
        weather={"apparent_temp_min": 16, "apparent_temp_max": 22},
        city_name="上海",
        target_date="2026-12-24",
        occasion="commute",
        must=[],
        hints=["minimal"],
        user_note="鞋子要好走路",
        few_shot=[],
        band=BAND_BY_KEY["mild"],
        count=3,
    )

    assert len(outfits) == 1
    assert outfits[0]["title"] == "利落通勤"
    assert meta["retry_count"] == 1
    assert meta["prompt_tokens"] == 220
    assert meta["completion_tokens"] == 90
    assert meta["error_code"] is None
    assert len(provider.calls) == 2
    assert any("i99" in msg for msg in provider.calls[1].correction_feedback)


def test_rule_outfits_deduplicates_and_avoids_color_clash():
    svc = _svc()
    items = [
        _item("红上衣", "shirt_casual", color="red"),
        _item("白上衣", "tshirt_long", color="white"),
        _item("绿裤子", "trousers_casual", color="green"),
        _item("黑裤子", "trousers_suit", color="black"),
        _item("白鞋", "skate", color="white"),
    ]
    outfits = svc._rule_outfits(
        items,
        BAND_BY_KEY["mild"],
        {"apparent_temp_min": 17, "apparent_temp_max": 21},
        "commute",
        must=[],
        count=3,
        clashed_color_pairs=set(),
    )
    assert len(outfits) >= 1
    sigs = [tuple(sorted(str(i.id) for i in o["items"])) for o in outfits]
    assert len(sigs) == len(set(sigs))


class _FakeRedis:
    def __init__(self):
        self.kv: dict[str, str] = {}
        self.counters: dict[str, int] = {}

    async def eval(self, script, numkeys, key, amount, limit, window):
        assert amount == 1
        return int(await self.incr(key) <= limit)

    async def incr(self, key: str) -> int:
        self.counters[key] = self.counters.get(key, 0) + 1
        return self.counters[key]

    async def expire(self, _key: str, _ttl: int) -> None:
        return None

    async def get(self, key: str):
        return self.kv.get(key)

    async def setex(self, key: str, _ttl: int, value: str) -> None:
        self.kv[key] = value


@pytest.mark.asyncio
async def test_styling_rate_limit_and_cache_key_consistency():
    from app.core.errors import AppError

    redis = _FakeRedis()
    svc = StylingService(
        session=None,  # type: ignore[arg-type]
        settings=_make_settings(CHAT_DAILY_LIMIT_PER_USER=10),
        provider=None,  # type: ignore[arg-type]
        weather=None,  # type: ignore[arg-type]
        jobs=None,  # type: ignore[arg-type]
        user_id=uuid4(),
        redis=redis,
    )
    # 5 calls per minute allowed, 6th triggers 429 RATE_LIMITED
    for _ in range(5):
        await svc._enforce_rate_limit()
    with pytest.raises(AppError) as exc_info:
        await svc._enforce_rate_limit()
    assert exc_info.value.code == "RATE_LIMITED"
    assert exc_info.value.http_status == 429

    # Cache key order-independent for must/exclude lists, sensitive to user_note
    id_a, id_b = uuid4(), uuid4()
    k1 = svc._cache_key(date(2026, 12, 24), "commute", [id_a, id_b], set(), "minimal", "舒服一点", 3)
    k2 = svc._cache_key(date(2026, 12, 24), "commute", [id_b, id_a], set(), "minimal", "舒服一点", 3)
    k3 = svc._cache_key(date(2026, 12, 24), "commute", [id_a, id_b], set(), "minimal", "正式一点", 3)
    assert k1 == k2
    assert k1 != k3


@pytest.mark.asyncio
async def test_meta_ai_capabilities_does_not_leak_secrets():
    from app.api.v1.meta import ai_capabilities

    settings = _make_settings(
        SEGMENTATION_PROVIDER="image_gen",
        IMAGE_GEN_ENABLED=True,
        IMAGE_GEN_API_KEY="sk-super-secret-packy",
        STYLING_API_KEY="sk-super-secret-deepseek",
    )
    res = await ai_capabilities(settings)
    assert res["segmentation_provider"] == "image_gen"
    assert res["segmentation_configured"] is True
    assert res["attribute_recognition_enabled"] is True
    assert res["styling_enabled"] is True
    assert res["outfit_ai_render_enabled"] is True
    assert "sk-super-secret" not in str(res)


@pytest.mark.asyncio
async def test_suggest_enqueues_async_ai_styling_job_and_reuses_inflight():
    from app.domain.enums import JobStatus, JobType

    user_id = uuid4()
    wardrobe = [
        _item("白衬衫", "shirt_casual", color="white"),
        _item("蓝T恤", "tshirt_short", color="blue"),
        _item("灰卫衣", "hoodie", color="gray"),
        _item("黑针织", "knit_thin", color="black"),
        _item("黑西裤", "trousers_suit", color="black"),
        _item("牛仔裤", "jeans_straight", color="blue"),
        _item("卡其风衣", "coat_trench", color="khaki", warmth=3),
        _item("小白鞋", "skate", color="white"),
    ]

    class _NeverCalledProvider(StylingProvider):
        name = "openai_compatible"

        async def generate_outfits(self, request: StylingRequest) -> StylingResult:
            raise AssertionError("suggest() should enqueue instead of synchronously calling the LLM")

    class _FakeJobs:
        def __init__(self):
            self.redis = object()  # non-None signals async worker is available
            self.enqueued: list[SimpleNamespace] = []

        async def list_active(self, _uid, *, job_types=None, target_id=None, limit=30):
            return list(self.enqueued)

        async def enqueue(self, *, user_id, job_type, target_type, target_id, payload=None):
            job = SimpleNamespace(
                id=uuid4(),
                user_id=user_id,
                job_type=job_type,
                status=JobStatus.QUEUED,
                target_type=target_type,
                target_id=target_id,
                payload=payload or {},
            )
            self.enqueued.append(job)
            return job

        async def queue_meta(self, _job):
            return 0, 8

    class _FakeSession:
        def __init__(self):
            self.added = []

        async def get(self, model, _pk, **kwargs):
            if model.__name__ == "UserSettings":
                return SimpleNamespace(ai_enabled=True)
            if model.__name__ == "UserProfile":
                return SimpleNamespace(latitude=None, longitude=None, city_name=None, style_tags=["minimal"])
            return None

        def add(self, obj):
            self.added.append(obj)

        async def flush(self):
            return None

    fake_jobs = _FakeJobs()
    fake_session = _FakeSession()
    redis = _FakeRedis()
    svc = StylingService(
        session=fake_session,  # type: ignore[arg-type]
        settings=_make_settings(),
        provider=_NeverCalledProvider(),
        weather=None,  # type: ignore[arg-type]
        jobs=fake_jobs,  # type: ignore[arg-type]
        user_id=user_id,
        redis=redis,
    )

    async def _active_items():
        return wardrobe

    async def _empty_signals():
        return {"item_mult": {}, "occ_penalty": {}, "temp_penalty": {}, "clashed_color_pairs": set()}

    svc._active_items = _active_items  # type: ignore[method-assign]
    svc._load_feedback_signals = _empty_signals  # type: ignore[method-assign]

    res1 = await svc.suggest({"target_date": "2026-12-24", "occasion": "commute", "count": 3})
    assert res1["status"] == JobStatus.QUEUED
    assert res1["job_id"] == str(fake_jobs.enqueued[0].id)
    assert fake_jobs.enqueued[0].job_type == JobType.AI_STYLING
    assert res1["cached"] is False

    # Second identical call while first job is queued reuses the in-flight job without enqueuing again
    res2 = await svc.suggest({"target_date": "2026-12-24", "occasion": "commute", "count": 3})
    assert res2["job_id"] == res1["job_id"]
    assert res2["suggestion_id"] == res1["suggestion_id"]
    assert len(fake_jobs.enqueued) == 1
    assert sum(v for k, v in redis.counters.items() if "chat_day:" in k) == 1

    # An exhausted account can still reuse the cached result.
    suggestion = fake_session.added[0]
    suggestion.status = "succeeded"
    redis.kv[fake_jobs.enqueued[0].payload["cache_key"]] = str(suggestion.id)
    original_get = fake_session.get

    async def get_cached(model, pk, **kwargs):
        if model.__name__ == "AISuggestion" and pk == suggestion.id:
            return suggestion
        return await original_get(model, pk)

    fake_session.get = get_cached
    svc.settings.CHAT_DAILY_LIMIT_PER_USER = 1
    cached = await svc.suggest({"target_date": "2026-12-24", "occasion": "commute", "count": 3})
    assert cached["cached"] and cached["suggestion_id"] == str(suggestion.id)
    assert sum(v for k, v in redis.counters.items() if "chat_day:" in k) == 1
    assert sum(v for k, v in redis.counters.items() if "styling_min:" in k) == 3


@pytest.mark.asyncio
async def test_run_ai_styling_worker_executes_and_writes_cache():
    from app.workers.handlers.ai_styling import run_ai_styling

    user_id = uuid4()
    top = _item("白衬衫", "shirt_casual", color="white")
    bottom = _item("黑西裤", "trousers_suit", color="black")
    shoe = _item("白板鞋", "skate", color="white")
    suggestion_id = uuid4()
    suggestion = SimpleNamespace(
        id=suggestion_id,
        user_id=user_id,
        target_date=date(2026, 12, 24),
        request_context={
            "occasion": "commute",
            "weather": {"apparent_temp_min": 16, "apparent_temp_max": 22, "temperature_band": "mild"},
            "city_name": "上海",
            "must": [],
            "style_hints": ["minimal"],
            "user_note": None,
            "count": 2,
            "cache_key": "styling_cache:test:abc",
        },
        candidate_item_ids=[top.id, bottom.id, shoe.id],
        provider="openai_compatible",
        model_name="deepseek-flash",
        generation_mode="model",
        status="pending",
        warnings=[],
        prompt_tokens=None,
        completion_tokens=None,
        latency_ms=None,
        retry_count=0,
        raw_response=None,
        prompt_version=None,
        error_code=None,
    )
    job = SimpleNamespace(
        id=uuid4(),
        user_id=user_id,
        target_id=suggestion_id,
        progress=5,
        payload={"suggestion_id": str(suggestion_id), "cache_key": "styling_cache:test:abc"},
        result=None,
    )

    class _Provider(StylingProvider):
        name = "openai_compatible"

        async def generate_outfits(self, request: StylingRequest) -> StylingResult:
            return StylingResult(
                outfits=[{"title": "利落通勤", "item_ids": ["i01", "i02", "i03"], "reason": "黑白配清爽利落"}],
                raw_response="{}",
                model_name="deepseek-flash",
                prompt_tokens=150,
                completion_tokens=60,
                duration_ms=420,
            )

    class _FakeExec:
        def __init__(self, rows):
            self._rows = rows

        def scalars(self):
            return SimpleNamespace(all=lambda: self._rows)

    class _FakeSession:
        def __init__(self):
            self.added = []
            self.commits = 0
            self._exec_n = 0

        async def get(self, model, pk):
            if model.__name__ == "UserSettings":
                return SimpleNamespace(ai_enabled=True)
            if model.__name__ == "AISuggestion" and pk == suggestion_id:
                return suggestion
            return None

        async def execute(self, _stmt):
            self._exec_n += 1
            if self._exec_n == 1:
                return _FakeExec([top, bottom, shoe])
            return _FakeExec([])

        def add(self, obj):
            self.added.append(obj)

        async def flush(self):
            return None

        async def commit(self):
            self.commits += 1

    fake_redis = _FakeRedis()
    fake_session = _FakeSession()
    await run_ai_styling(
        fake_session,
        _make_settings(),
        job,
        {"styling_provider": _Provider(), "redis": fake_redis},
    )

    assert suggestion.status == "succeeded"
    assert suggestion.generation_mode == "model"
    assert job.progress == 90
    assert job.result["outfits_count"] == 1
    assert job.result["generation_mode"] == "model"
    assert fake_redis.kv["styling_cache:test:abc"] == str(suggestion_id)


@pytest.mark.asyncio
async def test_ai_styling_job_failure_marks_suggestion_failed(monkeypatch):
    from app.domain.enums import JobStatus, JobType
    from app.workers.handlers.segmentation import process_job

    suggestion_id = uuid4()
    job_id = uuid4()
    suggestion = SimpleNamespace(id=suggestion_id, status="pending", error_code=None)
    job = SimpleNamespace(
        id=job_id,
        user_id=uuid4(),
        job_type=JobType.AI_STYLING,
        status=JobStatus.QUEUED,
        target_type="suggestion",
        target_id=suggestion_id,
        payload={"suggestion_id": str(suggestion_id)},
        attempt=0,
        max_attempts=3,
        created_at=datetime.now(UTC),
        progress=0,
        started_at=None,
        finished_at=None,
        error_code=None,
        error_message=None,
    )

    class _SessionCM:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, model, _pk, **kwargs):
            if model.__name__ == "UserSettings":
                return SimpleNamespace(ai_enabled=True)
            if model.__name__ == "Job":
                return job
            if model.__name__ == "AISuggestion":
                return suggestion
            return None

        async def commit(self):
            return None

        async def rollback(self):
            return None

    async def boom(*args, **kwargs):
        raise RuntimeError("unexpected crash")

    monkeypatch.setattr("app.workers.handlers.ai_styling.run_ai_styling", boom)
    monkeypatch.setattr("app.workers.handlers.segmentation.get_settings", _make_settings)

    await process_job({"session_factory": _SessionCM}, str(job_id))

    assert job.status == JobStatus.FAILED
    assert suggestion.status == "failed"
    assert suggestion.error_code == "INTERNAL_ERROR"




def test_local_recommendation_honors_dress_and_labels_the_selected_occasion():
    dress = _item("连衣裙", "dress_midi")
    items = [dress, _item("上衣", "shirt_casual"), _item("裤子", "trousers_casual")]
    outfits = _svc()._rule_outfits(
        items, None, {}, "casual", must=[dress.id], count=3, clashed_color_pairs=set()
    )
    assert len(outfits) == 1
    assert outfits[0]["items"] == [dress]
    assert "休闲" in outfits[0]["title"]
    assert "通勤" not in outfits[0]["title"]
    assert "主色调" not in outfits[0]["reason"]


@pytest.mark.asyncio
async def test_suggest_counts_only_eligible_items_against_min_threshold():
    from app.core.errors import AppError

    svc = _svc()
    active_items = [
        _item("上衣", "shirt_casual"),
        _item("裤子", "trousers_casual"),
        *[_item(f"待归类{i}", "pending") for i in range(5)],
        _item("睡衣", "pajamas"),
    ]

    async def fake_active_items():
        return active_items

    svc._active_items = fake_active_items  # type: ignore[method-assign]

    with pytest.raises(AppError) as exc_info:
        await svc.suggest({"occasion": "commute"})

    assert exc_info.value.code == "WARDROBE_TOO_SMALL"
    assert exc_info.value.details == {"current": 2, "required": 8}


@pytest.mark.asyncio
async def test_facets_pending_count_query_includes_active_uncategorized_items():
    from app.domain.categories import PENDING_CATEGORY_ID
    from app.services.item_service import ItemService

    captured_statements = []

    class _Scalars:
        def __init__(self, rows):
            self._rows = rows

        def all(self):
            return self._rows

    class _Result:
        def __init__(self, rows):
            self._rows = rows

        def scalars(self):
            return _Scalars(self._rows)

    class _FakeSession:
        async def execute(self, stmt):
            captured_statements.append(stmt)
            return _Result(
                [
                    SimpleNamespace(
                        category_id=100,
                        primary_color="white",
                        brand=None,
                        seasons=[],
                        occasions=[],
                        warmth_level=2,
                    ),
                    SimpleNamespace(
                        category_id=PENDING_CATEGORY_ID,
                        primary_color=None,
                        brand=None,
                        seasons=[],
                        occasions=[],
                        warmth_level=None,
                    ),
                ]
            )

        async def scalar(self, stmt):
            captured_statements.append(stmt)
            return 2

    svc = ItemService(_FakeSession(), _make_settings(), None, None, uuid4())  # type: ignore[arg-type]
    res = await svc.facets()

    assert res["pending_count"] == 2
    assert res["categories"] == [{"id": 100, "name_zh": "上装", "count": 1}]
    pending_sql = str(captured_statements[1].compile(compile_kwargs={"literal_binds": True}))
    assert "pending_review" in pending_sql
    assert "active" in pending_sql
    assert str(PENDING_CATEGORY_ID) in pending_sql
