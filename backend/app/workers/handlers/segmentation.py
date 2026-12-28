from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from uuid import UUID

import structlog
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import selectinload

from app.config import get_settings
from app.core.ids import uuid7
from app.domain.categories import (
    CATEGORY_BY_ID,
    PENDING_CATEGORY_ID,
)
from app.domain.colors import COLOR_BY_KEY
from app.domain.enums import (
    MATERIAL_LABELS,
    OCCASION_LABELS,
    SEASON_LABELS,
    STYLE_LABELS,
    CoverStatus,
    ItemStatus,
    JobStatus,
    JobType,
    SegmentationStatus,
)
from app.domain.recognition import (
    categories_hint_for_gender,
    normalize_enum_key,
    recognition_dictionaries,
    resolve_category,
    resolve_color_key,
)
from app.domain.temperature import infer_warmth
from app.models.ai import AISuggestion
from app.models.item import ImageAsset, Item, ItemTag, Tag
from app.models.job import Job
from app.models.outfit import Outfit, OutfitRender
from app.models.user import UserProfile
from app.providers.segmentation.base import SegmentationProvider
from app.providers.segmentation.factory import build_segmentation_provider
from app.providers.segmentation.rembg_local import PassthroughProvider
from app.providers.storage.factory import build_storage_provider
from app.providers.styling.factory import build_styling_provider
from app.services.ai_preferences import ai_enabled, require_ai
from app.services.image_service import ImageService
from app.services.job_service import (
    DISPATCH_INTERVAL,
    JOB_TIMEOUT,
    MAX_QUEUE_AGE,
    STALE_AFTER,
    JobService,
    publish_job,
)

logger = structlog.get_logger(__name__)


async def _set_progress(session, job: Job | None, progress: int) -> None:
    if job is None:
        return
    job.progress = max(0, min(100, int(progress)))
    commit = getattr(session, "commit", None)
    if commit is not None:
        await commit()


async def _fail_job(session, job: Job, code: str, message: str, *, timeout: bool = False) -> None:
    job.status = JobStatus.TIMEOUT if timeout else JobStatus.FAILED
    job.error_code = code[:48]
    job.error_message = message[:500]
    job.finished_at = datetime.now(UTC)
    if not job.target_id:
        return
    if job.job_type == JobType.SEGMENTATION:
        item = await session.get(Item, job.target_id, with_for_update=True, populate_existing=True)
        if item and not item.deleted_at and item.segmentation_status in (
            SegmentationStatus.PENDING, SegmentationStatus.PROCESSING,
        ):
            item.status = ItemStatus.REVIEW_FAILED
            item.segmentation_status = SegmentationStatus.FAILED
            item.segmentation_error = job.error_code
    elif job.job_type == JobType.OUTFIT_COVER_RENDER:
        outfit = await session.get(Outfit, job.target_id, with_for_update=True)
        if outfit and outfit.cover_status in (CoverStatus.PENDING, CoverStatus.PROCESSING):
            newer = await session.scalar(select(Job.id).where(
                Job.target_id == job.target_id, Job.job_type == job.job_type,
                Job.created_at > job.created_at,
            ).limit(1))
            if not newer:
                outfit.cover_status = CoverStatus.FAILED
    elif job.job_type == JobType.OUTFIT_AI_RENDER:
        try:
            render_id = UUID(str(job.payload.get("render_id")))
        except (AttributeError, ValueError):
            logger.warning("invalid_render_payload", job_id=str(job.id))
            return
        render = await session.get(OutfitRender, render_id)
        if render and render.outfit_id == job.target_id and render.status != "succeeded":
            render.status = "failed"
            render.error_code = job.error_code
            render.error_message = job.error_message[:300]
    elif job.job_type == JobType.AI_STYLING:
        suggestion = await session.get(AISuggestion, job.target_id)
        if suggestion and suggestion.status == "succeeded":
            # A crash between persisting the recommendation and finishing the job.
            job.status, job.progress = JobStatus.SUCCEEDED, 100
            job.error_code = job.error_message = None
            job.result = {"suggestion_id": str(job.target_id)}
        elif suggestion:
            suggestion.status = "failed"
            suggestion.error_code = job.error_code


