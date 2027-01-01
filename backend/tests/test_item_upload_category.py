from __future__ import annotations

import hashlib
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import pytest

from app.config import Settings
from app.core.errors import ValidationFailed
from app.domain.categories import PENDING_CATEGORY_ID
from app.models.item import Item
from app.services.item_service import ItemService


def _settings(**overrides) -> Settings:
    base = {
        "APP_SECRET_KEY": "test-secret",
        "DATABASE_URL": "postgresql+asyncpg://u:p@localhost:5432/db",
        "UPLOAD_MAX_BATCH": 10,
        "UPLOAD_MAX_FILE_SIZE": 20 * 1024 * 1024,
        "ATTRIBUTE_RECOGNITION_ENABLED": False,
        "STYLING_API_KEY": "",
        "STYLING_VISION_API_KEY": "",
    }
    base.update(overrides)
    return Settings(**base)


class _FakeImages:
    def __init__(self) -> None:
        self.prepare_calls = 0
        self.store_calls = 0

    def prepare_upload(self, data: bytes):
        self.prepare_calls += 1
        return data, "image/jpeg", 100, 100

    async def store_original(self, user_id, asset_id, prepared, mime, w, h):
        self.store_calls += 1
        return f"{user_id}/{asset_id}.jpg"

    async def generate_variants(self, user_id, asset_id, prepared, variants):
        return variants

    def checksum(self, data: bytes) -> str:
        return hashlib.sha256(data).hexdigest()

    def visual_hash(self, data: bytes) -> tuple[str, int, int]:
        digest = hashlib.sha256(data).hexdigest()
        return f"v1:{digest[:16]}:{digest[16:32]}:{digest[32:59]}", 100, 100

    def signed_urls(self, asset, user_id):
        return {"medium": f"https://example.com/{asset.id}.jpg"}

    async def delete_asset_files(self, asset):
        return None


class _FakeJobs:
    def __init__(self) -> None:
        self.staged = []
        self.committed = []

    async def stage(self, **kwargs):
        job = SimpleNamespace(id=uuid4(), **kwargs)
        self.staged.append(job)
        return job

    async def queue_meta(self, job):
        return 0, 5

    async def commit_and_publish(self, pending):
        self.committed.extend(pending)


class _FakeSession:
    def __init__(self) -> None:
        self.added = []
        self.rolled_back = False

    def add(self, obj) -> None:
        self.added.append(obj)

    async def flush(self) -> None:
        return None

    async def rollback(self) -> None:
        self.rolled_back = True


def _make_service(settings: Settings, session=None, images=None, jobs=None):
    return ItemService(
        session or _FakeSession(),
        settings,
        images or _FakeImages(),
        jobs or _FakeJobs(),
        uuid4(),
    )


@pytest.mark.asyncio
async def test_local_upload_requires_category_ids():
    images = _FakeImages()
    svc = _make_service(_settings(), images=images)
    with patch("app.services.item_service.ai_enabled", AsyncMock(return_value=False)):
        with pytest.raises(ValidationFailed) as exc_info:
            await svc.upload([(b"img", "a.jpg")], allow_cloud=False)
    assert exc_info.value.http_status == 422
    assert images.prepare_calls == 0
    assert images.store_calls == 0


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "ai_on,attr_on,api_key",
    [
        (False, True, "sk-vision"),
        (True, False, "sk-vision"),
        (True, True, ""),
    ],
)
async def test_upload_without_effective_auto_classify_requires_category_ids(ai_on, attr_on, api_key):
    images = _FakeImages()
    cfg = _settings(ATTRIBUTE_RECOGNITION_ENABLED=attr_on, STYLING_VISION_API_KEY=api_key)
    svc = _make_service(cfg, images=images)
    with patch("app.services.item_service.ai_enabled", AsyncMock(return_value=ai_on)):
        with pytest.raises(ValidationFailed) as exc_info:
            await svc.upload([(b"img", "a.jpg")], allow_cloud=True)
    assert exc_info.value.http_status == 422
    assert images.prepare_calls == 0
    assert images.store_calls == 0


