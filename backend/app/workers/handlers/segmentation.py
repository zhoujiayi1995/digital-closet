from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.config import get_settings
from app.core.ids import uuid7
from app.domain.categories import CATEGORY_BY_ID, PENDING_CATEGORY_ID
from app.domain.colors import COLOR_BY_KEY
from app.domain.enums import CoverStatus, ItemStatus, JobStatus, SegmentationStatus
from app.domain.temperature import infer_warmth
from app.models.item import ImageAsset, Item
from app.models.job import Job
from app.models.outfit import Outfit
from app.providers.segmentation.factory import build_segmentation_provider
from app.providers.storage.factory import build_storage_provider
from app.providers.styling.factory import build_styling_provider
from app.services.image_service import ImageService


async def process_job(ctx: dict, job_id: str) -> None:
    settings = get_settings()
    session_factory = ctx["session_factory"]
    async with session_factory() as session:
        job = await session.get(Job, UUID(job_id))
        if not job or job.status not in (JobStatus.QUEUED, JobStatus.FAILED, JobStatus.TIMEOUT):
            return
        job.status = JobStatus.PROCESSING
        job.started_at = datetime.now(UTC)
        job.attempt += 1
        await session.commit()
        try:
            if job.job_type == "segmentation":
                await run_segmentation(session, settings, job)
            elif job.job_type == "outfit_cover_render":
                await run_cover(session, settings, job)
            elif job.job_type == "attribute_recognition":
                await run_attributes(session, settings, job)
            job.status = JobStatus.SUCCEEDED
            job.progress = 100
            job.finished_at = datetime.now(UTC)
        except Exception as exc:
            job.status = JobStatus.FAILED
            job.error_code = getattr(exc, "code", "INTERNAL_ERROR")
            job.error_message = str(exc)[:500]
            job.finished_at = datetime.now(UTC)
            if job.target_type == "item" and job.target_id:
                item = await session.get(Item, job.target_id)
                if item:
                    item.status = ItemStatus.REVIEW_FAILED
                    item.segmentation_status = SegmentationStatus.FAILED
                    item.segmentation_error = job.error_code
        await session.commit()


async def run_segmentation(session, settings, job: Job) -> None:
    item = (
        await session.execute(
            select(Item).where(Item.id == job.target_id).options(selectinload(Item.original_image))
        )
    ).scalar_one()
    item.segmentation_status = SegmentationStatus.PROCESSING
    await session.flush()
    storage = build_storage_provider(settings)
    images = ImageService(settings, storage)
    original = await storage.get(item.original_image.storage_key)
    provider = ctx_provider(settings)
    result = await provider.remove_background(original)
    processed = images.crop_and_pad(result.image_bytes)
    cutout_id = uuid7()
    key = await storage.put(
        f"{item.user_id}/{cutout_id}_cutout.png",
        processed,
        "image/png",
    )
    variants = await images.generate_variants(item.user_id, cutout_id, processed)
    asset = ImageAsset(
        id=cutout_id,
        user_id=item.user_id,
        kind="cutout",
        storage_key=key,
        mime_type="image/png",
        width=result.width,
        height=result.height,
        file_size=len(processed),
        variants=variants,
        checksum=images.checksum(processed),
    )
    session.add(asset)
    primary, secondary = images.extract_colors(processed)
    item.cutout_image_id = asset.id
    item.primary_color = primary
    item.secondary_color = secondary
    item.segmentation_status = SegmentationStatus.SUCCEEDED
    item.status = ItemStatus.PENDING_REVIEW
    if not item.name or item.name == "处理中":
        cat = CATEGORY_BY_ID.get(item.category_id)
        color_name = COLOR_BY_KEY[primary].name_zh if primary and primary in COLOR_BY_KEY else ""
        item.name = f"{color_name}{cat.name_zh if cat else '单品'}"[:50]
    job.result = {
        "item_id": str(item.id),
        "status": item.status,
        "detected": {"primary_color": primary, "secondary_color": secondary},
        "foreground_ratio": result.foreground_ratio,
        "duration_ms": result.duration_ms,
        "image_urls": images.signed_urls(asset, item.user_id),
    }
    job.progress = 100


