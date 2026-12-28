import time
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import NotFound, Unauthorized
from app.core.security import verify_image_signature
from app.db import get_session
from app.deps import settings_dep
from app.domain.enums import ImageKind
from app.models.item import ImageAsset, Item
from app.providers.storage.factory import build_storage_provider

router = APIRouter(prefix="/images", tags=["images"])


@router.get("/{image_id}/original")
async def original(
    image_id: UUID,
    sig: str = Query(...),
    exp: int = Query(...),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
):
    return await _serve(image_id, "original", sig, exp, session, settings)


@router.get("/{image_id}/{size}.webp")
async def derivative(
    image_id: UUID,
    size: str,
    sig: str = Query(...),
    exp: int = Query(...),
    session: AsyncSession = Depends(get_session),
    settings=Depends(settings_dep),
):
    return await _serve(image_id, size, sig, exp, session, settings)


async def _serve(image_id: UUID, size: str, sig: str, exp: int, session, settings):
    asset = await session.get(ImageAsset, image_id)
    if not asset or asset.deleted_at is not None:
        raise NotFound("ITEM_NOT_FOUND", "图片不存在")
    if not verify_image_signature(settings, image_id, size, asset.user_id, sig, exp):
        raise Unauthorized("UNAUTHORIZED", "图片链接已失效")
    item_image = asset.kind in (ImageKind.ORIGINAL, ImageKind.CUTOUT)
    if item_image:
        # Soft deletion keeps the asset for undo, but must stop serving it.
        ref = Item.original_image_id if asset.kind == ImageKind.ORIGINAL else Item.cutout_image_id
        active = await session.scalar(
            select(Item.id).where(
                ref == asset.id, Item.user_id == asset.user_id, Item.deleted_at.is_(None)
            ).limit(1)
        )
        if not active:
            raise NotFound("ITEM_NOT_FOUND", "图片不存在")
    storage = build_storage_provider(settings)
    if size == "original":
        data = await storage.get(asset.storage_key)
        media = asset.mime_type
    else:
        variant = (asset.variants or {}).get(size)
        if not variant:
            raise NotFound("ITEM_NOT_FOUND", "该尺寸不存在")
        data = await storage.get(variant["key"])
        media = "image/webp"
    cache = "private, no-store"
    if item_image:
        ttl = max(0, min(settings.IMAGE_CACHE_MAX_AGE, exp - int(time.time())))
        cache = f"private, max-age={ttl}, must-revalidate"
    return Response(content=data, media_type=media, headers={"Cache-Control": cache})
