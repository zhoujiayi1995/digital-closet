from datetime import date as date_type
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.db import get_session
from app.deps import current_user, job_service_dep, redis_dep, settings_dep, weather_service_dep
from app.models.user import User
from app.providers.styling.factory import build_styling_provider
from app.schemas.styling import FeedbackIn
from app.services.styling_service import StylingService

router = APIRouter(prefix="/styling", tags=["styling"])


def _svc(session, settings, jobs, weather, user, redis=None) -> StylingService:
    return StylingService(session, settings, build_styling_provider(settings), weather, jobs, user.id, redis=redis)


@router.post("/suggest", status_code=202)
async def suggest(
    body: dict,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    jobs=Depends(job_service_dep),
    weather=Depends(weather_service_dep),
    redis=Depends(redis_dep),
):
    try:
        return await _svc(session, settings, jobs, weather, user, redis=redis).suggest(body)
    except AppError:
        raise


@router.get("/today")
async def today(
    date: date_type | None = None,
    occasion: str | None = None,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    jobs=Depends(job_service_dep),
    weather=Depends(weather_service_dep),
):
    return await _svc(session, settings, jobs, weather, user).today(date or date_type.today(), occasion)


@router.get("/suggestions/{suggestion_id}")
async def get_suggestion(
    suggestion_id: UUID,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    jobs=Depends(job_service_dep),
    weather=Depends(weather_service_dep),
):
    return await _svc(session, settings, jobs, weather, user).get(suggestion_id)


@router.post("/suggestions/{suggestion_id}/outfits/{outfit_id}/adopt")
async def adopt(
    suggestion_id: UUID,
    outfit_id: UUID,
    body: dict,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    jobs=Depends(job_service_dep),
    weather=Depends(weather_service_dep),
    redis=Depends(redis_dep),
):
    return await _svc(session, settings, jobs, weather, user, redis=redis).adopt(suggestion_id, outfit_id, body)


@router.post("/feedback")
async def feedback(
    body: FeedbackIn,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    jobs=Depends(job_service_dep),
    weather=Depends(weather_service_dep),
):
    return await _svc(session, settings, jobs, weather, user).feedback(body)
