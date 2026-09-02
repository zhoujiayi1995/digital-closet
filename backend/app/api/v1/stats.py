from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.deps import current_user, settings_dep
from app.models.user import User
from app.services.stats_service import StatsService

router = APIRouter(prefix="/stats", tags=["stats"])


@router.get("/overview")
async def overview(
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
):
    return await StatsService(session, settings, user.id).overview()


@router.get("/distribution")
async def distribution(
    dimension: str = Query("category"),
    level: int = 1,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
):
    return await StatsService(session, settings, user.id).distribution(dimension, level)


@router.get("/items")
async def items(
    type: str = Query("never_worn"),
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
):
    return await StatsService(session, settings, user.id).items(type)


@router.get("/temperature")
async def temperature(
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
):
    return await StatsService(session, settings, user.id).temperature()


@router.get("/sustainability")
async def sustainability(
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
):
    return await StatsService(session, settings, user.id).sustainability()
