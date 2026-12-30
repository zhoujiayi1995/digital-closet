from __future__ import annotations

import io
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import UploadFile
from PIL import Image
from pydantic import ValidationError

from app.api.v1.users import ProfilePatch, delete_portrait, me, patch_profile, upload_portrait
from app.config import Settings
from app.core.errors import AppError, ValidationFailed
from app.domain.enums import ImageKind
from app.services.image_service import ImageService


def _make_settings(**overrides) -> Settings:
    base = {
        "APP_SECRET_KEY": "test-secret",
        "DATABASE_URL": "postgresql+asyncpg://u:p@localhost:5432/db",
        "STYLING_API_KEY": "sk-vision-test",
        "STYLING_VISION_MODEL": "deepseek-flash",
        "PORTRAIT_VALIDATION_ENABLED": True,
        "PORTRAIT_VALIDATION_TIMEOUT": 15,
    }
    base.update(overrides)
    return Settings(**base)


def _jpeg_bytes(size=(480, 640), color=(210, 170, 145)) -> bytes:
    img = Image.new("RGB", size, color)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=88)
    return buf.getvalue()


def _upload_file(data: bytes, filename: str = "portrait.jpg") -> UploadFile:
    return UploadFile(file=io.BytesIO(data), filename=filename)


class _MemStorage:
    name = "mem"

    def __init__(self):
        self.files: dict[str, bytes] = {}
        self.deleted: list[str] = []

    async def put(self, key: str, data: bytes, content_type: str) -> str:
        self.files[key] = data
        return key

    async def get(self, key: str) -> bytes:
        return self.files[key]

    async def delete(self, key: str) -> None:
        self.deleted.append(key)
        self.files.pop(key, None)

    async def exists(self, key: str) -> bool:
        return key in self.files


class _FakeSession:
    def __init__(self, profile, user_settings=None, assets=None):
        self.profile = profile
        self.user_settings = user_settings or SimpleNamespace(ai_enabled=True, daily_ai_enabled=False)
        self.assets: dict = dict(assets or {})
        self.committed = 0

    async def get(self, model, pk):
        name = model.__name__
        if name == "UserProfile":
            return self.profile
        if name == "UserSettings":
            return self.user_settings
        if name == "ImageAsset":
            return self.assets.get(pk)
        return None

    def add(self, obj):
        if obj.__class__.__name__ == "ImageAsset":
            self.assets[obj.id] = obj

    async def flush(self):
        return None

    async def commit(self):
        self.committed += 1


class _FakeVisionProvider:
    def __init__(self, response=None, error: Exception | None = None):
        self.response = response
        self.error = error
        self.calls = 0

    async def validate_portrait(self, image_bytes: bytes) -> dict:
        self.calls += 1
        if self.error:
            raise self.error
        return self.response


def test_profile_patch_validation_ranges_and_clearing():
    valid = ProfilePatch(height_cm=170, weight_kg=62, gender_preference="male", nickname="  阿明  ")
    assert valid.height_cm == 170
    assert valid.weight_kg == 62
    assert valid.gender_preference == "male"
    assert valid.nickname == "阿明"

    cleared = ProfilePatch.model_validate({"height_cm": None, "weight_kg": None})
    assert cleared.model_dump(exclude_unset=True) == {"height_cm": None, "weight_kg": None}

    for bad_payload in (
        {"height_cm": 79},
        {"height_cm": 251},
        {"weight_kg": 19},
        {"weight_kg": 301},
        {"gender_preference": "robot"},
        {"nickname": "   "},
        {"style_tags": ["not_a_real_style"]},
    ):
        with pytest.raises(ValidationError):
            ProfilePatch.model_validate(bad_payload)


@pytest.mark.asyncio
async def test_patch_profile_updates_and_clears_fields():
    user = SimpleNamespace(id=uuid4(), email="u@example.com")
    profile = SimpleNamespace(
        user_id=user.id,
        nickname="小衣",
        gender_preference="neutral",
        height_cm=None,
        weight_kg=None,
        style_tags=[],
    )
    session = _FakeSession(profile)

    res = await patch_profile(
        ProfilePatch(height_cm=168, weight_kg=54, gender_preference="female"),
        user=user,
        session=session,
    )
    assert res["ok"] is True
    assert profile.height_cm == 168
    assert profile.weight_kg == 54
    assert profile.gender_preference == "female"
    assert session.committed == 1

    await patch_profile(
        ProfilePatch.model_validate({"weight_kg": None}),
        user=user,
        session=session,
    )
    assert profile.height_cm == 168
    assert profile.weight_kg is None