async def recover_jobs(ctx: dict) -> None:
    """Reconcile the durable job table without reissuing uncertain paid calls."""
    now = datetime.now(UTC)
    pending = []
    async with ctx["session_factory"]() as session:
        for state, due in [
            (JobStatus.PROCESSING, (Job.started_at.is_(None) | (Job.started_at < now - STALE_AFTER))),
            (JobStatus.QUEUED, (Job.next_dispatch_at.is_(None) | (Job.next_dispatch_at <= now))),
        ]:
            rows = await session.scalars(
                select(Job).where(Job.status == state, due)
                .order_by(Job.next_dispatch_at.asc().nulls_first(), Job.created_at)
                .limit(100).with_for_update(skip_locked=True)
            )
            for job in rows:
                if state == JobStatus.PROCESSING or now - job.created_at >= MAX_QUEUE_AGE:
                    await _fail_job(session, job, "TIMEOUT", "后台任务超时，请重试", timeout=True)
                    logger.warning("job_recovered", job_id=str(job.id), previous=state, status=job.status)
                else:
                    job.next_dispatch_at = now + DISPATCH_INTERVAL
                    pending.append(job)
        await session.commit()
    for job in pending:
        await publish_job(ctx["arq"], job)


async def process_job(ctx: dict, job_id: str) -> bool:
    settings = get_settings()
    async with ctx["session_factory"]() as session:
        job = await session.get(Job, UUID(job_id), with_for_update=True)
        if not job or job.status != JobStatus.QUEUED:
            return False
        delivery = ctx.get("job_id", "")
        if delivery.startswith("job:") and delivery != f"job:{job.id}:{job.attempt}":
            return False
        if datetime.now(UTC) - job.created_at >= MAX_QUEUE_AGE:
            await _fail_job(session, job, "TIMEOUT", "后台任务排队超时，请重试", timeout=True)
            await session.commit()
            return False
        if job.attempt >= job.max_attempts:
            await _fail_job(session, job, "ATTEMPTS_EXHAUSTED", "已达到任务重试上限")
            await session.commit()
            return False
        job.status = JobStatus.PROCESSING
        job.progress = 5
        job.started_at = datetime.now(UTC)
        job.next_dispatch_at = None
        job.error_code = job.error_message = None
        job.attempt += 1
        attempt = job.attempt
        await session.commit()
        followup = None
        try:
            async with asyncio.timeout(JOB_TIMEOUT - 5):
                if job.job_type == JobType.SEGMENTATION:
                    followup = await run_segmentation(session, settings, job, ctx)
                elif job.job_type == JobType.OUTFIT_COVER_RENDER:
                    await run_cover(session, settings, job, ctx)
                elif job.job_type == JobType.ATTRIBUTE_RECOGNITION:
                    await run_attributes(session, settings, job, ctx)
                elif job.job_type == JobType.OUTFIT_AI_RENDER:
                    from app.workers.handlers.outfit_ai_render import run_outfit_ai_render

                    await run_outfit_ai_render(session, settings, job, ctx)
                elif job.job_type == JobType.AI_STYLING:
                    from app.workers.handlers.ai_styling import run_ai_styling

                    await run_ai_styling(session, settings, job, ctx)
                else:
                    raise ValueError("未知任务类型")
            job.status = JobStatus.SUCCEEDED
            job.progress = 100
            job.finished_at = datetime.now(UTC)
            await session.commit()
        except (Exception, asyncio.CancelledError) as exc:
            await session.rollback()
            job = await session.get(Job, UUID(job_id), with_for_update=True, populate_existing=True)
            if not job or job.status != JobStatus.PROCESSING or job.attempt != attempt:
                if isinstance(exc, asyncio.CancelledError):
                    raise
                return False
            logger.exception("worker_job_failed", job_id=job_id, job_type=job.job_type, attempt=attempt)
            timeout = isinstance(exc, (TimeoutError, asyncio.CancelledError)) or getattr(exc, "code", None) in (
                "IMAGE_GEN_TIMEOUT", "SEGMENTATION_TIMEOUT",
            )
            if (
                job.job_type == JobType.OUTFIT_COVER_RENDER
                and isinstance(exc, OSError)
                and not timeout
                and attempt < job.max_attempts
            ):
                # Only retry local rendering. A remote model may already have billed this call.
                job.status = JobStatus.QUEUED
                job.next_dispatch_at = datetime.now(UTC) + timedelta(seconds=min(60, 5 * 2 ** attempt))
                job.started_at = None
                job.progress = 0
            else:
                code = getattr(exc, "code", None) or ("TIMEOUT" if timeout else "INTERNAL_ERROR")
                message = "后台任务超时，请稍后重试" if timeout else "后台任务处理失败，请重试"
                if isinstance(exc, SQLAlchemyError):
                    message = "保存处理结果失败，请重试"
                elif getattr(exc, "code", None) and str(exc).strip():
                    message = str(exc).strip()
                await _fail_job(session, job, str(code), message, timeout=timeout)
            await session.commit()
            if isinstance(exc, asyncio.CancelledError):
                raise
        else:
            if followup and ctx.get("arq") is not None:
                await publish_job(ctx["arq"], followup)
        return True


