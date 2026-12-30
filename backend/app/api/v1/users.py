from __future__ import annotations

import asyncio
import time
from datetime import UTC, datetime
from decimal import Decimal
from typing import Literal

import structlog
from fastapi import APIRouter, Depends, File, UploadFile
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError, NotFound, ValidationFailed
from app.core.ids import uuid7
from app.core.rate_limit import RateLimiter
from app.db import get_session
from app.deps import (
    arq_dep,
    current_user,
    image_service_dep,
    redis_dep,
    settings_dep,
    styling_provider_dep,
)
from app.domain.enums import (
    DEFAULT_ASSISTANT_THINKING_DEPTH,
    DEFAULT_CANVAS_BACKGROUND,
    STYLE_LABELS,
    ImageKind,
    resolve_canvas_background,
    resolve_thinking_depth,
)
from app.models.item import ImageAsset
from app.models.user import User, UserProfile, UserSettings
from app.services.ai_preferences import require_ai
from app.services.daily_suggestion_service import enqueue_user_daily_prewarm
from app.services.serializers import image_urls
from app.services.stats_service import StatsService
from app.services.user_data_service import UserDataService

logger = structlog.get_logger(__name__)

router = APIRouter(prefix="/me", tags=["me"])

PORTRAIT_MIN_DIM = 160
PORTRAIT_MAX_ASPECT_RATIO = 4.0

PORTRAIT_ERROR_MESSAGES: dict[str, str] = {
    "no_person": "图片无效：未检测到人物肖像，请上传包含本人清晰面部的个人照片",
    "not_real_person": "图片无效：请上传真实人物照片，暂不支持卡通、动漫或假人图片",
    "multiple_people": "图片无效：检测到多位人物，请上传仅包含您本人的单人肖像照",
    "no_clear_face": "图片无效：未检测到清晰的人脸特征，请上传正面、光线充足且无遮挡的肖像照",
    "invalid_other": "图片无效：请上传清晰的单人正面半身或全身肖像照片",
}


class ProfilePatch(BaseModel):
    nickname: str | None = Field(default=None, min_length=1, max_length=20)
    gender_preference: Literal["female", "male", "neutral"] | None = None
    height_cm: int | None = Field(default=None, ge=80, le=250)
    weight_kg: int | None = Field(default=None, ge=20, le=300)
    style_tags: list[str] | None = None
    city_name: str | None = Field(default=None, max_length=64)
    latitude: Decimal | None = None
    longitude: Decimal | None = None
    timezone: str | None = Field(default=None, max_length=64)
    onboarding_completed: bool | None = None

    @field_validator("nickname", mode="before")
    @classmethod
    def _clean_nickname(cls, value):
        if value is None:
            return None
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("city_name", "timezone", mode="before")
    @classmethod
    def _clean_optional_text(cls, value):
        if value is None:
            return None
        if isinstance(value, str):
            cleaned = value.strip()
            return cleaned or None
        return value

    @field_validator("style_tags")
    @classmethod
    def _validate_style_tags(cls, value: list[str] | None):
        if value is None:
            return None
        cleaned: list[str] = []
        for tag in value:
            key = str(tag).strip()
            if key not in STYLE_LABELS:
                raise ValueError(f"不支持的风格标签: {key}")
            if key not in cleaned:
                cleaned.append(key)
        return cleaned


class SettingsPatch(BaseModel):
    theme_mode: str | None = None
    temperature_unit: str | None = None
    week_start: int | None = None
    dormant_threshold_days: Literal[30, 60, 90, 180, 365] | None = None
    canvas_background: str | None = None
    ai_enabled: bool | None = None
    daily_ai_enabled: bool | None = None
    upload_cloud_mode: Literal["ask", "always", "never"] | None = None
    render_quality: Literal["standard", "high"] | None = None
    assistant_thinking_depth: Literal["off", "low", "high", "max"] | None = None


async def _active_portrait_asset(session: AsyncSession, profile: UserProfile | None) -> ImageAsset | None:
    if not profile or not profile.portrait_image_id:
        return None
    asset = getattr(profile, "portrait_image", None)
    if asset is None or getattr(asset, "id", None) != profile.portrait_image_id:
        asset = await session.get(ImageAsset, profile.portrait_image_id)
    if not asset or getattr(asset, "deleted_at", None) is not None:
        return None
    return asset