@pytest.mark.asyncio
async def test_patch_profile_clears_resident_city_and_validates_latlon_pair():
    user = SimpleNamespace(id=uuid4(), email="u@example.com")
    profile = SimpleNamespace(
        user_id=user.id,
        nickname="小衣",
        gender_preference="neutral",
        height_cm=None,
        weight_kg=None,
        style_tags=[],
        city_name="上海",
        latitude=31.2304,
        longitude=121.4737,
        timezone="Asia/Shanghai",
    )
    session = _FakeSession(profile)

    # Explicit null clears all location fields cleanly.
    res = await patch_profile(
        ProfilePatch.model_validate({"city_name": None, "latitude": None, "longitude": None, "timezone": None}),
        user=user,
        session=session,
    )
    assert res["ok"] is True
    assert profile.city_name is None
    assert profile.latitude is None
    assert profile.longitude is None
    assert profile.timezone is None
    assert res["profile"]["city_name"] is None
    assert res["profile"]["latitude"] is None
    assert res["profile"]["longitude"] is None
    assert res["profile"]["timezone"] is None

    # Setting city then clearing city_name alone also clears coords and timezone.
    await patch_profile(
        ProfilePatch.model_validate(
            {"city_name": "  北京  ", "latitude": 39.9042, "longitude": 116.4074, "timezone": "Asia/Shanghai"}
        ),
        user=user,
        session=session,
    )
    assert profile.city_name == "北京"
    await patch_profile(
        ProfilePatch.model_validate({"city_name": "   "}),
        user=user,
        session=session,
    )
    assert profile.city_name is None
    assert profile.latitude is None
    assert profile.longitude is None
    assert profile.timezone is None

    # Half-specified coordinates are rejected cleanly with ValidationFailed.
    with pytest.raises(ValidationFailed):
        await patch_profile(
            ProfilePatch.model_validate({"latitude": 31.23}),
            user=user,
            session=session,
        )


