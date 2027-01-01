from __future__ import annotations

import io
from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import uuid4

import pytest
from PIL import Image

from app.config import Settings
from app.domain.categories import CATEGORY_BY_CODE, PENDING_CATEGORY_ID
from app.domain.enums import ItemStatus, JobStatus, JobType, SegmentationStatus
from app.domain.recognition import categories_hint_for_gender
from app.domain.styling import STYLING_IDS
from app.workers.handlers.segmentation import process_job, run_attributes


def _make_settings(**overrides) -> Settings:
    base = {
        "APP_SECRET_KEY": "test-secret",
        "DATABASE_URL": "postgresql+asyncpg://u:p@localhost:5432/db",
        "STYLING_API_KEY": "sk-deepseek-test",
        "STYLING_MODEL": "deepseek-flash",
        "STYLING_VISION_MODEL": "deepseek-flash",
        "ATTRIBUTE_RECOGNITION_ENABLED": True,
    }
    base.update(overrides)
    return Settings(**base)


def _sample_cutout_png() -> bytes:
    img = Image.new("RGBA", (80, 80), (0, 0, 0, 0))
    for x in range(20, 60):
        for y in range(20, 60):
            img.putpixel((x, y), (30, 30, 30, 255))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


class _FakeStorage:
    def __init__(self, blob: bytes):
        self.blob = blob

    async def get(self, key: str) -> bytes:
        return self.blob


class _FakeStylingProvider:
    def __init__(self, response: dict):
        self.response = response
        self.seen_categories: list[dict] = []
        self.seen_dicts: dict | None = None

    async def recognize_attributes(self, image_bytes: bytes, categories_hint: list[dict], dictionaries=None) -> dict:
        self.seen_categories = categories_hint
        self.seen_dicts = dictionaries
        return self.response


class _FakeResult:
    def __init__(self, value):
        self._value = value

    def scalar_one(self):
        return self._value

    def scalar_one_or_none(self):
        return self._value


class _FakeSession:
    def __init__(self, item, profile=None):
        self.item = item
        self.profile = profile
        self.added = []
        self._calls = 0

    async def refresh(self, item, **kwargs):
        assert kwargs["with_for_update"] is True

    async def execute(self, _stmt):
        self._calls += 1
        if self._calls == 1:
            return _FakeResult(self.item)
        return _FakeResult(uuid4())

    async def get(self, model, _pk):
        if model.__name__ == "UserSettings":
            return SimpleNamespace(ai_enabled=True)
        if model.__name__ == "UserProfile":
            return self.profile
        return None

    def add(self, obj):
        self.added.append(obj)

    async def flush(self):
        return None


def test_categories_hint_covers_all_slots_not_truncated():
    all_hints = categories_hint_for_gender("neutral")
    by_code = {h["code"]: h for h in all_hints}
    slots = {h["slot"] for h in all_hints}
    assert {"top", "bottom", "outer", "onepiece", "shoes", "bag", "accessory", "intimate"} <= slots
    assert by_code["base_layer"]["slot"] == "top"
    assert by_code["base_layer"]["name_zh"] == "打底衫"
    assert by_code["undershirt"]["slot"] == "intimate"
    assert by_code["undershirt"]["name_zh"] == "打底内衣"
    assert len(all_hints) > 100

    male_hints = categories_hint_for_gender("male")
    male_codes = {h["code"] for h in male_hints}
    assert "dress_long" not in male_codes
    assert {"bra", "swimsuit_one", "swimsuit_two"}.isdisjoint(male_codes)
    assert {"briefs", "thermal", "pajamas", "swim_trunks", "base_layer"} <= male_codes
    assert "coat_trench" in male_codes


def test_base_layer_is_stylable_while_undershirt_is_not():
    assert CATEGORY_BY_CODE["base_layer"].id == 155
    assert CATEGORY_BY_CODE["base_layer"].id in STYLING_IDS
    assert CATEGORY_BY_CODE["undershirt"].id == 813
    assert CATEGORY_BY_CODE["undershirt"].id not in STYLING_IDS


