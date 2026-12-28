import asyncio
import base64
import io
import secrets
from datetime import UTC, date, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI
from PIL import Image
from pydantic import ValidationError

from app.api.v1 import images, weather
from app.config import Settings
from app.core.errors import AppError, app_error_handler
from app.core.security import sign_image_url
from app.db import get_session
from app.deps import current_user, redis_dep, settings_dep, weather_service_dep
from app.providers.image_gen.base import ImageGenError
from app.providers.image_gen.openai_images import (
    OpenAIImageGenProvider,
    _bounded_body,
    _image_size,
    _public_address,
)
from app.providers.storage.local_fs import LocalFsProvider
from app.schemas.styling import FeedbackIn
from app.services.wear_log_service import WearLogService
from app.services.weather_service import WeatherService


@pytest.fixture
def cfg(tmp_path):
    return Settings(
        _env_file=None,
        APP_SECRET_KEY=secrets.token_hex(32),
        DATABASE_URL="unused",
        STORAGE_LOCAL_ROOT=str(tmp_path),
        IMAGE_GEN_BASE_URL="https://gen.example/v1",
        IMAGE_GEN_MAX_BYTES=10,
    )


@pytest.mark.parametrize("kind", ["portrait", "assistant_ref", "outfit_ai_render", "wear_photo"])
async def test_private_assets_cannot_be_cached_and_links_expire(cfg, tmp_path, kind):
    asset = SimpleNamespace(
        id=uuid4(),
        user_id=uuid4(),
        kind=kind,
        deleted_at=None,
        storage_key="photo.jpg",
        mime_type="image/jpeg",
        variants={"100": {"key": "small.webp"}},
    )
    (tmp_path / "photo.jpg").write_bytes(b"image")
    (tmp_path / "small.webp").write_bytes(b"thumb")
    session = AsyncMock()
    session.get.return_value = asset
    app = FastAPI()
    app.include_router(images.router, prefix="/api/v1")
    app.add_exception_handler(AppError, app_error_handler)
    app.dependency_overrides[get_session] = lambda: session
    app.dependency_overrides[settings_dep] = lambda: cfg
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="https://test"
    ) as client:
        for variant, data in [("original", b"image"), ("100", b"thumb")]:
            link = sign_image_url(cfg, asset.id, variant, asset.user_id)
            result = await client.get(link)
            assert result.content == data
            assert result.headers["cache-control"] == "private, no-store"
            expired = sign_image_url(cfg, asset.id, variant, asset.user_id, expires_in=-1)
            assert (await client.get(expired)).status_code == 401
            other = sign_image_url(cfg, asset.id, variant, uuid4())
            assert (await client.get(other)).status_code == 401
            asset.deleted_at = datetime.now(UTC)
            assert (await client.get(link)).status_code == 404
            asset.deleted_at = None


def test_storage_only_accepts_relative_descendants(tmp_path):
    root = tmp_path / "images"
    store = LocalFsProvider(str(root))
    sibling = tmp_path / "images_backup"
    sibling.mkdir()
    (root / "link").symlink_to(sibling, target_is_directory=True)
    assert store._path("user/asset") == root / "user/asset"
    for key in ["", "../images_backup/photo", "link/photo", str(root / "asset")]:
        with pytest.raises(ValueError):
            store._path(key)


async def test_geocoding_requires_login_and_enforces_limit():
    app = FastAPI()
    app.include_router(weather.router)
    app.add_exception_handler(AppError, app_error_handler)
    redis, provider = AsyncMock(), AsyncMock()
    app.dependency_overrides[redis_dep] = lambda: redis
    app.dependency_overrides[weather_service_dep] = lambda: provider
    app.dependency_overrides[settings_dep] = lambda: None
    app.dependency_overrides[get_session] = lambda: None
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="https://test"
    ) as client:
        url = "/weather/geocode?q=上海"
        assert (await client.get(url)).status_code == 401
        app.dependency_overrides[current_user] = lambda: SimpleNamespace(id=uuid4())
        assert (await client.get(url + "&limit=11")).status_code == 422
        redis.incr.return_value = 31
        assert (await client.get(url)).status_code == 429
        provider.geocode.assert_not_called()
        redis.incr.return_value = 1
        provider.geocode.return_value = {"results": []}
        assert (await client.get(url)).status_code == 200
        provider.geocode.assert_awaited_once_with("上海", 5)