@pytest.mark.asyncio
async def test_portrait_upload_valid_saves_and_replaces_old_portrait():
    user = SimpleNamespace(id=uuid4(), email="u@example.com")
    profile = SimpleNamespace(
        user_id=user.id,
        nickname="测试",
        gender_preference="female",
        height_cm=165,
        weight_kg=50,
        style_tags=[],
        city_name=None,
        latitude=None,
        longitude=None,
        timezone=None,
        onboarding_completed=False,
        portrait_image_id=None,
        portrait_image=None,
    )
    storage = _MemStorage()
    settings = _make_settings()
    images = ImageService(settings, storage)
    session = _FakeSession(profile)
    vision = _FakeVisionProvider(
        {
            "is_valid_portrait": True,
            "has_real_person": True,
            "has_clear_face": True,
            "subject_count": 1,
            "reason_code": "ok",
            "reason_zh": "清晰单人半身照",
            "confidence": 0.96,
        }
    )

    first = await upload_portrait(
        file=_upload_file(_jpeg_bytes()),
        user=user,
        session=session,
        settings=settings,
        images=images,
        styling_provider=vision,
        redis=None,
    )
    assert vision.calls == 1
    first_id = profile.portrait_image_id
    assert str(first_id) == first["portrait_image_id"]
    assert first["portrait_urls"]["medium"].startswith("/api/v1/images/")
    first_asset = session.assets[first_id]
    assert first_asset.kind == ImageKind.PORTRAIT
    assert first_asset.storage_key in storage.files

    # Uploading a second valid portrait should replace and delete old files
    second = await upload_portrait(
        file=_upload_file(_jpeg_bytes(color=(180, 140, 120))),
        user=user,
        session=session,
        settings=settings,
        images=images,
        styling_provider=vision,
        redis=None,
    )
    assert second["portrait_image_id"] != first["portrait_image_id"]
    assert profile.portrait_image_id != first_id
    assert first_asset.deleted_at is not None
    assert first_asset.storage_key in storage.deleted
    assert first_asset.storage_key not in storage.files


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("verdict", "expected_reason"),
    [
        (
            {
                "is_valid_portrait": False,
                "has_real_person": False,
                "has_clear_face": False,
                "subject_count": 0,
                "reason_code": "no_person",
                "confidence": 0.97,
            },
            "no_person",
        ),
        (
            {
                "is_valid_portrait": False,
                "has_real_person": False,
                "has_clear_face": False,
                "subject_count": 0,
                "reason_code": "not_real_person",
                "confidence": 0.93,
            },
            "not_real_person",
        ),
        (
            {
                "is_valid_portrait": False,
                "has_real_person": True,
                "has_clear_face": True,
                "subject_count": 2,
                "reason_code": "multiple_people",
                "confidence": 0.95,
            },
            "multiple_people",
        ),
        (
            {
                "is_valid_portrait": False,
                "has_real_person": True,
                "has_clear_face": False,
                "subject_count": 1,
                "reason_code": "no_clear_face",
                "confidence": 0.91,
            },
            "no_clear_face",
        ),
        (
            # Defense-in-depth: even if model sets is_valid_portrait=True while has_clear_face=False, reject!
            {
                "is_valid_portrait": True,
                "has_real_person": True,
                "has_clear_face": False,
                "subject_count": 1,
                "reason_code": "ok",
                "confidence": 0.85,
            },
            "no_clear_face",
        ),
    ],
)
async def test_portrait_upload_rejects_invalid_content_with_zero_storage_writes(verdict, expected_reason):
    user = SimpleNamespace(id=uuid4(), email="u@example.com")
    existing_portrait_id = uuid4()
    profile = SimpleNamespace(user_id=user.id, portrait_image_id=existing_portrait_id, portrait_image=None)
    storage = _MemStorage()
    settings = _make_settings()
    images = ImageService(settings, storage)
    session = _FakeSession(profile)
    vision = _FakeVisionProvider(verdict)

    with pytest.raises(AppError) as exc_info:
        await upload_portrait(
            file=_upload_file(_jpeg_bytes()),
            user=user,
            session=session,
            settings=settings,
            images=images,
            styling_provider=vision,
            redis=None,
        )

    err = exc_info.value
    assert err.http_status == 422
    assert err.code == "INVALID_PORTRAIT_IMAGE"
    assert "图片无效" in err.message
    assert err.details == {"reason_code": expected_reason}
    # Zero files persisted and existing portrait untouched
    assert storage.files == {}
    assert session.assets == {}
    assert profile.portrait_image_id == existing_portrait_id


@pytest.mark.asyncio
async def test_portrait_upload_fast_local_checks_skip_vision_api():
    user = SimpleNamespace(id=uuid4(), email="u@example.com")
    profile = SimpleNamespace(user_id=user.id, portrait_image_id=None, portrait_image=None)
    storage = _MemStorage()
    settings = _make_settings()
    images = ImageService(settings, storage)
    session = _FakeSession(profile)
    vision = _FakeVisionProvider({"is_valid_portrait": True})

    # Corrupted bytes
    with pytest.raises(ValidationFailed):
        await upload_portrait(
            file=_upload_file(b"not-an-image"),
            user=user,
            session=session,
            settings=settings,
            images=images,
            styling_provider=vision,
            redis=None,
        )

    # Too small resolution (100x100)
    with pytest.raises(AppError) as small_exc:
        await upload_portrait(
            file=_upload_file(_jpeg_bytes(size=(100, 100))),
            user=user,
            session=session,
            settings=settings,
            images=images,
            styling_provider=vision,
            redis=None,
        )
    assert small_exc.value.http_status == 422
    assert small_exc.value.code == "INVALID_PORTRAIT_IMAGE"

    # Extreme aspect ratio (1000x180)
    with pytest.raises(AppError) as strip_exc:
        await upload_portrait(
            file=_upload_file(_jpeg_bytes(size=(1000, 180))),
            user=user,
            session=session,
            settings=settings,
            images=images,
            styling_provider=vision,
            redis=None,
        )
    assert strip_exc.value.http_status == 422
    assert strip_exc.value.code == "INVALID_PORTRAIT_IMAGE"

    assert vision.calls == 0
    assert storage.files == {}