async def run_segmentation(session, settings, job: Job, ctx: dict | None = None) -> Job | None:
    item = (
        await session.execute(
            select(Item).where(Item.id == job.target_id).options(selectinload(Item.original_image))
        )
    ).scalar_one()
    if item.deleted_at or item.segmentation_status == SegmentationStatus.SKIPPED:
        job.result = {"skipped": True, "reason": "item_changed"}
        return None
    before = (item.primary_color, item.secondary_color)
    item.segmentation_status = SegmentationStatus.PROCESSING
    await session.flush()

    storage = (ctx or {}).get("storage_provider") or build_storage_provider(settings)
    images = ImageService(settings, storage)
    original = await storage.get(item.original_image.storage_key)
    allow_cloud = (job.payload or {}).get("allow_cloud") is True and await ai_enabled(session, item.user_id)
    if settings.effective_segmentation_provider == "image_gen" and not allow_cloud:
        provider: SegmentationProvider = PassthroughProvider()
    else:
        provider = (ctx or {}).get("segmentation_provider") or build_segmentation_provider(settings)
    await _set_progress(session, job, 30)

    result = await asyncio.wait_for(
        provider.remove_background(original),
        timeout=float(settings.SEGMENTATION_TIMEOUT),
    )
    await _set_progress(session, job, 75)
    processed, crop_w, crop_h = images.crop_and_pad_with_size(result.image_bytes)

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
        width=crop_w,
        height=crop_h,
        file_size=len(processed),
        variants=variants,
        checksum=images.checksum(processed),
    )
    primary, secondary = images.extract_colors(result.image_bytes)
    await session.refresh(item, with_for_update=True)
    if item.deleted_at or item.segmentation_status != SegmentationStatus.PROCESSING:
        await images.delete_asset_files(asset)
        job.result = {"skipped": True, "reason": "item_changed"}
        return None
    session.add(asset)
    item.cutout_image_id = asset.id
    if (item.primary_color, item.secondary_color) == before:
        item.primary_color = primary
        item.secondary_color = secondary
    item.segmentation_status = SegmentationStatus.SUCCEEDED
    item.segmentation_error = None
    item.status = ItemStatus.ACTIVE
    if _is_auto_name(item):
        item.name = _compose_auto_name(item.primary_color, item.category_id)
    await session.flush()

    attribute_job_id: str | None = None
    followup = None
    if allow_cloud and settings.ATTRIBUTE_RECOGNITION_ENABLED and settings.effective_vision_api_key:
        jobs = JobService(session, settings)
        existing = await jobs.find_active(item.user_id, JobType.ATTRIBUTE_RECOGNITION, item.id)
        if existing:
            attribute_job_id = str(existing.id)
        else:
            followup = await jobs.stage(
                user_id=item.user_id,
                job_type=JobType.ATTRIBUTE_RECOGNITION,
                target_type="item",
                target_id=item.id,
                payload={"item_id": str(item.id), "trigger": "post_segmentation"},
            )
            attribute_job_id = str(followup.id)

    job.result = {
        "item_id": str(item.id),
        "status": item.status,
        "detected": {"primary_color": primary, "secondary_color": secondary},
        "foreground_ratio": round(result.foreground_ratio, 4),
        "suspicious": result.foreground_ratio < 0.05,
        "model_name": result.model_name,
        "duration_ms": result.duration_ms,
        "image_urls": images.signed_urls(asset, item.user_id),
        "attribute_job_id": attribute_job_id,
    }
    job.progress = 100
    return followup