@pytest.mark.parametrize("start,end", [(date.max, date.min), (date.min, date.max)])
async def test_date_limits_before_loading_data(start, end):
    with pytest.raises(AppError):
        await WeatherService(None, None, None).archive(1, 1, start, end)
    with pytest.raises(AppError):
        await WearLogService(None, None, None, uuid4()).calendar(start, end)


@pytest.mark.parametrize(
    "bad",
    [
        {"sentiment": "unknown"},
        {"suggestion_outfit_id": "bad"},
        {"reason_code": "unknown"},
        {"disliked_item_id": "bad"},
        {"reason_code": "color_clash", "disliked_item_id": uuid4()},
    ],
)
def test_feedback_rejects_malformed_data(bad):
    with pytest.raises(ValidationError):
        FeedbackIn.model_validate({"sentiment": "dislike", "suggestion_outfit_id": uuid4(), **bad})


@pytest.mark.parametrize(
    "url",
    [
        "http://gen.example/img",
        "https://other.example/img",
        "https://gen.example:8443/img",
        "https://user@gen.example/img",
        "https://127.0.0.1/img",
    ],
)
async def test_generated_image_unapproved_url_never_downloaded(cfg, url):
    client = AsyncMock()
    with pytest.raises(ImageGenError):
        await OpenAIImageGenProvider(cfg)._decode_image(client, {"data": [{"url": url}]})
    client.stream.assert_not_called()


async def test_download_blocks_nonpublic_address_and_redirects(cfg, monkeypatch):
    resolver = AsyncMock(return_value=[(None, None, None, None, ("127.0.0.1", 443))])
    monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", resolver)
    with pytest.raises(ImageGenError):
        await _public_address("gen.example")
    resolver.return_value = [(None, None, None, None, ("93.184.216.34", 443))]
    calls = []

    def handler(req):
        calls.append(req)
        return httpx.Response(302, headers={"location": "https://other.example/image"})

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport, follow_redirects=True) as client:
        with pytest.raises(ImageGenError):
            await OpenAIImageGenProvider(cfg)._decode_image(
                client, {"data": [{"url": "https://gen.example/img"}]}
            )
    assert len(calls) == 1


async def test_image_generation_limits_encoded_payload_stream_and_pixels(cfg):
    provider = OpenAIImageGenProvider(cfg)
    for value in ["@@@", base64.b64encode(b"x" * 11).decode()]:
        with pytest.raises(ImageGenError):
            await provider._decode_image(None, {"data": [{"b64_json": value}]})

    async def chunks():
        yield b"a" * 9
        yield b"bb"
        pytest.fail("stream must stop at the configured cap")

    with pytest.raises(ImageGenError):
        await _bounded_body(httpx.Response(200, content=chunks()), 10)
    with pytest.raises(ImageGenError):
        await _bounded_body(httpx.Response(200, headers={"content-length": "11"}), 10)
    png = io.BytesIO()
    Image.new("RGB", (20, 20)).save(png, format="PNG")
    for raw in [png.getvalue(), b"broken image"]:
        with pytest.raises(ImageGenError):
            _image_size(raw, 399)


def test_production_credentials():
    key = secrets.token_hex(32)
    db = f"postgresql+asyncpg://closet:{secrets.token_hex(16)}@postgres/db"
    for secret, url in [
        ("change-me-to-a-long-random-secret", db),
        (key, "postgresql+asyncpg://closet:closet@postgres/db"),
    ]:
        with pytest.raises(ValidationError) as exc:
            Settings(_env_file=None, APP_ENV="production", APP_SECRET_KEY=secret, DATABASE_URL=url)
        assert key not in str(exc.value)
    cfg = Settings(_env_file=None, APP_ENV="production", APP_SECRET_KEY=key, DATABASE_URL=db)
    assert not cfg.is_dev