@pytest.mark.asyncio
async def test_local_upload_with_valid_l1_category_ids_sets_defaults():
    session = _FakeSession()
    images = _FakeImages()
    jobs = _FakeJobs()
    svc = _make_service(_settings(), session=session, images=images, jobs=jobs)
    with patch("app.services.item_service.ai_enabled", AsyncMock(return_value=False)):
        created = await svc.upload(
            [(b"img1", "top.jpg"), (b"img2", "shoes.jpg")],
            allow_cloud=False,
            category_ids=[100, 500],
        )

    assert [row["category_id"] for row in created] == [100, 500]
    items = [obj for obj in session.added if isinstance(obj, Item)]
    assert len(items) == 2

    top_item, shoe_item = items
    assert top_item.category_id == 100
    assert top_item.warmth_level == 2
    assert top_item.seasons == ["spring", "autumn"]
    assert top_item.ai_filled_fields == ["seasons"]

    assert shoe_item.category_id == 500
    assert shoe_item.warmth_level == 2
    assert shoe_item.seasons == ["spring", "summer", "autumn", "winter"]
    assert shoe_item.ai_filled_fields == ["seasons"]
    assert top_item.name == "处理中"
    assert shoe_item.name == "处理中"
    assert len(jobs.committed) == 2


@pytest.mark.asyncio
async def test_upload_keeps_custom_names_and_ignores_blank_names():
    session = _FakeSession()
    svc = _make_service(_settings(), session=session)
    with patch("app.services.item_service.ai_enabled", AsyncMock(return_value=False)):
        await svc.upload(
            [(b"img1", "IMG_0279.jpeg"), (b"img2", "IMG_0278.jpeg")],
            allow_cloud=False,
            category_ids=[300, 300],
            names=["通勤大衣", "  "],
        )

    items = [obj for obj in session.added if isinstance(obj, Item)]
    assert [item.name for item in items] == ["通勤大衣", "处理中"]


@pytest.mark.asyncio
async def test_upload_rejects_name_count_mismatch():
    images = _FakeImages()
    svc = _make_service(_settings(), images=images)
    with patch("app.services.item_service.ai_enabled", AsyncMock(return_value=False)):
        with pytest.raises(ValidationFailed) as exc_info:
            await svc.upload(
                [(b"img1", "a.jpg"), (b"img2", "b.jpg")],
                allow_cloud=False,
                category_ids=[100, 200],
                names=["只有一个名字"],
            )
    assert exc_info.value.http_status == 422
    assert images.prepare_calls == 0


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "bad_category_ids",
    [
        [997],       # pending placeholder
        [110],       # L2 group
        [9999],      # nonexistent
        [100],       # length mismatch for 2 photos
        [100, 200, 300],
    ],
)
async def test_upload_rejects_invalid_category_ids(bad_category_ids):
    images = _FakeImages()
    svc = _make_service(_settings(), images=images)
    with patch("app.services.item_service.ai_enabled", AsyncMock(return_value=False)):
        with pytest.raises(ValidationFailed) as exc_info:
            await svc.upload(
                [(b"img1", "a.jpg"), (b"img2", "b.jpg")],
                allow_cloud=False,
                category_ids=bad_category_ids,
            )
    assert exc_info.value.http_status == 422
    assert images.prepare_calls == 0
    assert images.store_calls == 0


@pytest.mark.asyncio
async def test_cloud_upload_with_attribute_recognition_allows_missing_category_ids():
    session = _FakeSession()
    cfg = _settings(ATTRIBUTE_RECOGNITION_ENABLED=True, STYLING_VISION_API_KEY="sk-vision")
    svc = _make_service(cfg, session=session)
    with patch("app.services.item_service.ai_enabled", AsyncMock(return_value=True)):
        created = await svc.upload([(b"img", "a.jpg")], allow_cloud=True)

    assert created[0]["category_id"] == PENDING_CATEGORY_ID
    items = [obj for obj in session.added if isinstance(obj, Item)]
    assert len(items) == 1
    assert items[0].category_id == PENDING_CATEGORY_ID
    assert items[0].seasons == []
    assert items[0].warmth_level is None
    assert items[0].ai_filled_fields == []


@pytest.mark.asyncio
async def test_patch_rejects_none_category_id():
    item = SimpleNamespace(
        id=uuid4(),
        category_id=100,
        primary_color="black",
        name="黑色上装",
        warmth_level=2,
        ai_filled_fields=[],
        seasons=["spring", "autumn"],
    )
    svc = _make_service(_settings())
    svc.repo.get_with_relations = AsyncMock(return_value=item)
    with pytest.raises(ValidationFailed) as exc_info:
        await svc.patch(item.id, {"category_id": None})
    assert exc_info.value.http_status == 422
    assert item.category_id == 100