async def run_cover(session, settings, job: Job, ctx: dict | None = None) -> None:
    outfit = (
        await session.execute(
            select(Outfit).where(Outfit.id == job.target_id).with_for_update().options(selectinload(Outfit.layers))
        )
    ).scalar_one()
    if outfit.deleted_at or outfit.cover_status == CoverStatus.SUCCEEDED:
        job.result = {"skipped": True, "reason": "outfit_changed"}
        return
    outfit.cover_status = CoverStatus.PROCESSING
    storage = (ctx or {}).get("storage_provider") or build_storage_provider(settings)
    images = ImageService(settings, storage)
    item_ids = [l.item_id for l in outfit.layers]
    items = (
        (
            await session.execute(
                select(Item)
                .where(Item.id.in_(item_ids), Item.deleted_at.is_(None))
                .options(selectinload(Item.cutout_image), selectinload(Item.original_image))
            )
        ).scalars().all()
        if item_ids
        else []
    )
    by_id = {i.id: i for i in items}
    blobs = {}
    for iid, item in by_id.items():
        asset = item.cutout_image or item.original_image
        if asset:
            blobs[iid] = await storage.get(asset.storage_key)
    cover_id = uuid7()
    key, file_size, variants = await images.store_outfit_cover_variants(
        outfit.user_id, cover_id, outfit, by_id, blobs
    )
    asset = ImageAsset(
        id=cover_id,
        user_id=outfit.user_id,
        kind="outfit_cover",
        storage_key=key,
        mime_type="image/webp",
        width=1080,
        height=1440,
        file_size=file_size,
        variants=variants,
    )
    session.add(asset)
    outfit.cover_image_id = asset.id
    outfit.cover_status = CoverStatus.SUCCEEDED
    job.result = {"cover_image_id": str(asset.id)}


