from __future__ import annotations

import io
from types import SimpleNamespace
from uuid import uuid4

import pytest
from PIL import Image

from app.config import Settings
from app.core.errors import AppError
from app.services.image_service import ImageService
from app.services.item_identify_service import ItemIdentifyService


def photo() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (80, 80), "#2E4A38").save(buf, format="JPEG")
    return buf.getvalue()


class FakeRedis:
    def __init__(self):
        self.counts: dict[str, int] = {}

    async def eval(self, script, numkeys, key, amount, limit, window):
        assert amount == 1
        return int(await self.incr(key) <= limit)

    async def incr(self, key):
        self.counts[key] = self.counts.get(key, 0) + 1
        return self.counts[key]

    async def expire(self, *_):
        return True


class FakeSession:
    def __init__(self, ai_enabled=True):
        self.ai_enabled = ai_enabled

    async def get(self, model, _pk):
        if model.__name__ == "UserSettings":
            return SimpleNamespace(ai_enabled=self.ai_enabled)
        return SimpleNamespace(gender_preference="neutral")

    async def commit(self):
        return None


class FakeProvider:
    def __init__(self, response):
        self.response = response
        self.calls = 0

    async def recognize_attributes(self, *_args, **_kwargs):
        self.calls += 1
        if isinstance(self.response, Exception):
            raise self.response
        return self.response


def make(response, *, ai_enabled=True, **overrides):
    cfg = Settings(
        **{
            "APP_SECRET_KEY": "test",
            "DATABASE_URL": "postgresql+asyncpg://u:p@localhost/db",
            "STYLING_API_KEY": "sk-test",
            "ATTRIBUTE_RECOGNITION_ENABLED": True,
            **overrides,
        }
    )
    provider = FakeProvider(response)
    # No storage provider: any attempt to save the photo would fail the test.
    svc = ItemIdentifyService(
        FakeSession(ai_enabled), cfg, ImageService(cfg, None), provider, FakeRedis(), uuid4()
    )
    return svc, provider


async def test_identify_maps_answer_to_form_choices():
    svc, _ = make({"category_code": "trousers_cargo", "primary_color": "dark_green", "confidence": 0.9})
    result = await svc.identify(photo())
    assert result["category"]["slot_category_id"] == 200
    assert result["category"]["group_category_id"] == 210
    assert result["color"]["key"] == "dark_green"


@pytest.mark.parametrize(
    "answer",
    [
        {"category_code": "trousers_cargo", "primary_color": "black", "confidence": 0.1},
        {"category_code": "spaceship", "primary_color": "black", "confidence": 0.9},
        {},
    ],
)
async def test_unrecognized_photo_fills_nothing(answer):
    svc, _ = make(answer)
    result = await svc.identify(photo())
    assert result["category"] is None and result["color"] is None


async def test_ai_switch_off_never_calls_model():
    svc, provider = make({}, ai_enabled=False)
    with pytest.raises(AppError) as err:
        await svc.identify(photo())
    assert err.value.code == "AI_DISABLED" and provider.calls == 0


async def test_bad_photo_does_not_use_quota():
    svc, provider = make({})
    with pytest.raises(AppError) as err:
        await svc.identify(b"not an image")
    assert err.value.http_status == 422
    assert provider.calls == 0 and not svc.redis.counts


async def test_daily_limit_and_model_failure():
    svc, provider = make(RuntimeError("down"), CHAT_DAILY_LIMIT_PER_USER=1)
    with pytest.raises(AppError) as err:
        await svc.identify(photo())
    assert err.value.http_status == 503
    with pytest.raises(AppError) as err:
        await svc.identify(photo())
    assert err.value.http_status == 429 and provider.calls == 1
