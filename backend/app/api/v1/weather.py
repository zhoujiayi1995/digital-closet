from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from redis.asyncio import Redis

from app.core.errors import AppError
from app.core.rate_limit import RateLimiter
from app.deps import current_user, redis_dep, weather_service_dep
from app.models.user import User
from app.services.weather_service import WeatherService

router = APIRouter(prefix="/weather", tags=["weather"])


@router.get("/geocode")
async def geocode(
    q: Annotated[str, Query(min_length=1, max_length=100, pattern=r"\S")],
    user: Annotated[User, Depends(current_user)],
    redis: Annotated[Redis, Depends(redis_dep)],
    weather: Annotated[WeatherService, Depends(weather_service_dep)],
    limit: Annotated[int, Query(ge=1, le=10)] = 5,
):
    allowed, _ = await RateLimiter(redis).hit(f"geocode:{user.id}", 30, 60)
    if not allowed:
        raise AppError("RATE_LIMITED", "城市查询过于频繁，请稍后再试", 429)
    return await weather.geocode(q.strip(), limit)


@router.get("/current")
async def current(
    latitude: float | None = None,
    longitude: float | None = None,
    user: User = Depends(current_user),
    weather=Depends(weather_service_dep),
):
    return await weather.current(latitude, longitude, user.id)


@router.get("/forecast")
async def forecast(
    latitude: float | None = None,
    longitude: float | None = None,
    days: int = Query(default=7, ge=1, le=16),
    user: User = Depends(current_user),
    weather=Depends(weather_service_dep),
):
    return await weather.forecast(latitude, longitude, user.id, days)


@router.get("/archive")
async def archive(
    latitude: float,
    longitude: float,
    start_date: date,
    end_date: date,
    user: User = Depends(current_user),
    weather=Depends(weather_service_dep),
):
    return await weather.archive(latitude, longitude, start_date, end_date)
