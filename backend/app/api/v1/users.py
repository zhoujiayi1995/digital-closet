from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.deps import current_user, image_service_dep, settings_dep
from app.models.user import User, UserProfile, UserSettings
from app.services.stats_service import StatsService
from app.core.security import sign_image_url

router = APIRouter(prefix="/me", tags=["me"])


class ProfilePatch(BaseModel):
    nickname: str | None = Field(default=None, max_length=20)
    gender_preference: str | None = None
    height_cm: int | None = None
    weight_kg: int | None = None
    style_tags: list[str] | None = None
    city_name: str | None = None
    latitude: Decimal | None = None
    longitude: Decimal | None = None
    timezone: str | None = None
    onboarding_completed: bool | None = None


class SettingsPatch(BaseModel):
    theme_mode: str | None = None
    temperature_unit: str | None = None
    week_start: int | None = None
    dormant_threshold_days: int | None = None
    canvas_background: str | None = None
    ai_enabled: bool | None = None


@router.get("")
async def me(
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
):
    profile = await session.get(UserProfile, user.id)
    user_settings = await session.get(UserSettings, user.id)
    stats = await StatsService(session, settings, user.id).overview()
    avatar = None
    if profile and profile.avatar_path:
        avatar = None
    return {
        "id": str(user.id),
        "email": user.email,
        "profile": {
            "nickname": profile.nickname if profile else "",
            "avatar_url": avatar,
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
            "dormant_threshold_days": user_settings.dormant_threshold_days if user_settings else 90,
            "canvas_background": user_settings.canvas_background if user_settings else "kinari",
            "ai_enabled": user_settings.ai_enabled if user_settings else True,
        },
        "stats_summary": {
            "total_items": stats["wardrobe"]["total_items"],
            "active_items": stats["wardrobe"]["active_items"],
            "total_outfits": stats["total_outfits"],
            "utilization_rate": stats["utilization"]["rate_90d"],
        },
    }


@router.patch("/profile")
async def patch_profile(
    body: ProfilePatch,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
):
    profile = await session.get(UserProfile, user.id)
    for key, value in body.model_dump(exclude_unset=True).items():
        setattr(profile, key, value)
    await session.commit()
    return {"ok": True}


@router.patch("/settings")
async def patch_settings(
    body: SettingsPatch,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
):
    row = await session.get(UserSettings, user.id)
    for key, value in body.model_dump(exclude_unset=True).items():
        setattr(row, key, value)
    await session.commit()
    return {"ok": True}
