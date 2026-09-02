from datetime import date

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.deps import current_user, weather_service_dep
from app.models.user import User

router = APIRouter(prefix="/weather", tags=["weather"])


@router.get("/geocode")
async def geocode(q: str, limit: int = 5, weather=Depends(weather_service_dep)):
    return await weather.geocode(q, limit)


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
    days: int = 7,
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
