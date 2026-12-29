from datetime import date as date_type
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.deps import current_user, settings_dep, weather_service_dep
from app.models.user import User
from app.services.wear_log_service import WearLogService

router = APIRouter(prefix="/wear-logs", tags=["wear-logs"])


@router.post("", status_code=201)
async def create_log(
    body: dict,
    force: bool = False,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    weather=Depends(weather_service_dep),
):
    return await WearLogService(session, settings, weather, user.id).create(body, force=force)


@router.post("/{log_id}/confirm")
async def confirm_log(
    log_id: UUID,
    force: bool = False,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    weather=Depends(weather_service_dep),
):
    return await WearLogService(session, settings, weather, user.id).confirm(log_id, force=force)


@router.patch("/{log_id}")
async def update_log(
    log_id: UUID,
    body: dict,
    force: bool = False,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    weather=Depends(weather_service_dep),
):
    return await WearLogService(session, settings, weather, user.id).update(log_id, body, force=force)


@router.delete("/{log_id}")
async def delete_log(
    log_id: UUID,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    weather=Depends(weather_service_dep),
):
    return await WearLogService(session, settings, weather, user.id).delete(log_id)


@router.get("/suggestions")
async def suggestions(
    date: date_type | None = None,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    weather=Depends(weather_service_dep),
):
    return await WearLogService(session, settings, weather, user.id).suggestions(date)
