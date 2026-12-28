from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.deps import current_user, image_service_dep, job_service_dep, redis_dep, settings_dep
from app.models.user import User
from app.services.outfit_render_service import OutfitRenderService
from app.services.outfit_service import OutfitService

router = APIRouter(prefix="/outfits", tags=["outfits"])


@router.post("", status_code=201)
async def create_outfit(
    body: dict,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    jobs=Depends(job_service_dep),
    redis=Depends(redis_dep),
):
    return await OutfitService(session, settings, jobs, user.id, redis=redis).create(body)


@router.get("")
async def list_outfits(
    q: str | None = None,
    occasion: list[str] | None = Query(default=None),
    season: list[str] | None = Query(default=None),
    sort: str = "-created_at",
    cursor: str | None = None,
    limit: int = 30,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    jobs=Depends(job_service_dep),
):
    return await OutfitService(session, settings, jobs, user.id).list_outfits(
        {"q": q, "occasion": occasion, "season": season, "sort": sort, "cursor": cursor, "limit": limit}
    )


@router.get("/next-default-name")
async def next_default_outfit_name(
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    jobs=Depends(job_service_dep),
):
    name = await OutfitService(session, settings, jobs, user.id).next_default_name()
    return {"name": name}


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


@router.post("/{outfit_id}/ai-render", status_code=202)
async def create_outfit_ai_render(
    outfit_id: UUID,
    body: dict,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    jobs=Depends(job_service_dep),
    redis=Depends(redis_dep),
):
    return await OutfitRenderService(session, settings, jobs, user.id, redis=redis).create_render(outfit_id, body)


@router.get("/{outfit_id}/ai-renders")
async def list_outfit_ai_renders(
    outfit_id: UUID,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    jobs=Depends(job_service_dep),
):
    return await OutfitRenderService(session, settings, jobs, user.id).list_renders(outfit_id)


@router.patch("/{outfit_id}/cover-mode")
async def patch_outfit_cover_mode(
    outfit_id: UUID,
    body: dict,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    jobs=Depends(job_service_dep),
):
    return await OutfitRenderService(session, settings, jobs, user.id).set_cover_mode(outfit_id, body)


@router.delete("/{outfit_id}/ai-renders/{render_id}")
async def delete_outfit_ai_render(
    outfit_id: UUID,
    render_id: UUID,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    jobs=Depends(job_service_dep),
    images=Depends(image_service_dep),
):
    return await OutfitRenderService(session, settings, jobs, user.id, images=images).delete_render(outfit_id, render_id)
