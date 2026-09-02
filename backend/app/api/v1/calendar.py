from datetime import date

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.deps import current_user, settings_dep, weather_service_dep
from app.models.user import User
from app.services.wear_log_service import WearLogService

router = APIRouter(tags=["calendar"])


@router.get("/calendar")
async def calendar(
    start_date: date = Query(...),
    end_date: date = Query(...),
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    weather=Depends(weather_service_dep),
):
    return await WearLogService(session, settings, weather, user.id).calendar(start_date, end_date)