def ctx_provider(settings):
    return build_segmentation_provider(settings)


async def run_cover(session, settings, job: Job) -> None:
    outfit = (
        await session.execute(
            select(Outfit).where(Outfit.id == job.target_id).options(selectinload(Outfit.layers))
        )
    ).scalar_one()
    outfit.cover_status = CoverStatus.PROCESSING
    storage = build_storage_provider(settings)
    images = ImageService(settings, storage)
    item_ids = [l.item_id for l in outfit.layers]
    items = (
        await session.execute(
            select(Item).where(Item.id.in_(item_ids)).options(selectinload(Item.cutout_image), selectinload(Item.original_image))
        )
    ).scalars().all()
    by_id = {i.id: i for i in items}
    blobs = {}
    for iid, item in by_id.items():
        asset = item.cutout_image or item.original_image
        if asset:
            blobs[iid] = await storage.get(asset.storage_key)
    cover_bytes = await images.render_outfit_cover(outfit, by_id, blobs)
    cover_id = uuid7()
    key = f"{outfit.user_id}/covers/{cover_id}.webp"
    await storage.put(key, cover_bytes, "image/webp")
    variants = await images.generate_variants(outfit.user_id, cover_id, cover_bytes)
    asset = ImageAsset(
        id=cover_id,
        user_id=outfit.user_id,
        kind="outfit_cover",
        storage_key=key,
        mime_type="image/webp",
        width=1080,
        height=1440,
        file_size=len(cover_bytes),
        variants=variants,
    )
    session.add(asset)
    outfit.cover_image_id = asset.id
    outfit.cover_status = CoverStatus.SUCCEEDED
    job.result = {"cover_image_id": str(asset.id)}


async def run_attributes(session, settings, job: Job) -> None:
    item = (
        await session.execute(
            select(Item).where(Item.id == job.target_id).options(selectinload(Item.cutout_image))
        )
    ).scalar_one()
    if not settings.STYLING_API_KEY or not item.cutout_image:
        return
    storage = build_storage_provider(settings)
    images = ImageService(settings, storage)
    png = await storage.get(item.cutout_image.storage_key)
    jpeg = images.composite_white_jpeg(png)
    from app.domain.categories import L3_CATEGORIES

    hint = [{"code": c.code, "name_zh": c.name_zh} for c in L3_CATEGORIES if c.slot != "intimate"]
    provider = build_styling_provider(settings)
    detected = await provider.recognize_attributes(jpeg, hint)
    filled = []
    code = detected.get("category_code")
    from app.domain.categories import CATEGORY_BY_CODE

    cat = CATEGORY_BY_CODE.get(code) if code else None
    if cat and cat.level == 3:
        item.category_id = cat.id
        filled.append("category_id")
    if detected.get("material"):
        item.material = detected["material"]
        filled.append("material")
    if detected.get("warmth_level"):
        item.warmth_level = int(detected["warmth_level"])
        filled.append("warmth_level")
    elif cat:
        item.warmth_level = infer_warmth(cat.default_warmth, item.material)
    if detected.get("seasons"):
        item.seasons = detected["seasons"]
        filled.append("seasons")
    elif cat:
        item.seasons = list(cat.default_seasons)
    if detected.get("occasions"):
        item.occasions = detected["occasions"]
        filled.append("occasions")
    item.ai_filled_fields = filled
    if item.name == "处理中" or not item.name:
        color_name = COLOR_BY_KEY[item.primary_color].name_zh if item.primary_color in COLOR_BY_KEY else ""
        item.name = f"{color_name}{cat.name_zh if cat else '单品'}"[:50]
