from uuid import UUID

from fastapi import APIRouter, Depends, File, Query, UploadFile
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.db import get_session
from app.deps import current_user, image_service_dep, job_service_dep, settings_dep
from app.models.user import User
from app.services.item_service import ItemService

router = APIRouter(prefix="/items", tags=["items"])


class StatusIn(BaseModel):
    status: str


class BatchIn(BaseModel):
    item_ids: list[UUID]
    action: str
    payload: dict = {}


class RestoreIn(BaseModel):
    undo_token: UUID


def _svc(session, settings, images, jobs, user) -> ItemService:
    return ItemService(session, settings, images, jobs, user.id)


@router.post("/upload", status_code=202)
async def upload(
    files: list[UploadFile] = File(...),
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    images=Depends(image_service_dep),
    jobs=Depends(job_service_dep),
):
    blobs = []
    for f in files:
        data = await f.read()
        blobs.append((data, f.filename or "upload.jpg"))
    items = await _svc(session, settings, images, jobs, user).upload(blobs)
    return {"items": items}


@router.get("")
async def list_items(
    q: str | None = None,
    category_id: list[int] | None = Query(default=None),
    slot: list[str] | None = Query(default=None),
    color: list[str] | None = Query(default=None),
    season: list[str] | None = Query(default=None),
    occasion: list[str] | None = Query(default=None),
    brand: list[str] | None = Query(default=None),
    status: list[str] | None = Query(default=None),
    warmth_level: list[int] | None = Query(default=None),
    warmth_min: int | None = None,
    warmth_max: int | None = None,
    never_worn: bool | None = None,
    sort: str = "-created_at",
    cursor: str | None = None,
    limit: int = 30,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    images=Depends(image_service_dep),
    jobs=Depends(job_service_dep),
):
    return await _svc(session, settings, images, jobs, user).list_items(
        {
            "q": q,
            "category_ids": category_id,
            "slots": slot,
            "colors": color,
            "seasons": season,
            "occasions": occasion,
            "brands": brand,
            "status": status,
            "warmth_levels": warmth_level,
            "warmth_min": warmth_min,
            "warmth_max": warmth_max,
            "never_worn": never_worn,
            "sort": sort,
            "cursor": cursor,
            "limit": min(limit, 100),
        }
    )


@router.get("/facets")
async def facets(
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    images=Depends(image_service_dep),
    jobs=Depends(job_service_dep),
):
    return await _svc(session, settings, images, jobs, user).facets()


@router.get("/{item_id}")
async def get_item(
    item_id: UUID,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    images=Depends(image_service_dep),
    jobs=Depends(job_service_dep),
):
    return await _svc(session, settings, images, jobs, user).get(item_id)


@router.post("")
async def create_item(
    body: dict,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    images=Depends(image_service_dep),
    jobs=Depends(job_service_dep),
):
    return await _svc(session, settings, images, jobs, user).create_manual(body)


@router.patch("/{item_id}")
async def patch_item(
    item_id: UUID,
    body: dict,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    images=Depends(image_service_dep),
    jobs=Depends(job_service_dep),
):
    return await _svc(session, settings, images, jobs, user).patch(item_id, body)


@router.patch("/{item_id}/status")
async def patch_status(
    item_id: UUID,
    body: StatusIn,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    images=Depends(image_service_dep),
    jobs=Depends(job_service_dep),
):
    return await _svc(session, settings, images, jobs, user).change_status(item_id, body.status)


@router.post("/{item_id}/resegment", status_code=202)
async def resegment(
    item_id: UUID,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    images=Depends(image_service_dep),
    jobs=Depends(job_service_dep),
):
    return await _svc(session, settings, images, jobs, user).resegment(item_id)


@router.post("/{item_id}/skip-segmentation")
async def skip_seg(
    item_id: UUID,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    images=Depends(image_service_dep),
    jobs=Depends(job_service_dep),
):
    return await _svc(session, settings, images, jobs, user).skip_segmentation(item_id)


@router.delete("/{item_id}")
async def delete_item(
    item_id: UUID,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    images=Depends(image_service_dep),
    jobs=Depends(job_service_dep),
):
    return await _svc(session, settings, images, jobs, user).soft_delete(item_id)


@router.post("/{item_id}/restore")
async def restore_item(
    item_id: UUID,
    body: RestoreIn,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    images=Depends(image_service_dep),
    jobs=Depends(job_service_dep),
):
    return await _svc(session, settings, images, jobs, user).restore(item_id, body.undo_token)


@router.post("/batch")
async def batch(
    body: BatchIn,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
    images=Depends(image_service_dep),
    jobs=Depends(job_service_dep),
):
    return await _svc(session, settings, images, jobs, user).batch(body.item_ids, body.action, body.payload)