@pytest.mark.asyncio
async def test_run_attributes_high_confidence_and_whitelist():
    user_id = uuid4()
    item = SimpleNamespace(
        id=uuid4(),
        user_id=user_id,
        name="黑色单品",
        category_id=PENDING_CATEGORY_ID,
        primary_color="black",  # Already extracted by KMeans
        secondary_color=None,
        material=None,
        warmth_level=None,
        seasons=[],
        occasions=[],
        ai_filled_fields=[],
        tags=[],
        deleted_at=None, original_image_id=None, cutout_image_id=(asset_id := uuid4()),
        cutout_image=SimpleNamespace(id=asset_id, storage_key="u/cutout.png"),
        original_image=None,
    )
    job = SimpleNamespace(target_id=item.id, result=None, payload={"trigger": "post_segmentation"})
    provider = _FakeStylingProvider(
        {
            "category_code": "coat_trench:风衣",
            "primary_color": "red",  # Should NOT overwrite KMeans primary_color="black"
            "material": "cotton:棉",
            "warmth_level": 3,
            "seasons": ["spring", "秋", "invalid_season"],
            "occasions": ["commute", "休闲", "hallucinated_occ"],
            "style_tags": ["minimal", "commute", "bogus"],
            "confidence": 0.92,
        }
    )
    session = _FakeSession(item, profile=SimpleNamespace(gender_preference="female"))
    ctx = {"storage_provider": _FakeStorage(_sample_cutout_png()), "styling_provider": provider}

    await run_attributes(session, _make_settings(), job, ctx)

    assert item.category_id == CATEGORY_BY_CODE["coat_trench"].id
    assert item.primary_color == "black"  # KMeans preserved
    assert item.material == "cotton"
    assert item.warmth_level == 3
    assert item.seasons == ["spring", "autumn"]
    assert item.occasions == ["commute", "casual"]
    assert item.name == "黑色风衣"
    assert "category_id" in item.ai_filled_fields
    assert "material" in item.ai_filled_fields
    assert job.result["category_code"] == "coat_trench"
    assert len(provider.seen_categories) > 100


@pytest.mark.asyncio
async def test_run_attributes_low_confidence_only_fills_category():
    item = SimpleNamespace(
        id=uuid4(),
        user_id=uuid4(),
        name="处理中",
        category_id=PENDING_CATEGORY_ID,
        primary_color=None,
        secondary_color=None,
        material=None,
        warmth_level=None,
        seasons=[],
        occasions=[],
        ai_filled_fields=[],
        tags=[],
        deleted_at=None, original_image_id=None, cutout_image_id=(asset_id := uuid4()),
        cutout_image=SimpleNamespace(id=asset_id, storage_key="u/cutout.png"),
        original_image=None,
    )
    job = SimpleNamespace(target_id=item.id, result=None, payload={"trigger": "post_segmentation"})
    provider = _FakeStylingProvider(
        {
            "category_code": "tshirt_short",
            "primary_color": "white",
            "material": "cotton",
            "occasions": ["casual"],
            "confidence": 0.42,
        }
    )
    session = _FakeSession(item)
    ctx = {"storage_provider": _FakeStorage(_sample_cutout_png()), "styling_provider": provider}

    await run_attributes(session, _make_settings(), job, ctx)

    assert item.category_id == CATEGORY_BY_CODE["tshirt_short"].id
    assert item.primary_color == "white"  # Fallback allowed when KMeans was None
    assert item.material is None  # Low confidence skips material
    assert item.occasions == []


@pytest.mark.asyncio
async def test_attribute_job_failure_does_not_corrupt_active_item(monkeypatch):
    item_id = uuid4()
    job_id = uuid4()
    item = SimpleNamespace(
        id=item_id,
        status=ItemStatus.ACTIVE,
        segmentation_status=SegmentationStatus.SUCCEEDED,
        segmentation_error=None,
    )
    job = SimpleNamespace(
        id=job_id,
        job_type=JobType.ATTRIBUTE_RECOGNITION,
        status=JobStatus.QUEUED,
        target_type="item",
        target_id=item_id,
        payload={},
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

        async def get(self, model, pk, **kwargs):
            if model.__name__ == "UserSettings":
                return SimpleNamespace(ai_enabled=True)
            if model.__name__ == "Job":
                return job
            if model.__name__ == "Item":
                return item
            return None

        async def commit(self):
            return None

        async def rollback(self):
            return None

    async def boom(*args, **kwargs):
        raise RuntimeError("deepseek temporary 503")

    monkeypatch.setattr("app.workers.handlers.segmentation.run_attributes", boom)
    monkeypatch.setattr("app.workers.handlers.segmentation.get_settings", _make_settings)

    await process_job({"session_factory": _SessionCM}, str(job_id))

    assert job.status == JobStatus.FAILED
    assert item.status == ItemStatus.ACTIVE
    assert item.segmentation_status == SegmentationStatus.SUCCEEDED