async def run_attributes(session, settings, job: Job, ctx: dict | None = None) -> None:
    item = (
        await session.execute(
            select(Item)
            .where(Item.id == job.target_id)
            .options(
                selectinload(Item.cutout_image),
                selectinload(Item.original_image),
                selectinload(Item.tags),
            )
        )
    ).scalar_one()

    if not settings.ATTRIBUTE_RECOGNITION_ENABLED or not settings.effective_vision_api_key:
        job.result = {"skipped": True, "reason": "disabled_or_missing_key"}
        return

    queued_version = (job.payload or {}).get("item_updated_at")
    if item.deleted_at or (queued_version and queued_version != item.updated_at.isoformat()):
        job.result = {"skipped": True, "reason": "item_changed"}
        return
    await require_ai(session, item.user_id)
    source_asset = item.cutout_image or item.original_image
    if not source_asset:
        job.result = {"skipped": True, "reason": "no_image"}
        return

    storage = (ctx or {}).get("storage_provider") or build_storage_provider(settings)
    images = ImageService(settings, storage)
    raw = await storage.get(source_asset.storage_key)
    jpeg = images.composite_white_jpeg(raw, size=600)

    profile = await session.get(UserProfile, item.user_id)
    gender = profile.gender_preference if profile else "neutral"
    hint = categories_hint_for_gender(gender)
    dictionaries = recognition_dictionaries()

    fields = (
        "name", "category_id", "material", "warmth_level", "seasons",
        "occasions", "primary_color", "secondary_color",
    )
    before = {key: getattr(item, key) for key in fields}
    provider = (ctx or {}).get("styling_provider") or build_styling_provider(settings)
    await _set_progress(session, job, 30)
    detected = await asyncio.wait_for(
        provider.recognize_attributes(jpeg, hint, dictionaries=dictionaries),
        timeout=float(settings.STYLING_TIMEOUT),
    )
    await _set_progress(session, job, 80)

    # Lock only while merging results. The model call may take tens of seconds.
    await session.refresh(
        item,
        attribute_names=[
            *fields, "tags", "ai_filled_fields", "deleted_at", "cutout_image_id", "original_image_id",
        ],
        with_for_update=True,
    )
    if item.deleted_at or (item.cutout_image_id or item.original_image_id) != source_asset.id:
        job.result = {"skipped": True, "reason": "source_changed"}
        return
    automatic = (job.payload or {}).get("trigger") == "post_segmentation"
    protected = {key for key in fields if getattr(item, key) != before[key]}
    if automatic:
        # Preserve manual input even if the job waited in the queue before starting.
        for key in fields:
            if key == "category_id" and item.category_id == PENDING_CATEGORY_ID:
                continue
            if key == "name" and _is_auto_name(item):
                continue
            if getattr(item, key) and key not in item.ai_filled_fields:
                protected.add(key)

    try:
        confidence = float(detected.get("confidence", 0.8))
    except (TypeError, ValueError):
        confidence = 0.8
    high_conf = confidence >= 0.6

    was_auto_name = "name" not in protected and _is_auto_name(item)
    filled: list[str] = list(item.ai_filled_fields or [])

    cat = resolve_category(detected.get("category_code"))
    if "category_id" in protected:
        cat = CATEGORY_BY_ID.get(item.category_id)
    elif cat and cat.level == 3 and cat.id != PENDING_CATEGORY_ID:
        item.category_id = cat.id
        filled.append("category_id")

    # Color: trust deterministic KMeans extraction first; fallback to VLM only when missing
    if "primary_color" not in protected and not item.primary_color:
        pc = resolve_color_key(detected.get("primary_color"))
        if pc:
            item.primary_color = pc
            filled.append("primary_color")
    if "secondary_color" not in protected and not item.secondary_color and high_conf:
        sc = resolve_color_key(detected.get("secondary_color"))
        if sc and sc != item.primary_color:
            item.secondary_color = sc
            filled.append("secondary_color")

    if high_conf:
        mat = _resolve_dict_key(detected.get("material"), MATERIAL_LABELS)
        if mat and "material" not in protected:
            item.material = mat
            filled.append("material")

        wl = detected.get("warmth_level")
        valid_wl: int | None = None
        try:
            parsed_wl = int(wl) if wl is not None else None
            if parsed_wl is not None and 1 <= parsed_wl <= 5:
                valid_wl = parsed_wl
        except (TypeError, ValueError):
            valid_wl = None

        if valid_wl is None and cat:
            valid_wl = infer_warmth(cat.default_warmth, item.material)
        if "warmth_level" not in protected and valid_wl is not None:
            item.warmth_level = valid_wl
            filled.append("warmth_level")

        raw_seasons = detected.get("seasons") or []
        valid_seasons = [k for s in raw_seasons if (k := _resolve_dict_key(s, SEASON_LABELS))]
        seasons = valid_seasons or (cat.default_seasons if cat else [])
        if "seasons" not in protected and seasons:
            item.seasons = list(dict.fromkeys(seasons))
            filled.append("seasons")

        raw_occasions = detected.get("occasions") or []
        valid_occasions = [k for o in raw_occasions if (k := _resolve_dict_key(o, OCCASION_LABELS))]
        if valid_occasions and "occasions" not in protected:
            item.occasions = list(dict.fromkeys(valid_occasions))[:4]
            filled.append("occasions")

        raw_styles = detected.get("style_tags") or []
        valid_style_names = [
            STYLE_LABELS[k] for s in raw_styles if (k := _resolve_dict_key(s, STYLE_LABELS))
        ][:3]
        if valid_style_names and not item.tags:
            # Use the same lock order even if two model responses list tags in reverse.
            for tag_name in sorted(set(valid_style_names)):
                stmt = (
                    insert(Tag)
                    .values(id=uuid7(), user_id=item.user_id, name=tag_name, usage_count=1)
                    .on_conflict_do_update(
                        index_elements=[Tag.user_id, Tag.name],
                        set_={"usage_count": Tag.usage_count + 1},
                    )
                    .returning(Tag.id)
                )
                tag_id = (await session.execute(stmt)).scalar_one()
                session.add(ItemTag(item_id=item.id, tag_id=tag_id))
            filled.append("tags")
    elif cat:
        # Even at lower confidence, provide sensible category defaults for warmth/seasons
        if "warmth_level" not in protected and item.warmth_level is None:
            item.warmth_level = infer_warmth(cat.default_warmth, item.material)
        if "seasons" not in protected and not item.seasons and cat.default_seasons:
            item.seasons = list(cat.default_seasons)

    item.ai_filled_fields = list(dict.fromkeys(filled))

    if was_auto_name:
        item.name = _compose_auto_name(item.primary_color, item.category_id)

    job.result = {
        "item_id": str(item.id),
        "confidence": round(confidence, 3),
        "filled_fields": item.ai_filled_fields,
        "category_code": cat.code if cat else None,
        "material": item.material,
        "warmth_level": item.warmth_level,
        "seasons": item.seasons,
        "occasions": item.occasions,
    }


def _compose_auto_name(primary_color: str | None, category_id: int) -> str:
    cat = CATEGORY_BY_ID.get(category_id)
    color_name = COLOR_BY_KEY[primary_color].name_zh if primary_color and primary_color in COLOR_BY_KEY else ""
    cat_label = "单品" if (not cat or cat.id == PENDING_CATEGORY_ID) else cat.name_zh
    return f"{color_name}{cat_label}"[:50]


def _is_auto_name(item: Item) -> bool:
    name = (item.name or "").strip()
    if not name or name == "处理中" or name.endswith("待确认品类") or name.endswith("单品"):
        return True
    cat = CATEGORY_BY_ID.get(item.category_id)
    if cat and name == _compose_auto_name(item.primary_color, cat.id):
        return True
    return False


def _resolve_dict_key(val, mapping: dict[str, str]) -> str | None:
    key = normalize_enum_key(val)
    if not key:
        return None
    if key in mapping:
        return key
    for k, zh in mapping.items():
        if zh == key or key.rstrip("色") == zh.rstrip("色"):
            return k
    return None
