from __future__ import annotations

from collections.abc import AsyncIterator
from uuid import UUID

from fastapi import Depends, Header, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import ExpiredSignatureError, InvalidTokenError
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import Settings, get_settings
from app.core.errors import Unauthorized
from app.core.security import decode_token
from app.db import get_session
from app.models.user import User, UserProfile, UserSettings
from app.providers.storage.factory import build_storage_provider
from app.providers.styling.factory import build_styling_provider
from app.providers.weather.factory import build_weather_provider
from app.services.image_service import ImageService
from app.services.job_service import JobService
from app.services.weather_service import WeatherService

bearer = HTTPBearer(auto_error=False)


def settings_dep() -> Settings:
    return get_settings()


async def redis_dep(request: Request) -> Redis:
    return request.app.state.redis


def arq_dep(request: Request):
    return getattr(request.app.state, "arq", None)


async def current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    settings: Settings = Depends(settings_dep),
    session: AsyncSession = Depends(get_session),
) -> User:
    if not creds:
        raise Unauthorized()
    try:
        payload = decode_token(settings, creds.credentials)
    except ExpiredSignatureError:
        raise Unauthorized("TOKEN_EXPIRED", "访问令牌已过期")
    except InvalidTokenError:
        raise Unauthorized()
    if payload.get("typ") != "access":
        raise Unauthorized()
    user = await session.get(User, UUID(payload["sub"]))
    if not user or not user.is_active or user.deleted_at:
        raise Unauthorized()
    return user


async def image_service_dep(settings: Settings = Depends(settings_dep)) -> ImageService:
    return ImageService(settings, build_storage_provider(settings))


async def job_service_dep(
    request: Request,
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(settings_dep),
) -> JobService:
    return JobService(session, settings, getattr(request.app.state, "arq", None))


async def weather_service_dep(
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(settings_dep),
) -> WeatherService:
    return WeatherService(session, settings, build_weather_provider(settings))


def styling_provider_dep(settings: Settings = Depends(settings_dep)):
    return build_styling_provider(settings)
