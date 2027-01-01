from __future__ import annotations

import hashlib
import io
from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import pytest
from PIL import Image, ImageDraw

from app.config import Settings
from app.core.errors import Conflict
from app.domain.enums import ItemStatus
from app.domain.image_fingerprint import (
    compute_visual_hash,
    match_visual_hash,
    parse_visual_hash,
)
from app.models.item import ImageAsset, Item
from app.services.image_service import ImageService
from app.services.item_service import ItemService


def _settings(**overrides) -> Settings:
    base = {
        "APP_SECRET_KEY": "test-secret",
        "DATABASE_URL": "postgresql+asyncpg://u:p@localhost:5432/db",
        "UPLOAD_MAX_BATCH": 9,
        "UPLOAD_MAX_FILE_SIZE": 20 * 1024 * 1024,
        "ATTRIBUTE_RECOGNITION_ENABLED": False,
        "STYLING_API_KEY": "",
        "STYLING_VISION_API_KEY": "",
    }
    base.update(overrides)
    return Settings(**base)


def _garment_photo(
    bg=(245, 244, 240),
    body=(35, 58, 96),
    accent=(214, 180, 120),
    size=(600, 800),
    fmt="JPEG",
    quality=92,
    stripe=False,
) -> bytes:
    img = Image.new("RGB", size, bg)
    draw = ImageDraw.Draw(img)
    w, h = size
    # Draw a shirt-like silhouette with clear visual structure
    draw.rectangle((w * 0.28, h * 0.16, w * 0.72, h * 0.84), fill=body)
    draw.polygon([(w * 0.28, h * 0.16), (w * 0.10, h * 0.36), (w * 0.22, h * 0.44), (w * 0.28, h * 0.30)], fill=body)
    draw.polygon([(w * 0.72, h * 0.16), (w * 0.90, h * 0.36), (w * 0.78, h * 0.44), (w * 0.72, h * 0.30)], fill=body)
    draw.rectangle((w * 0.38, h * 0.16, w * 0.62, h * 0.22), fill=bg)
    draw.rectangle((w * 0.56, h * 0.34, w * 0.66, h * 0.44), fill=accent)
    if stripe:
        for y in range(int(h * 0.28), int(h * 0.80), max(1, int(h * 0.08))):
            draw.rectangle((w * 0.28, y, w * 0.72, y + int(h * 0.03)), fill=accent)
    buf = io.BytesIO()
    if fmt == "JPEG":
        img.save(buf, format="JPEG", quality=quality)
    else:
        img.save(buf, format=fmt)
    return buf.getvalue()


def _reencode(data: bytes, *, max_dim: int | None = None, fmt: str = "JPEG", quality: int = 70) -> bytes:
    img = Image.open(io.BytesIO(data)).convert("RGB")
    if max_dim is not None:
        img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    if fmt == "JPEG":
        img.save(buf, format="JPEG", quality=quality)
    else:
        img.save(buf, format=fmt)
    return buf.getvalue()


def _solid_image(color: tuple[int, int, int], size=(300, 400)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, format="JPEG", quality=90)
    return buf.getvalue()


def test_visual_hash_format_and_identical_match():
    photo = _garment_photo()
    vh, w, h = compute_visual_hash(photo)
    assert parse_visual_hash(vh) is not None
    assert (w, h) == (600, 800)
    assert match_visual_hash(vh, vh, dims_a=(w, h), dims_b=(w, h)) == 0


def test_visual_hash_matches_reencoded_resized_and_converted_copy():
    original = _garment_photo(size=(1200, 1600), fmt="JPEG", quality=95)
    low_q = _reencode(original, fmt="JPEG", quality=60)
    resized = _reencode(original, max_dim=256, fmt="JPEG", quality=80)
    as_png = _reencode(original, max_dim=640, fmt="PNG")

    h_orig, wo, ho = compute_visual_hash(original)
    for variant in (low_q, resized, as_png):
        h_var, wv, hv = compute_visual_hash(variant)
        score = match_visual_hash(h_orig, h_var, dims_a=(wo, ho), dims_b=(wv, hv))
        assert score is not None and score <= 8


def test_visual_hash_rejects_different_solid_colors():
    white_h, ww, wh = compute_visual_hash(_solid_image((255, 255, 255)))
    black_h, bw, bh = compute_visual_hash(_solid_image((10, 10, 10)))
    assert match_visual_hash(white_h, black_h, dims_a=(ww, wh), dims_b=(bw, bh)) is None


