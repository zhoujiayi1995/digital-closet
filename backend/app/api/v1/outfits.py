from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.deps import current_user, job_service_dep, settings_dep
from app.models.user import User
from app.services.outfit_service import OutfitService

router = APIRouter(prefix="/outfits", tags=["outfits"])


@router.post("", status_code=201)
async def create_outfit(
    body: dict,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    jobs=Depends(job_service_dep),
):
    return await OutfitService(session, settings, jobs, user.id).create(body)


@router.get("")
async def list_outfits(
    occasion: list[str] | None = None,
    season: list[str] | None = None,
    sort: str = "-created_at",
    cursor: str | None = None,
    limit: int = 30,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    jobs=Depends(job_service_dep),
):
    return await OutfitService(session, settings, jobs, user.id).list_outfits(
        {"occasion": occasion, "season": season, "sort": sort, "cursor": cursor, "limit": limit}
    )


@router.get("/{outfit_id}")
async def get_outfit(
    outfit_id: UUID,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    jobs=Depends(job_service_dep),
):
    return await OutfitService(session, settings, jobs, user.id).detail(outfit_id)


@router.put("/{outfit_id}")
async def put_outfit(
    outfit_id: UUID,
    body: dict,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    jobs=Depends(job_service_dep),
):
    return await OutfitService(session, settings, jobs, user.id).replace(outfit_id, body)


@router.patch("/{outfit_id}")
async def patch_outfit(
    outfit_id: UUID,
    body: dict,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    jobs=Depends(job_service_dep),
):
    return await OutfitService(session, settings, jobs, user.id).patch_meta(outfit_id, body)


@router.delete("/{outfit_id}")
async def delete_outfit(
    outfit_id: UUID,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    jobs=Depends(job_service_dep),
):
    return await OutfitService(session, settings, jobs, user.id).delete(outfit_id)


@router.post("/{outfit_id}/duplicate")
async def duplicate_outfit(
    outfit_id: UUID,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    jobs=Depends(job_service_dep),
):
    return await OutfitService(session, settings, jobs, user.id).duplicate(outfit_id)