def _validate_portrait_verdict(verdict: dict) -> None:
    if not isinstance(verdict, dict) or "is_valid_portrait" not in verdict:
        raise AppError("PORTRAIT_VALIDATION_UNAVAILABLE", "肖像校验服务响应异常，请稍后重试", 503)

    is_valid = bool(verdict.get("is_valid_portrait"))
    has_real_person = verdict.get("has_real_person")
    has_clear_face = verdict.get("has_clear_face")
    reason_code = str(verdict.get("reason_code") or "").strip().lower()

    subject_count: int | None = None
    if verdict.get("subject_count") is not None:
        try:
            subject_count = int(verdict["subject_count"])
        except (TypeError, ValueError):
            subject_count = None

    if has_real_person is False:
        code = "not_real_person" if reason_code == "not_real_person" else "no_person"
        raise AppError("INVALID_PORTRAIT_IMAGE", PORTRAIT_ERROR_MESSAGES[code], 422, {"reason_code": code})

    if (subject_count is not None and subject_count > 1) or reason_code == "multiple_people":
        raise AppError(
            "INVALID_PORTRAIT_IMAGE",
            PORTRAIT_ERROR_MESSAGES["multiple_people"],
            422,
            {"reason_code": "multiple_people"},
        )

    if subject_count is not None and subject_count <= 0:
        code = reason_code if reason_code in PORTRAIT_ERROR_MESSAGES else "no_person"
        raise AppError("INVALID_PORTRAIT_IMAGE", PORTRAIT_ERROR_MESSAGES[code], 422, {"reason_code": code})

    if has_clear_face is False:
        code = reason_code if reason_code in PORTRAIT_ERROR_MESSAGES else "no_clear_face"
        raise AppError("INVALID_PORTRAIT_IMAGE", PORTRAIT_ERROR_MESSAGES[code], 422, {"reason_code": code})

    if not is_valid:
        code = reason_code if reason_code in PORTRAIT_ERROR_MESSAGES else "invalid_other"
        raise AppError("INVALID_PORTRAIT_IMAGE", PORTRAIT_ERROR_MESSAGES[code], 422, {"reason_code": code})


@router.get("")
async def me(
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    redis=Depends(redis_dep),
    arq=Depends(arq_dep),
):
    profile = await session.get(UserProfile, user.id)
    user_settings = await session.get(UserSettings, user.id)
    stats = await StatsService(session, settings, user.id).overview()
    portrait_asset = await _active_portrait_asset(session, profile)
    portrait = image_urls(settings, portrait_asset, user.id) if portrait_asset else None
    if user_settings and user_settings.ai_enabled and user_settings.daily_ai_enabled:
        await enqueue_user_daily_prewarm(
            arq,
            settings,
            user.id,
            redis=redis,
            tz_name=profile.timezone if profile else None,
        )
    return {
        "id": str(user.id),
        "email": user.email,
        "default_timezone": settings.ASSISTANT_DAILY_DEFAULT_TIMEZONE,
        "profile": {
            "nickname": profile.nickname if profile else "",
            "avatar_url": portrait["thumb"] if portrait else None,
            "portrait_image_id": str(portrait_asset.id) if portrait_asset else None,
            "portrait_urls": portrait,
            "gender_preference": profile.gender_preference if profile else "neutral",
            "height_cm": profile.height_cm if profile else None,
            "weight_kg": profile.weight_kg if profile else None,
            "style_tags": profile.style_tags if profile else [],
            "city_name": profile.city_name if profile else None,
            "latitude": float(profile.latitude) if profile and profile.latitude is not None else None,
            "longitude": float(profile.longitude) if profile and profile.longitude is not None else None,
            "timezone": profile.timezone if profile else None,
            "onboarding_completed": profile.onboarding_completed if profile else False,
        },
        "settings": {
            "theme_mode": user_settings.theme_mode if user_settings else "system",
            "temperature_unit": user_settings.temperature_unit if user_settings else "C",
            "week_start": user_settings.week_start if user_settings else 1,
            "dormant_threshold_days": (
                user_settings.dormant_threshold_days
                if user_settings
                else settings.DORMANT_DEFAULT_DAYS
            ),
            "canvas_background": resolve_canvas_background(
                user_settings.canvas_background if user_settings else DEFAULT_CANVAS_BACKGROUND
            ),
            "ai_enabled": bool(user_settings and user_settings.ai_enabled),
            "daily_ai_enabled": bool(user_settings and user_settings.daily_ai_enabled),
            "upload_cloud_mode": user_settings.upload_cloud_mode if user_settings else "ask",
            "render_quality": (
                getattr(user_settings, "render_quality", None) or "standard"
                if user_settings
                else "standard"
            ),
            "assistant_thinking_depth": resolve_thinking_depth(
                getattr(user_settings, "assistant_thinking_depth", None)
                if user_settings
                else None,
                default=DEFAULT_ASSISTANT_THINKING_DEPTH,
            ),
        },
        "stats_summary": {
            "total_items": stats["wardrobe"]["total_items"],
            "active_items": stats["wardrobe"]["active_items"],
            "total_outfits": stats["total_outfits"],
            "utilization_rate": stats["utilization"]["rate_365d"],
        },
    }