def test_visual_hash_rejects_distinct_garments_and_different_crops():
    navy_h, nw, nh = compute_visual_hash(_garment_photo(body=(35, 58, 96)))
    red_h, rw, rh = compute_visual_hash(_garment_photo(body=(190, 42, 46)))
    striped_h, sw, sh = compute_visual_hash(_garment_photo(body=(35, 58, 96), stripe=True))

    assert match_visual_hash(navy_h, red_h, dims_a=(nw, nh), dims_b=(rw, rh)) is None
    assert match_visual_hash(navy_h, striped_h, dims_a=(nw, nh), dims_b=(sw, sh)) is None

    # Aspect-ratio shift (> 15%) should also fail even if image structure is similar
    assert match_visual_hash(navy_h, navy_h, dims_a=(600, 800), dims_b=(800, 600)) is None


class _FakeResult:
    def __init__(self, rows):
        self._rows = rows

    def scalars(self):
        return self

    def all(self):
        return list(self._rows)


class _FakeStorage:
    def __init__(self, blobs: dict[str, bytes] | None = None):
        self.blobs = dict(blobs or {})
        self.put_calls = 0

    async def put(self, key: str, data: bytes, content_type: str) -> str:
        self.put_calls += 1
        self.blobs[key] = data
        return key

    async def get(self, key: str) -> bytes:
        if key not in self.blobs:
            raise FileNotFoundError(key)
        return self.blobs[key]

    async def delete(self, key: str) -> None:
        self.blobs.pop(key, None)

    async def exists(self, key: str) -> bool:
        return key in self.blobs


class _FakeSession:
    def __init__(self, existing_items: list[Item] | None = None):
        self.existing_items = list(existing_items or [])
        self.added = []
        self.commits = 0
        self.rolled_back = False

    async def execute(self, stmt):
        # Mimic the ItemRepo query filter: exclude soft-deleted and disposed items.
        rows = [
            it
            for it in self.existing_items
            if it.deleted_at is None and it.status != ItemStatus.DISPOSED and it.original_image is not None
        ]
        return _FakeResult(rows)

    def add(self, obj) -> None:
        self.added.append(obj)

    async def flush(self) -> None:
        return None

    async def commit(self) -> None:
        self.commits += 1

    async def rollback(self) -> None:
        self.rolled_back = True


class _FakeJobs:
    def __init__(self):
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


def _make_existing_item(
    uid,
    data: bytes,
    *,
    name="藏青衬衫",
    status=ItemStatus.ACTIVE,
    deleted_at=None,
    with_visual_hash=True,
    category_id=100,
    storage_key="existing/thumb.jpg",
) -> Item:
    vh, w, h = compute_visual_hash(data)
    asset = ImageAsset(
        id=uuid4(),
        user_id=uid,
        kind="original",
        storage_key=storage_key,
        mime_type="image/jpeg",
        width=w,
        height=h,
        file_size=len(data),
        variants={"200": {"key": storage_key, "w": 200, "h": 200, "size": len(data)}},
        checksum=hashlib.sha256(data).hexdigest(),
        visual_hash=vh if with_visual_hash else None,
    )
    return Item(
        id=uuid4(),
        user_id=uid,
        name=name,
        category_id=category_id,
        status=status,
        original_image_id=asset.id,
        original_image=asset,
        cutout_image=None,
        created_at=datetime.now(UTC),
        deleted_at=deleted_at,
    )