@pytest.mark.asyncio
async def test_portrait_upload_vision_error_fails_closed():
    user = SimpleNamespace(id=uuid4(), email="u@example.com")
    profile = SimpleNamespace(user_id=user.id, portrait_image_id=None, portrait_image=None)
    storage = _MemStorage()
    settings = _make_settings()
    images = ImageService(settings, storage)
    session = _FakeSession(profile)
    vision = _FakeVisionProvider(error=RuntimeError("upstream 503"))

    with pytest.raises(AppError) as exc_info:
        await upload_portrait(
            file=_upload_file(_jpeg_bytes()),
            user=user,
            session=session,
            settings=settings,
            images=images,
            styling_provider=vision,
            redis=None,
        )

    assert exc_info.value.http_status == 503
    assert exc_info.value.code == "PORTRAIT_VALIDATION_UNAVAILABLE"
    assert storage.files == {}
    assert profile.portrait_image_id is None


@pytest.mark.asyncio
async def test_delete_portrait_and_me_response(monkeypatch):
    user = SimpleNamespace(id=uuid4(), email="u@example.com")
    asset_id = uuid4()
    asset = SimpleNamespace(
        id=asset_id,
        storage_key="u/p_original.jpg",
        variants={"200": {"key": "u/p_200.webp"}},
        deleted_at=None,
    )
    profile = SimpleNamespace(
        user_id=user.id,
        nickname="小夏",
        avatar_path=None,
        portrait_image_id=asset_id,
        portrait_image=asset,
        gender_preference="female",
        height_cm=166,
        weight_kg=51,
        style_tags=["minimal"],
        city_name="上海",
        latitude=31.23,
        longitude=121.47,
        timezone="Asia/Shanghai",
        onboarding_completed=True,
    )
    user_settings = SimpleNamespace(
        theme_mode="dark",
        temperature_unit="C",
        week_start=1,
        dormant_threshold_days=365,
        canvas_background="kinari",
        ai_enabled=True,
        daily_ai_enabled=False,
        upload_cloud_mode="ask",
    )
    storage = _MemStorage()
    storage.files["u/p_original.jpg"] = b"raw"
    storage.files["u/p_200.webp"] = b"webp"
    settings = _make_settings()
    images = ImageService(settings, storage)
    session = _FakeSession(profile, user_settings=user_settings, assets={asset_id: asset})

    async def _fake_overview(self):
        return {
            "wardrobe": {"total_items": 10, "active_items": 8},
            "total_outfits": 3,
            "utilization": {"rate_365d": 0.5},
        }

    monkeypatch.setattr("app.api.v1.users.StatsService.overview", _fake_overview)

    before = await me(user=user, session=session, settings=settings)
    assert before["profile"]["portrait_image_id"] == str(asset_id)
    assert before["profile"]["portrait_urls"]["thumb"].startswith("/api/v1/images/")
    assert before["profile"]["avatar_url"] == before["profile"]["portrait_urls"]["thumb"]
    assert before["profile"]["height_cm"] == 166
    assert before["profile"]["weight_kg"] == 51

    del_res = await delete_portrait(user=user, session=session, images=images)
    assert del_res == {"ok": True}
    assert profile.portrait_image_id is None
    assert asset.deleted_at is not None
    assert storage.files == {}

    after = await me(user=user, session=session, settings=settings)
    assert after["profile"]["portrait_image_id"] is None
    assert after["profile"]["portrait_urls"] is None
    assert after["profile"]["avatar_url"] is None
    assert after["settings"]["render_quality"] == "standard"
    assert after["settings"]["assistant_thinking_depth"] == "high"


def test_settings_patch_validates_render_quality():
    from app.api.v1.users import SettingsPatch

    assert SettingsPatch(render_quality="standard").render_quality == "standard"
    assert SettingsPatch(render_quality="high").render_quality == "high"
    with pytest.raises(ValidationError):
        SettingsPatch.model_validate({"render_quality": "ultra"})


def test_settings_patch_validates_assistant_thinking_depth():
    from app.api.v1.users import SettingsPatch

    for depth in ("off", "low", "high", "max"):
        assert SettingsPatch(assistant_thinking_depth=depth).assistant_thinking_depth == depth
    for bad in ("none", "medium", "ultra"):
        with pytest.raises(ValidationError):
            SettingsPatch.model_validate({"assistant_thinking_depth": bad})