@router.get("/ai-quota")
async def ai_quota(
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    redis=Depends(redis_dep),
):
    user_settings = await session.get(UserSettings, user.id)
    ai_on = bool(user_settings and user_settings.ai_enabled)

    image_gen_ready = bool(settings.IMAGE_GEN_ENABLED and settings.IMAGE_GEN_API_KEY.strip())
    chat_ready = bool(
        (settings.STYLING_ENABLED or settings.ASSISTANT_ENABLED)
        and (settings.STYLING_API_KEY.strip() or settings.effective_vision_api_key.strip())
    )

    specs = [
        (
            "image_gen",
            "生图模型",
            "云端抠图、平铺图与上身渲染",
            f"imggen_day:{user.id}",
            int(settings.IMAGE_GEN_DAILY_LIMIT_PER_USER),
            image_gen_ready,
        ),
        (
            "chat",
            "对话模型",
            "衣橱顾问、识别查重与肖像校验",
            f"chat_day:{user.id}",
            int(settings.CHAT_DAILY_LIMIT_PER_USER),
            chat_ready,
        ),
    ]

    now = int(time.time())
    reset_epoch = ((now // 86400) + 1) * 86400
    usage_pairs = [(0, limit) for _, _, _, _, limit, _ in specs]

    if redis is not None:
        try:
            limiter = RateLimiter(redis)
            usage_pairs, reset_epoch = await limiter.peek_many(
                [(rkey, limit) for _, _, _, rkey, limit, _ in specs],
                86400,
                now=now,
            )
        except Exception as exc:
            logger.warning("ai_quota_peek_failed", user_id=str(user.id), error=str(exc))

    reset_dt = datetime.fromtimestamp(reset_epoch, tz=UTC)
    quotas = []
    for (key, label, desc, _, limit, configured), (used, remaining) in zip(specs, usage_pairs, strict=True):
        quotas.append(
            {
                "key": key,
                "label": label,
                "description": desc,
                "used": used,
                "limit": limit,
                "remaining": remaining,
                "configured": configured,
            }
        )

    return {
        "ai_enabled": ai_on,
        "reset_at": reset_dt.isoformat().replace("+00:00", "Z"),
        "reset_in_seconds": max(0, reset_epoch - now),
        "quotas": quotas,
    }


@router.patch("/profile")
async def patch_profile(
    body: ProfilePatch,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
):
    profile = await session.get(UserProfile, user.id)
    if not profile:
        raise NotFound("PROFILE_NOT_FOUND", "用户档案不存在")
    updates = body.model_dump(exclude_unset=True)
    if (
        "city_name" in updates
        and updates["city_name"] is None
        and "latitude" not in updates
        and "longitude" not in updates
    ):
        updates["latitude"] = None
        updates["longitude"] = None
        if "timezone" not in updates:
            updates["timezone"] = None
    if "latitude" in updates or "longitude" in updates:
        next_lat = updates["latitude"] if "latitude" in updates else getattr(profile, "latitude", None)
        next_lon = updates["longitude"] if "longitude" in updates else getattr(profile, "longitude", None)
        if (next_lat is None) != (next_lon is None):
            raise ValidationFailed("经纬度必须同时设置或同时清空")
    for key, value in updates.items():
        setattr(profile, key, value)
    await session.commit()
    lat = getattr(profile, "latitude", None)
    lon = getattr(profile, "longitude", None)
    return {
        "ok": True,
        "profile": {
            "nickname": profile.nickname,
            "gender_preference": profile.gender_preference,
            "height_cm": profile.height_cm,
            "weight_kg": profile.weight_kg,
            "style_tags": profile.style_tags,
            "city_name": getattr(profile, "city_name", None),
            "latitude": float(lat) if lat is not None else None,
            "longitude": float(lon) if lon is not None else None,
            "timezone": getattr(profile, "timezone", None),
        },
    }


@router.post("/portrait")
async def upload_portrait(
    file: UploadFile = File(...),
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    images=Depends(image_service_dep),
    styling_provider=Depends(styling_provider_dep),
    redis=Depends(redis_dep),
):
    if redis is not None:
        limiter = RateLimiter(redis)
        ok_min, _ = await limiter.hit(f"portrait_upload_min:{user.id}", 10, 60)
        if not ok_min:
            raise AppError("RATE_LIMITED", "上传过于频繁，请稍后再试", 429)

    data = await file.read()
    if not data:
        raise ValidationFailed("请先选择要上传的肖像照片")
    if len(data) > settings.UPLOAD_MAX_FILE_SIZE:
        raise ValidationFailed("图片体积不能超过 20MB")

    prepared, mime, w, h = images.prepare_upload(data)
    if min(w, h) < PORTRAIT_MIN_DIM:
        raise AppError(
            "INVALID_PORTRAIT_IMAGE",
            f"图片无效：分辨率过低，请上传清晰的个人肖像照片（至少 {PORTRAIT_MIN_DIM}×{PORTRAIT_MIN_DIM}）",
            422,
            {"reason_code": "low_resolution"},
        )
    if max(w, h) / max(1, min(w, h)) > PORTRAIT_MAX_ASPECT_RATIO:
        raise AppError(
            "INVALID_PORTRAIT_IMAGE",
            "图片无效：图片比例异常，请上传正常的半身或全身肖像照",
            422,
            {"reason_code": "invalid_aspect_ratio"},
        )

    if settings.PORTRAIT_VALIDATION_ENABLED:
        await require_ai(session, user.id)
        if not settings.effective_vision_api_key:
            raise AppError("PORTRAIT_VALIDATION_UNAVAILABLE", "未配置肖像识别服务，暂无法校验肖像", 503)
        vision_jpeg = images.prepare_vision_jpeg(prepared, max_dim=600)
        if redis is not None and not await limiter.reserve(
            f"chat_day:{user.id}", 1, settings.CHAT_DAILY_LIMIT_PER_USER, 86400
        ):
            raise AppError("RATE_LIMITED", "今日对话模型额度已达上限", 429)
        try:
            verdict = await asyncio.wait_for(
                styling_provider.validate_portrait(vision_jpeg),
                timeout=float(settings.PORTRAIT_VALIDATION_TIMEOUT),
            )
        except AppError:
            raise
        except Exception as exc:
            logger.warning("portrait_validation_failed", user_id=str(user.id), error=str(exc))
            raise AppError("PORTRAIT_VALIDATION_UNAVAILABLE", "肖像校验服务暂时繁忙，请稍后重试", 503) from exc
        _validate_portrait_verdict(verdict)

    profile = await session.get(UserProfile, user.id)
    if not profile:
        raise NotFound("PROFILE_NOT_FOUND", "用户档案不存在")
    old_asset = await _active_portrait_asset(session, profile)

    asset_id = uuid7()
    key = await images.store_original(user.id, asset_id, prepared, mime, w, h)
    variants = await images.generate_variants(user.id, asset_id, prepared)
    asset = ImageAsset(
        id=asset_id,
        user_id=user.id,
        kind=ImageKind.PORTRAIT,
        storage_key=key,
        mime_type=mime,
        width=w,
        height=h,
        file_size=len(prepared),
        variants=variants,
        checksum=images.checksum(prepared),
    )
    session.add(asset)
    await session.flush()

    profile.portrait_image_id = asset.id
    if old_asset and old_asset.id != asset.id:
        old_asset.deleted_at = datetime.now(UTC)
    await session.commit()

    if old_asset and old_asset.id != asset.id:
        await images.delete_asset_files(old_asset)

    return {
        "portrait_image_id": str(asset.id),
        "portrait_urls": images.signed_urls(asset, user.id),
    }


@router.delete("/portrait")
async def delete_portrait(
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    images=Depends(image_service_dep),
):
    profile = await session.get(UserProfile, user.id)
    if not profile:
        raise NotFound("PROFILE_NOT_FOUND", "用户档案不存在")
    old_asset = await _active_portrait_asset(session, profile)
    profile.portrait_image_id = None
    if old_asset:
        old_asset.deleted_at = datetime.now(UTC)
    await session.commit()
    if old_asset:
        await images.delete_asset_files(old_asset)
    return {"ok": True}


@router.patch("/settings")
async def patch_settings(
    body: SettingsPatch,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    redis=Depends(redis_dep),
    arq=Depends(arq_dep),
):
    row = await session.get(UserSettings, user.id, with_for_update=True)
    if row is None:
        row = UserSettings(user_id=user.id)
        session.add(row)
    was_daily = row.ai_enabled and row.daily_ai_enabled
    # Every settings column is NOT NULL, so an explicit null means "leave unchanged".
    for key, value in body.model_dump(exclude_none=True).items():
        if key == "canvas_background":
            value = resolve_canvas_background(value)
        setattr(row, key, value)
    if not row.ai_enabled:
        row.daily_ai_enabled = False
    await session.commit()
    if row.daily_ai_enabled and not was_daily:
        profile = await session.get(UserProfile, user.id)
        await enqueue_user_daily_prewarm(
            arq,
            settings,
            user.id,
            redis=redis,
            tz_name=profile.timezone if profile else None,
        )
    return {"ok": True}


@router.delete("/data")
async def clear_data(
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    images=Depends(image_service_dep),
    redis=Depends(redis_dep),
):
    if redis is not None:
        limiter = RateLimiter(redis)
        ok, _ = await limiter.hit(f"clear_data_min:{user.id}", 5, 60)
        if not ok:
            raise AppError("RATE_LIMITED", "操作过于频繁，请稍后再试", 429)
    return await UserDataService(session, images, user.id, redis=redis).clear_user_data()