@pytest.mark.asyncio
async def test_check_duplicates_detects_active_stored_and_ignores_deleted_or_disposed():
    uid = uuid4()
    active_photo = _garment_photo(body=(35, 58, 96))
    stored_photo = _garment_photo(body=(42, 118, 72))
    deleted_photo = _garment_photo(body=(190, 42, 46))
    disposed_photo = _garment_photo(body=(150, 120, 40))

    existing = [
        _make_existing_item(uid, active_photo, name="藏青衬衫", status=ItemStatus.ACTIVE),
        _make_existing_item(uid, stored_photo, name="墨绿针织", status=ItemStatus.STORED),
        _make_existing_item(uid, deleted_photo, name="已删红衫", status=ItemStatus.ACTIVE, deleted_at=datetime.now(UTC)),
        _make_existing_item(uid, disposed_photo, name="已出清黄衫", status=ItemStatus.DISPOSED),
    ]
    cfg = _settings()
    images = ImageService(cfg, _FakeStorage())
    svc = ItemService(_FakeSession(existing), cfg, images, _FakeJobs(), uid)

    active_thumb = _reencode(active_photo, max_dim=320, quality=80)
    stored_thumb = _reencode(stored_photo, max_dim=320, quality=80)
    results = await svc.check_duplicates(
        [
            (active_thumb, "a.jpg"),
            (stored_thumb, "b.jpg"),
            (deleted_photo, "c.jpg"),
            (disposed_photo, "d.jpg"),
        ]
    )

    assert results[0]["duplicate"]["duplicate_type"] == "existing"
    assert results[0]["duplicate"]["match_type"] == "visual"
    assert results[0]["duplicate"]["existing_item"]["name"] == "藏青衬衫"

    assert results[1]["duplicate"]["duplicate_type"] == "existing"
    assert results[1]["duplicate"]["existing_item"]["status"] == "stored"

    assert results[2]["duplicate"] is None
    assert results[3]["duplicate"] is None


@pytest.mark.asyncio
async def test_check_duplicates_detects_within_batch_and_lazy_backfills_legacy_asset():
    uid = uuid4()
    legacy_photo = _garment_photo(body=(80, 60, 140))
    new_photo = _garment_photo(body=(200, 140, 80))
    legacy_item = _make_existing_item(
        uid,
        legacy_photo,
        name="旧款紫色上衣",
        with_visual_hash=False,
        storage_key="legacy/thumb.jpg",
    )
    assert legacy_item.original_image.visual_hash is None

    storage = _FakeStorage({"legacy/thumb.jpg": _reencode(legacy_photo, max_dim=200)})
    session = _FakeSession([legacy_item])
    cfg = _settings()
    svc = ItemService(session, cfg, ImageService(cfg, storage), _FakeJobs(), uid)

    results = await svc.check_duplicates(
        [
            (_reencode(legacy_photo, max_dim=320), "legacy_retry.jpg"),
            (new_photo, "new1.jpg"),
            (_reencode(new_photo, max_dim=320, quality=72), "new2.jpg"),
        ]
    )

    assert legacy_item.original_image.visual_hash is not None
    assert session.commits == 1
    assert results[0]["duplicate"]["duplicate_type"] == "existing"
    assert results[0]["duplicate"]["existing_item"]["name"] == "旧款紫色上衣"
    assert results[1]["duplicate"] is None
    assert results[2]["duplicate"] == {
        "duplicate_type": "within_batch",
        "match_type": "visual",
        "duplicate_of_index": 1,
    }


@pytest.mark.asyncio
async def test_upload_rejects_duplicate_before_storing_or_charging_quota_and_force_allows():
    uid = uuid4()
    photo = _garment_photo(body=(35, 58, 96))
    existing = [_make_existing_item(uid, photo, name="藏青衬衫")]
    storage = _FakeStorage()
    session = _FakeSession(existing)
    jobs = _FakeJobs()
    cfg = _settings()
    svc = ItemService(session, cfg, ImageService(cfg, storage), jobs, uid)

    quota_mock = AsyncMock()
    svc._check_image_gen_quota = quota_mock

    with patch("app.services.item_service.ai_enabled", AsyncMock(return_value=True)):
        with pytest.raises(Conflict) as exc_info:
            await svc.upload(
                [(_reencode(photo, quality=70), "dup.jpg")],
                allow_cloud=True,
                category_ids=[100],
                force=False,
            )

    assert exc_info.value.http_status == 409
    assert exc_info.value.code == "DUPLICATE_ITEM_IMAGE"
    assert exc_info.value.details["duplicates"][0]["existing_item"]["name"] == "藏青衬衫"
    assert storage.put_calls == 0
    assert quota_mock.await_count == 0
    assert len(jobs.committed) == 0

    with patch("app.services.item_service.ai_enabled", AsyncMock(return_value=False)):
        created = await svc.upload(
            [(_reencode(photo, quality=70), "dup.jpg")],
            allow_cloud=False,
            category_ids=[100],
            force=True,
        )

    assert len(created) == 1
    assert storage.put_calls > 0
    saved_assets = [obj for obj in session.added if isinstance(obj, ImageAsset)]
    assert len(saved_assets) == 1
    assert parse_visual_hash(saved_assets[0].visual_hash) is not None
