from __future__ import annotations

import asyncio
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from uuid import UUID

from sqlalchemy import func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import Settings
from app.core.errors import AppError, Conflict, NotFound, ValidationFailed
from app.core.ids import uuid7
from app.core.pagination import decode_cursor, encode_cursor, item_cursor
from app.core.rate_limit import RateLimiter
from app.domain.brands import match_brand
from app.domain.categories import CATEGORY_BY_ID, PENDING_CATEGORY_ID
from app.domain.colors import COLOR_BY_KEY, color_payload
from app.domain.enums import (
    ALLOWED_ITEM_TRANSITIONS,
    CoverStatus,
    ItemStatus,
    JobStatus,
    JobType,
    SegmentationStatus,
)
from app.domain.similarity import MATCH_ORDER, color_distance, is_hex_color, match_level
from app.domain.image_fingerprint import match_visual_hash
from app.domain.temperature import SEASONS_BY_WARMTH, temperature_insight
from app.models.item import ImageAsset, Item, ItemTag, Tag
from app.models.outfit import Outfit, OutfitLayer, OutfitRender
from app.models.wear_log import WearLog, WearLogItem
from app.repositories.item_repo import ItemRepo
from app.services.ai_preferences import ai_enabled, require_ai
from app.services.image_service import ImageService
from app.services.job_service import JobService
from app.services.serializers import (
    category_payload,
    iso,
    resolve_outfit_cover,
    resolve_outfit_cover_urls,
    serialize_item,
)

MAX_VISUAL_HASH_BACKFILL = 100

DEFAULT_WARMTH_BY_SLOT: dict[str, int] = {
    "top": 2,
    "bottom": 2,
    "outer": 3,
    "onepiece": 2,
    "shoes": 2,
    "bag": 1,
    "accessory": 1,
    "intimate": 2,
}

DEFAULT_SEASONS_BY_SLOT: dict[str, list[str]] = {
    "top": ["spring", "autumn"],
    "bottom": ["spring", "summer", "autumn", "winter"],
    "outer": ["spring", "autumn", "winter"],
    "onepiece": ["spring", "summer", "autumn"],
    "shoes": ["spring", "summer", "autumn", "winter"],
    "bag": ["spring", "summer", "autumn", "winter"],
    "accessory": ["spring", "summer", "autumn", "winter"],
    "intimate": ["spring", "summer", "autumn", "winter"],
}


class ItemService:
    def __init__(
        self,
        session: AsyncSession,
        settings: Settings,
        image_service: ImageService,
        job_service: JobService,
        user_id: UUID,
        redis=None,
    ) -> None:
        self.session = session
        self.settings = settings
        self.images = image_service
        self.jobs = job_service
        self.user_id = user_id
        self.redis = redis
        self.repo = ItemRepo(session, user_id)

    async def _check_image_gen_quota(self, count: int = 1) -> None:
        if self.redis is None or self.settings.effective_segmentation_provider != "image_gen":
            return
        limit = self.settings.IMAGE_GEN_DAILY_LIMIT_PER_USER
        if not await RateLimiter(self.redis).reserve(f"imggen_day:{self.user_id}", count, limit, 86400):
            raise AppError(
                "RATE_LIMITED",
                f"今日 AI 图像处理剩余额度不足以处理本批照片（每日 {limit} 次）",
                429,
            )

    def _serialize_duplicate_item(self, item: Item) -> dict:
        display = item.cutout_image or item.original_image
        return {
            "id": str(item.id),
            "name": item.name,
            "status": item.status,
            "category_name": category_payload(item.category_id)["name_zh"],
            "thumb_url": (self.images.signed_urls(display, self.user_id) or {}).get("thumb"),
            "created_at": iso(item.created_at),
        }

    async def _load_active_duplicate_candidates(self, *, commit_backfill: bool) -> list[Item]:
        if not hasattr(self.session, "execute"):
            return []
        items = list(
            (
                await self.session.execute(
                    select(Item)
                    .where(
                        Item.user_id == self.user_id,
                        Item.deleted_at.is_(None),
                        Item.status != ItemStatus.DISPOSED,
                        Item.original_image_id.is_not(None),
                    )
                    .options(
                        selectinload(Item.original_image),
                        selectinload(Item.cutout_image),
                        selectinload(Item.category),
                    )
                    .order_by(Item.created_at.desc())
                )
            )
            .scalars()
            .all()
        )
        read_fn = getattr(self.images, "read_bytes_for_visual_hash", None)
        vhash_fn = getattr(self.images, "visual_hash", None)
        backfilled = False
        backfill_count = 0
        if read_fn is not None and vhash_fn is not None:
            for item in items:
                if backfill_count >= MAX_VISUAL_HASH_BACKFILL:
                    break
                asset = item.original_image
                if asset is None or getattr(asset, "visual_hash", None) is not None:
                    continue
                backfill_count += 1
                raw = await read_fn(asset)
                if not raw:
                    continue
                try:
                    computed, _, _ = vhash_fn(raw)
                except Exception:
                    continue
                asset.visual_hash = computed
                backfilled = True
        if backfilled and commit_backfill and hasattr(self.session, "commit"):
            await self.session.commit()
        return items

    def _match_against_existing(
        self,
        existing_items: list[Item],
        checksum: str | None,
        visual_hash: str | None,
        width: int | None,
        height: int | None,
    ) -> tuple[str, Item] | None:
        if checksum is not None:
            for item in existing_items:
                asset = item.original_image
                if asset is not None and asset.checksum == checksum:
                    return ("exact", item)
        if visual_hash is not None:
            best_score: int | None = None
            best_item: Item | None = None
            for item in existing_items:
                asset = item.original_image
                asset_vh = getattr(asset, "visual_hash", None) if asset is not None else None
                if not asset_vh:
                    continue
                score = match_visual_hash(
                    visual_hash,
                    asset_vh,
                    dims_a=(width, height),
                    dims_b=(asset.width, asset.height),
                )
                if score is not None and (best_score is None or score < best_score):
                    best_score = score
                    best_item = item
            if best_item is not None:
                return ("visual", best_item)
        return None

    def _detect_duplicates_for_fingerprints(
        self,
        fingerprints: list[tuple[str | None, str | None, int | None, int | None]],
        existing_items: list[Item],
    ) -> list[dict | None]:
        results: list[dict | None] = []
        seen_in_batch: list[tuple[int, str | None, str | None, int | None, int | None]] = []
        for idx, (ck, vh, w, h) in enumerate(fingerprints):
            if ck is None and vh is None:
                results.append(None)
                continue
            existing_match = self._match_against_existing(existing_items, ck, vh, w, h)
            if existing_match is not None:
                match_type, item = existing_match
                results.append(
                    {
                        "duplicate_type": "existing",
                        "match_type": match_type,
                        "existing_item": self._serialize_duplicate_item(item),
                    }
                )
                seen_in_batch.append((idx, ck, vh, w, h))
                continue
            within_match: dict | None = None
            for prev_idx, prev_ck, prev_vh, prev_w, prev_h in seen_in_batch:
                if ck is not None and prev_ck is not None and ck == prev_ck:
                    within_match = {
                        "duplicate_type": "within_batch",
                        "match_type": "exact",
                        "duplicate_of_index": prev_idx,
                    }
                    break
                if vh is not None and prev_vh is not None:
                    score = match_visual_hash(
                        vh,
                        prev_vh,
                        dims_a=(w, h),
                        dims_b=(prev_w, prev_h),
                    )
                    if score is not None:
                        within_match = {
                            "duplicate_type": "within_batch",
                            "match_type": "visual",
                            "duplicate_of_index": prev_idx,
                        }
                        break
            results.append(within_match)
            seen_in_batch.append((idx, ck, vh, w, h))
        return results

    async def check_duplicates(self, files: list[tuple[bytes, str]]) -> list[dict]:
        if not files:
            raise ValidationFailed("请选择图片")
        if len(files) > self.settings.UPLOAD_MAX_BATCH:
            raise ValidationFailed(f"一次最多上传 {self.settings.UPLOAD_MAX_BATCH} 张")
        if any(len(data) > self.settings.UPLOAD_MAX_FILE_SIZE for data, _ in files):
            raise ValidationFailed("文件超限", [{"field": "files", "message": "单文件不能超过 20MB"}])
        fingerprints: list[tuple[str | None, str | None, int | None, int | None]] = []
        invalid_flags: list[bool] = []
        for data, _ in files:
            try:
                vhash, w, h = self.images.visual_hash(data)
                ck = self.images.checksum(data)
                fingerprints.append((ck, vhash, w, h))
                invalid_flags.append(False)
            except ValidationFailed:
                fingerprints.append((None, None, None, None))
                invalid_flags.append(True)
        existing = await self._load_active_duplicate_candidates(commit_backfill=True)
        matches = self._detect_duplicates_for_fingerprints(fingerprints, existing)
        return [
            {
                "index": i,
                "visual_hash": fingerprints[i][1],
                "width": fingerprints[i][2],
                "height": fingerprints[i][3],
                "invalid": invalid_flags[i],
                "duplicate": matches[i],
            }
            for i in range(len(files))
        ]

    async def upload(
        self,
        files: list[tuple[bytes, str]],
        *,
        allow_cloud: bool = False,
        category_ids: list[int] | None = None,
        names: list[str] | None = None,
        force: bool = False,
    ) -> list[dict]:
        if not files:
            raise ValidationFailed("请选择图片")
        if len(files) > self.settings.UPLOAD_MAX_BATCH:
            raise ValidationFailed(f"一次最多上传 {self.settings.UPLOAD_MAX_BATCH} 张")
        # Clients rely on this: a 4xx means nothing was saved and the photos can be resent.
        if any(len(data) > self.settings.UPLOAD_MAX_FILE_SIZE for data, _ in files):
            raise ValidationFailed("文件超限", [{"field": "files", "message": "单文件不能超过 20MB"}])
        allow_cloud = allow_cloud and await ai_enabled(self.session, self.user_id)
        can_auto_classify = (
            allow_cloud
            and self.settings.ATTRIBUTE_RECOGNITION_ENABLED
            and bool(self.settings.effective_vision_api_key)
        )
        if category_ids is not None:
            if len(category_ids) != len(files):
                raise ValidationFailed(
                    "请为每张照片选择一级部位",
                    [{"field": "category_ids", "message": "部位数量须与图片数量一致"}],
                )
            resolved_categories: list[int] = []
            for cid in category_ids:
                try:
                    parsed = int(cid)
                except (TypeError, ValueError) as exc:
                    raise ValidationFailed(
                        "请选择有效的一级部位",
                        [{"field": "category_ids", "message": "请选择有效部位"}],
                    ) from exc
                cat = CATEGORY_BY_ID.get(parsed)
                if cat is None or cat.level not in (1, 3) or cat.id >= 900:
                    raise ValidationFailed(
                        "请选择有效的一级部位",
                        [{"field": "category_ids", "message": "请选择有效部位"}],
                    )
                resolved_categories.append(parsed)
        elif not can_auto_classify:
            raise ValidationFailed(
                "请先为每件单品选择一级部位",
                [{"field": "category_ids", "message": "当前模式下单品部位必选"}],
            )
        else:
            resolved_categories = [PENDING_CATEGORY_ID] * len(files)
        resolved_names = _resolve_upload_names(names, len(files))
        photos = [self.images.prepare_upload(data) for data, _ in files]
        vhash_fn = getattr(self.images, "visual_hash", None)
        fingerprints: list[tuple[str | None, str | None, int | None, int | None]] = []
        for prepared, _, w, h in photos:
            ck = self.images.checksum(prepared)
            vh = vhash_fn(prepared)[0] if vhash_fn is not None else None
            fingerprints.append((ck, vh, w, h))
        if not force:
            existing = await self._load_active_duplicate_candidates(commit_backfill=False)
            matches = self._detect_duplicates_for_fingerprints(fingerprints, existing)
            duplicates = [{"index": i, **m} for i, m in enumerate(matches) if m is not None]
            if duplicates:
                raise Conflict(
                    "DUPLICATE_ITEM_IMAGE",
                    "检测到与衣橱中相同的单品图片",
                    details={"duplicates": duplicates},
                )
        created: list[dict] = []
        assets: list[ImageAsset] = []
        pending = []
        try:
            for (prepared, mime, w, h), (ck, vh, _, _), cat_id, custom_name in zip(
                photos, fingerprints, resolved_categories, resolved_names
            ):
                asset_id = uuid7()
                key = await self.images.store_original(self.user_id, asset_id, prepared, mime, w, h)
                asset = ImageAsset(
                    id=asset_id,
                    user_id=self.user_id,
                    kind="original",
                    storage_key=key,
                    mime_type=mime,
                    width=w,
                    height=h,
                    file_size=len(prepared),
                    variants={},
                    checksum=ck,
                    visual_hash=vh,
                )
                assets.append(asset)
                await self.images.generate_variants(self.user_id, asset_id, prepared, variants=asset.variants)
                if cat_id != PENDING_CATEGORY_ID:
                    cat = CATEGORY_BY_ID[cat_id]
                    seasons = (
                        list(cat.default_seasons)
                        if cat.default_seasons
                        else list(DEFAULT_SEASONS_BY_SLOT.get(cat.slot, []))
                    )
                    warmth_level = (
                        cat.default_warmth
                        if cat.default_warmth is not None
                        else DEFAULT_WARMTH_BY_SLOT.get(cat.slot, 2)
                    )
                    ai_filled_fields = ["seasons"] if seasons else []
                else:
                    seasons = []
                    warmth_level = None
                    ai_filled_fields = []
                item = Item(
                    id=uuid7(),
                    user_id=self.user_id,
                    name=custom_name or "处理中",
                    category_id=cat_id,
                    status=ItemStatus.PROCESSING,
                    seasons=seasons,
                    warmth_level=warmth_level,
                    ai_filled_fields=ai_filled_fields,
                    original_image_id=asset.id,
                    segmentation_status=SegmentationStatus.PENDING,
                )
                self.session.add(asset)
                self.session.add(item)
                await self.session.flush()
                job = await self.jobs.stage(
                    user_id=self.user_id,
                    job_type=JobType.SEGMENTATION,
                    target_type="item",
                    target_id=item.id,
                    payload={"item_id": str(item.id), "allow_cloud": allow_cloud},
                )
                pending.append(job)
                pos, wait = await self.jobs.queue_meta(job)
                created.append(
                    {
                        "id": str(item.id),
                        "category_id": item.category_id,
                        "status": item.status,
                        "segmentation_status": item.segmentation_status,
                        "original_image_url": (self.images.signed_urls(asset, self.user_id) or {}).get("medium"),
                        "job_id": str(job.id),
                        "queue_position": pos,
                        "estimated_wait_seconds": wait,
                    }
                )
            if allow_cloud:
                await self._check_image_gen_quota(len(files))
        except (Exception, asyncio.CancelledError):
            await self.session.rollback()
            for asset in assets:
                await self.images.delete_asset_files(asset)
            raise
        # A lost commit response is ambiguous. Never remove files after attempting commit.
        await self.jobs.commit_and_publish(pending)
        return created

    async def list_items(self, params: dict) -> dict:
        sort = str(params.get("sort") or "-created_at")
        cursor = params.get("cursor")
        items, has_more, total = await self.repo.list_page(
            limit=int(params.get("limit") or 30),
            cursor=cursor,
            q=params.get("q"),
            category_ids=params.get("category_ids"),
            slots=params.get("slots"),
            colors=params.get("colors"),
            seasons=params.get("seasons"),
            occasions=params.get("occasions"),
            brands=params.get("brands"),
            status=params.get("status"),
            warmth_levels=params.get("warmth_levels"),
            warmth_min=params.get("warmth_min"),
            warmth_max=params.get("warmth_max"),
            weather_suitable=params.get("weather_suitable"),
            avoid_suede=params.get("avoid_suede"),
            never_worn=params.get("never_worn"),
            sort=sort,
        )
        next_cursor = None
        if has_more and items:
            if sort == "-created_at":
                next_cursor = item_cursor(items[-1].created_at, items[-1].id)
            else:
                prev_offset = int(decode_cursor(cursor).get("o", 0)) if cursor else 0
                next_cursor = encode_cursor({"o": prev_offset + len(items)})
        payload: dict = {
            "items": [serialize_item(self.settings, i, self.user_id) for i in items],
            "next_cursor": next_cursor,
            "has_more": has_more,
        }
        if total is not None:
            payload["total"] = total
        return payload

    async def get(self, item_id: UUID) -> dict:
        item = await self.repo.get_with_relations(item_id)
        if not item:
            raise NotFound("ITEM_NOT_FOUND", "单品不存在或已被删除")
        data = serialize_item(self.settings, item, self.user_id, detail=True)
        outfits_rows = (
            await self.session.execute(
                select(Outfit)
                .join(OutfitLayer, OutfitLayer.outfit_id == Outfit.id)
                .where(
                    OutfitLayer.item_id == item.id,
                    Outfit.user_id == self.user_id,
                    Outfit.deleted_at.is_(None),
                )
                .options(
                    selectinload(Outfit.cover_image),
                    selectinload(Outfit.featured_render).selectinload(OutfitRender.image_asset),
                )
                .order_by(Outfit.created_at.desc())
                .limit(12)
            )
        ).scalars().unique().all()
        logs_rows = (
            await self.session.execute(
                select(WearLog)
                .join(WearLogItem, WearLogItem.wear_log_id == WearLog.id)
                .where(
                    WearLogItem.item_id == item.id,
                    WearLog.user_id == self.user_id,
                    WearLog.deleted_at.is_(None),
                    WearLog.log_type == "actual",
                )
                .options(selectinload(WearLog.outfit))
                .order_by(WearLog.worn_date.desc(), WearLog.created_at.desc())
                .limit(10)
            )
        ).scalars().unique().all()
        snapshots = (
            await self.session.execute(
                select(WearLog.weather_snapshot)
                .join(WearLogItem, WearLogItem.wear_log_id == WearLog.id)
                .where(
                    WearLogItem.item_id == item.id,
                    WearLog.user_id == self.user_id,
                    WearLog.deleted_at.is_(None),
                    WearLog.log_type == "actual",
                )
            )
        ).scalars().all()
        data["temperature_insight"] = temperature_insight(
            list(snapshots), self.settings.TEMPERATURE_INSIGHT_MIN_SAMPLES
        )
        data["related_outfits"] = [
            {
                "id": str(o.id),
                "name": o.name,
                "cover_url": cover_url,
                "cover_urls": resolve_outfit_cover_urls(self.settings, o, self.user_id, size="600"),
                "cover_is_ai": cover_is_ai,
                "cover_ai_mode": cover_ai_mode,
                "wear_count": o.wear_count,
            }
            for o in outfits_rows
            for cover_url, _, cover_is_ai, cover_ai_mode in [
                resolve_outfit_cover(self.settings, o, self.user_id, size="600")
            ]
        ]
        data["recent_wear_logs"] = [
            {
                "id": str(w.id),
                "worn_date": w.worn_date.isoformat(),
                "outfit_name": w.outfit.name if w.outfit else None,
                "weather": (
                    {
                        "apparent_temp_min": w.weather_snapshot.get("apparent_temp_min"),
                        "apparent_temp_max": w.weather_snapshot.get("apparent_temp_max"),
                        "temperature_band": w.weather_snapshot.get("temperature_band"),
                    }
                    if w.weather_snapshot
                    else None
                ),
            }
            for w in logs_rows
        ]
        return data

    async def similar(
        self, category_id: int, *, color: str | None = None, color_hex: str | None = None, limit: int = 12,
        material: str | None = None, warmth: int | None = None,
    ) -> dict:
        """Find owned items close to a garment the user is thinking of buying."""
        category = CATEGORY_BY_ID.get(category_id)
        if not category or category.id >= 900:
            raise ValidationFailed("请选择有效的品类", [{"field": "category_id", "message": "品类不存在"}])
        if color and color not in COLOR_BY_KEY:
            raise ValidationFailed("请选择有效的颜色", [{"field": "color", "message": "颜色不存在"}])
        if color_hex and not is_hex_color(color_hex):
            raise ValidationFailed("颜色格式不正确", [{"field": "color_hex", "message": "请使用 #RRGGBB"}])

        slot_category_ids = [c.id for c in CATEGORY_BY_ID.values() if c.slot == category.slot and c.id < 900]
        items = (
            await self.session.execute(
                select(Item)
                .where(
                    Item.user_id == self.user_id,
                    Item.deleted_at.is_(None),
                    Item.status.in_([ItemStatus.ACTIVE, ItemStatus.STORED]),
                    Item.category_id.in_(slot_category_ids),
                )
                .options(
                    selectinload(Item.cutout_image),
                    selectinload(Item.original_image),
                    selectinload(Item.tags),
                )
            )
        ).scalars().all()

        matches: list[tuple[str, float | None, Item]] = []
        for item in items:
            distance = color_distance(item.primary_color, target_key=color, target_hex=color_hex)
            level = match_level(category_id, item.category_id, distance)
            if level and (
                (material and item.material != material) or
                (warmth is not None and item.warmth_level != warmth)
            ):
                level = "related"
            if level:
                matches.append((level, distance, item))
        matches.sort(
            key=lambda m: (
                MATCH_ORDER[m[0]],
                m[2].category_id != category_id,
                m[1] if m[1] is not None else float("inf"),
                m[2].wear_count,
                str(m[2].id),
            )
        )
        counts = {level: sum(1 for m in matches if m[0] == level) for level in MATCH_ORDER}
        return {
            "category": {"id": category.id, "name_zh": category.name_zh, "slot": category.slot},
            "same_slot_count": len(items),
            "counts": counts,
            "unworn_counts": {
                level: sum(1 for match, _, item in matches if match == level and not item.wear_count)
                for level in MATCH_ORDER
            },
            "items": [
                {
                    **serialize_item(self.settings, item, self.user_id),
                    "match": level,
                    "color_distance": distance,
                }
                for level, distance, item in matches[:limit]
            ],
        }

    async def create_manual(self, body: dict) -> dict:
        category_id = int(body["category_id"])
        cat = CATEGORY_BY_ID.get(category_id)
        if not cat or cat.level != 3:
            raise ValidationFailed("必须是三级品类", [{"field": "category_id", "message": "必须是三级品类"}])
        name = body.get("name") or _auto_name(body.get("primary_color"), cat.name_zh)
        item = Item(
            id=uuid7(),
            user_id=self.user_id,
            name=name[:50],
            category_id=category_id,
            status=ItemStatus.ACTIVE,
            primary_color=body.get("primary_color"),
            secondary_color=body.get("secondary_color"),
            seasons=body.get("seasons") or list(cat.default_seasons),
            occasions=body.get("occasions") or [],
            material=body.get("material"),
            brand=body.get("brand"),
            purchase_price=body.get("purchase_price"),
            purchase_date=body.get("purchase_date"),
            warmth_level=body.get("warmth_level") or cat.default_warmth,
            note=body.get("note"),
            segmentation_status=SegmentationStatus.SKIPPED,
            tags=[],
        )
        await self.repo.add(item)
        if body.get("tags"):
            await self._replace_tags([(item, _tag_names(body["tags"])[:10])])
        await self.session.commit()
        saved = await self.repo.get_with_relations(item.id)
        if not saved:
            raise NotFound("ITEM_NOT_FOUND", "单品不存在或已被删除")
        return serialize_item(self.settings, saved, self.user_id, detail=True)

    async def patch(self, item_id: UUID, body: dict) -> dict:
        item = await self.repo.get_with_relations(item_id, lock=True)
        if not item:
            raise NotFound("ITEM_NOT_FOUND", "单品不存在或已被删除")
        prev_cat_id = item.category_id
        prev_color = item.primary_color
        prev_name = item.name or ""
        prev_warmth = item.warmth_level
        prev_cat = CATEGORY_BY_ID.get(prev_cat_id)
        explicit_name = "name" in body and body.get("name") is not None and str(body.get("name")).strip() != ""
        ai_fields = set(item.ai_filled_fields or [])
        mapping = {
            "name": "name",
            "category_id": "category_id",
            "primary_color": "primary_color",
            "secondary_color": "secondary_color",
            "seasons": "seasons",
            "occasions": "occasions",
            "material": "material",
            "brand": "brand",
            "purchase_price": "purchase_price",
            "purchase_date": "purchase_date",
            "warmth_level": "warmth_level",
            "note": "note",
        }
        nullable_text = {"material", "secondary_color", "primary_color", "note"}
        for key, attr in mapping.items():
            if key not in body:
                continue
            value = body[key]
            if key == "name":
                item.name = str(value).strip()[:50] if value is not None else ""
                continue
            if key == "brand":
                if value is None or (isinstance(value, str) and not value.strip()):
                    item.brand = None
                else:
                    text = str(value).strip()[:30]
                    item.brand = match_brand(text) or text
                ai_fields.discard("brand")
                continue
            if key == "purchase_price":
                if value is None or value == "":
                    item.purchase_price = None
                else:
                    try:
                        price = Decimal(str(value))
                    except (InvalidOperation, ValueError) as exc:
                        raise ValidationFailed(
                            "购入价格格式不正确",
                            [{"field": "purchase_price", "message": "必须是数字"}],
                        ) from exc
                    if price < 0:
                        raise ValidationFailed(
                            "不能为负数",
                            [{"field": "purchase_price", "message": "不能为负数"}],
                        )
                    item.purchase_price = price
                ai_fields.discard("purchase_price")
                continue
            if key == "purchase_date":
                if value is None or value == "":
                    item.purchase_date = None
                else:
                    try:
                        parsed = value if isinstance(value, date) else date.fromisoformat(str(value))
                    except ValueError as exc:
                        raise ValidationFailed(
                            "购入日期格式不正确",
                            [{"field": "purchase_date", "message": "请使用 YYYY-MM-DD 格式"}],
                        ) from exc
                    if parsed > date.today():
                        raise ValidationFailed(
                            "购入日期不能晚于今天",
                            [{"field": "purchase_date", "message": "不能晚于今天"}],
                        )
                    item.purchase_date = parsed
                continue
            if key == "warmth_level":
                if value is None or value == "":
                    item.warmth_level = None
                else:
                    try:
                        wl = int(value)
                    except (TypeError, ValueError) as exc:
                        raise ValidationFailed("保暖等级须为 1 至 5 的整数") from exc
                    if not (1 <= wl <= 5):
                        raise ValidationFailed("保暖等级须为 1 至 5")
                    item.warmth_level = wl
                ai_fields.discard("warmth_level")
                continue
            if key in nullable_text:
                if value is None or (isinstance(value, str) and not value.strip()):
                    setattr(item, attr, None)
                else:
                    limit = 500 if key == "note" else 32
                    setattr(item, attr, str(value).strip()[:limit])
                ai_fields.discard(attr)
                continue
            if key == "category_id":
                if value is None or value == "":
                    raise ValidationFailed(
                        "请选择有效的部位或三级品类",
                        [{"field": "category_id", "message": "部位不能为空"}],
                    )
                try:
                    parsed_cat_id = int(value)
                except (TypeError, ValueError) as exc:
                    raise ValidationFailed(
                        "请选择有效的部位或三级品类",
                        [{"field": "category_id", "message": "部位不能为空"}],
                    ) from exc
                cat = CATEGORY_BY_ID.get(parsed_cat_id)
                if not cat or cat.level not in (1, 3) or cat.id >= 900:
                    raise ValidationFailed(
                        "请选择有效的部位或三级品类",
                        [{"field": "category_id", "message": "请选择有效部位"}],
                    )
                item.category_id = parsed_cat_id
                ai_fields.discard("category_id")
                continue
            if value is not None:
                setattr(item, attr, value)
                ai_fields.discard(attr if attr != "category_id" else "category_id")
        if "category_id" in body:
            cat = CATEGORY_BY_ID.get(item.category_id)
            default_seasons = list(cat.default_seasons) if cat and cat.default_seasons else DEFAULT_SEASONS_BY_SLOT.get(cat.slot if cat else "", [])
            default_warmth = cat.default_warmth if cat and cat.default_warmth is not None else DEFAULT_WARMTH_BY_SLOT.get(cat.slot if cat else "", 2)
            if not item.seasons and "seasons" not in body:
                item.seasons = list(default_seasons)
                ai_fields.add("seasons")
            if item.warmth_level is None or (prev_cat_id == PENDING_CATEGORY_ID and "warmth_level" not in body):
                item.warmth_level = default_warmth
        # Being listed in ai_fields means "not chosen by the user", so later warmth edits may still move the seasons.
        if (
            "warmth_level" in body
            and "seasons" not in body
            and item.warmth_level is not None
            and item.warmth_level != prev_warmth
            and (not item.seasons or "seasons" in ai_fields)
        ):
            cat = CATEGORY_BY_ID.get(item.category_id)
            if not cat or cat.slot != "bag":
                item.seasons = list(SEASONS_BY_WARMTH[item.warmth_level])
                ai_fields.add("seasons")
        was_auto_name = (
            not prev_name
            or prev_name == "处理中"
            or prev_name.endswith("待确认品类")
            or prev_name == _auto_name(prev_color, "单品")
            or (prev_cat is not None and prev_name == _auto_name(prev_color, prev_cat.name_zh))
        )
        if not item.name or item.name == "处理中" or (
            not explicit_name
            and was_auto_name
            and ("category_id" in body or "primary_color" in body)
        ):
            cat = CATEGORY_BY_ID.get(item.category_id)
            cat_label = "单品" if (not cat or cat.id == PENDING_CATEGORY_ID) else cat.name_zh
            item.name = _auto_name(item.primary_color, cat_label)
        if "tags" in body:
            ai_fields.discard("tags")
        item.ai_filled_fields = list(ai_fields)
        if "tags" in body:
            await self._replace_tags([(item, _tag_names(body["tags"] or [])[:10])])
        if item.status == ItemStatus.PENDING_REVIEW and item.category_id != PENDING_CATEGORY_ID:
            item.status = ItemStatus.ACTIVE
        await self.session.commit()
        saved = await self.repo.get_with_relations(item_id)
        if not saved:
            raise NotFound("ITEM_NOT_FOUND", "单品不存在或已被删除")
        return serialize_item(self.settings, saved, self.user_id, detail=True)

    async def change_status(self, item_id: UUID, new_status: str) -> dict:
        batch = await self.batch([item_id], "update_status", {"status": new_status})
        return batch["results"][0]

    async def resegment(self, item_id: UUID, *, allow_cloud: bool = False) -> dict:
        item = await self.repo.get_with_relations(item_id, lock=True)
        if not item:
            raise NotFound("ITEM_NOT_FOUND", "单品不存在或已被删除")
        existing = await self.jobs.find_active(self.user_id, JobType.SEGMENTATION, item.id)
        if existing:
            return {"job_id": str(existing.id), "segmentation_status": item.segmentation_status}
        allow_cloud = allow_cloud and await ai_enabled(self.session, self.user_id)
        if allow_cloud:
            await self._check_image_gen_quota(1)
        item.status = ItemStatus.PROCESSING
        item.segmentation_status = SegmentationStatus.PENDING
        job = await self.jobs.enqueue(
            user_id=self.user_id,
            job_type=JobType.SEGMENTATION,
            target_type="item",
            target_id=item.id,
            payload={"item_id": str(item.id), "allow_cloud": allow_cloud},
        )
        await self.session.commit()
        return {"job_id": str(job.id), "segmentation_status": item.segmentation_status}

    async def recognize_attributes(self, item_id: UUID) -> dict:
        await require_ai(self.session, self.user_id)
        item = await self.repo.get_with_relations(item_id, lock=True)
        if not item:
            raise NotFound("ITEM_NOT_FOUND", "单品不存在或已被删除")
        if not self.settings.ATTRIBUTE_RECOGNITION_ENABLED or not self.settings.effective_vision_api_key:
            raise AppError("AI_NOT_CONFIGURED", "未配置多模态识别 API Key", 503)
        existing = await self.jobs.find_active(self.user_id, JobType.ATTRIBUTE_RECOGNITION, item.id)
        if existing:
            return {"job_id": str(existing.id), "status": existing.status}
        job = await self.jobs.enqueue(
            user_id=self.user_id,
            job_type=JobType.ATTRIBUTE_RECOGNITION,
            target_type="item",
            target_id=item.id,
            payload={
                "item_id": str(item.id), "trigger": "manual",
                "item_updated_at": item.updated_at.isoformat(),
            },
        )
        await self.session.commit()
        return {"job_id": str(job.id), "status": job.status}

    async def skip_segmentation(self, item_id: UUID) -> dict:
        item = await self.repo.get_with_relations(item_id)
        if not item:
            raise NotFound("ITEM_NOT_FOUND", "单品不存在或已被删除")
        item.segmentation_status = SegmentationStatus.SKIPPED
        item.status = ItemStatus.ACTIVE
        item.cutout_image_id = item.original_image_id
        await self.session.commit()
        return serialize_item(self.settings, item, self.user_id)

    async def _commit_visibility(self, items: list[Item]) -> None:
        await self._recount_tags({tag.id for item in items for tag in item.tags})
        pending = []
        if self.jobs:
            ids = await self.session.scalars(
                select(Outfit.id).where(
                    Outfit.user_id == self.user_id, Outfit.deleted_at.is_(None),
                    Outfit.id.in_(select(OutfitLayer.outfit_id).where(
                        OutfitLayer.item_id.in_([item.id for item in items])
                    )),
                ).order_by(Outfit.id).with_for_update()
            )
            for oid in ids:
                active = await self.jobs.find_active(self.user_id, JobType.OUTFIT_COVER_RENDER, oid)
                if active and active.status == JobStatus.QUEUED:
                    continue
                await self.session.execute(
                    update(Outfit).where(Outfit.id == oid).values(cover_status=CoverStatus.PENDING)
                )
                pending.append(await self.jobs.stage(
                    user_id=self.user_id, job_type=JobType.OUTFIT_COVER_RENDER,
                    target_type="outfit", target_id=oid,
                ))
        if pending:
            await self.jobs.commit_and_publish(pending)
        else:
            await self.session.commit()

    async def soft_delete(self, item_id: UUID) -> dict:
        batch = await self.batch([item_id], "delete", {})
        return batch["results"][0]

    async def restore(self, item_id: UUID, undo_token: UUID) -> dict:
        item = await self.session.scalar(
            select(Item).where(Item.id == item_id, Item.user_id == self.user_id)
            .with_for_update().execution_options(populate_existing=True)
        )
        if not item or not item.deleted_at or item.undo_token != undo_token:
            raise NotFound("ITEM_NOT_FOUND", "无法撤销")
        if not item.undo_expires_at or item.undo_expires_at < datetime.now(UTC):
            raise ValidationFailed("撤销已过期")
        item.deleted_at = None
        item.undo_token = None
        item.undo_expires_at = None
        await self._commit_visibility([item])
        return {"restored": True}

    async def batch(self, item_ids: list[UUID], action: str, payload: dict) -> dict:
        ids = list(dict.fromkeys(item_ids))
        if not ids or action not in ("update_status", "delete", "add_tags", "remove_tags"):
            raise ValidationFailed("请选择单品和有效的批量操作")
        rows = await self.session.scalars(
            select(Item).where(
                Item.id.in_(ids), Item.user_id == self.user_id, Item.deleted_at.is_(None),
            ).order_by(Item.id).with_for_update().execution_options(populate_existing=True)
        )
        by_id = {row.id: row for row in rows}
        if len(by_id) != len(ids):
            raise NotFound("ITEM_NOT_FOUND", "单品不存在或已被删除")
        items = [by_id[i] for i in ids]
        results = []
        if action == "delete":
            counts = dict((await self.session.execute(
                select(OutfitLayer.item_id, func.count(Outfit.id.distinct()))
                .join(Outfit, Outfit.id == OutfitLayer.outfit_id)
                .where(OutfitLayer.item_id.in_(ids), Outfit.user_id == self.user_id, Outfit.deleted_at.is_(None))
                .group_by(OutfitLayer.item_id)
            )).all())
            now = datetime.now(UTC)
            for item in items:
                item.deleted_at = now
                item.undo_token = uuid7()
                item.undo_expires_at = now + timedelta(seconds=10)
                results.append({
                    "id": str(item.id), "deleted": True, "affected_outfits": counts.get(item.id, 0),
                    "undo_token": str(item.undo_token), "undo_expires_in": 10,
                })
            await self._commit_visibility(items)
            return {"results": results}
        if action == "update_status":
            try:
                target = ItemStatus(payload.get("status", ""))
            except (ValueError, TypeError) as exc:
                raise ValidationFailed("无效的单品状态") from exc
            for item in items:
                current = ItemStatus(item.status)
                if current != target and target not in ALLOWED_ITEM_TRANSITIONS.get(current, set()):
                    raise Conflict("INVALID_STATE_TRANSITION", f"不能从 {current} 转到 {target}")
            for item in items:
                item.status = target
                results.append({"id": str(item.id), "status": target})
        else:
            names = _tag_names(payload.get("tags"))
            if not names:
                raise ValidationFailed("请选择标签")
            edits = []
            for item in items:
                current_names = [tag.name for tag in item.tags]
                if action == "add_tags":
                    desired = list(dict.fromkeys(current_names + names))
                    if len(desired) > 10:
                        raise ValidationFailed("每件单品最多 10 个标签")
                else:
                    desired = [n for n in current_names if n not in names]
                edits.append((item, desired))
                results.append({"id": str(item.id), "ok": True})
            await self._replace_tags(edits)
        await self.session.commit()
        return {"results": results}

    async def facets(self) -> dict:
        items = (
            await self.session.execute(
                select(Item).where(
                    Item.user_id == self.user_id,
                    Item.deleted_at.is_(None),
                    Item.status == ItemStatus.ACTIVE,
                )
            )
        ).scalars().all()
        cat_counts: dict[int, int] = {}
        color_counts: dict[str, int] = {}
        brand_counts: dict[str, int] = {}
        season_counts: dict[str, int] = {}
        occasion_counts: dict[str, int] = {}
        warmth_counts: dict[int, int] = {}
        for item in items:
            leaf = CATEGORY_BY_ID.get(item.category_id)
            l1 = item.category_id
            if leaf and leaf.parent_id:
                parent = CATEGORY_BY_ID.get(leaf.parent_id)
                if parent and parent.parent_id:
                    l1 = parent.parent_id
                elif parent:
                    l1 = parent.id
            cat_counts[l1] = cat_counts.get(l1, 0) + 1
            if item.primary_color:
                color_counts[item.primary_color] = color_counts.get(item.primary_color, 0) + 1
            if item.brand:
                brand_counts[item.brand] = brand_counts.get(item.brand, 0) + 1
            for s in item.seasons or []:
                season_counts[s] = season_counts.get(s, 0) + 1
            for o in item.occasions or []:
                occasion_counts[o] = occasion_counts.get(o, 0) + 1
            if item.warmth_level:
                warmth_counts[item.warmth_level] = warmth_counts.get(item.warmth_level, 0) + 1
        pending_count = (
            await self.session.scalar(
                select(func.count())
                .select_from(Item)
                .where(
                    Item.user_id == self.user_id,
                    Item.deleted_at.is_(None),
                    or_(
                        Item.status == ItemStatus.PENDING_REVIEW,
                        (Item.status == ItemStatus.ACTIVE) & (Item.category_id == PENDING_CATEGORY_ID),
                    ),
                )
            )
            or 0
        )
        return {
            "pending_count": pending_count,
            "recommendation_min": self.settings.AI_STYLING_MIN_ITEMS,
            "categories": [
                {"id": cid, "name_zh": CATEGORY_BY_ID[cid].name_zh, "count": n}
                for cid, n in sorted(cat_counts.items())
                if cid in CATEGORY_BY_ID and cid < 900
            ],
            "colors": [
                {**color_payload(k), "count": n} for k, n in sorted(color_counts.items(), key=lambda x: -x[1])
            ],
            "brands": [{"name": k, "count": n} for k, n in sorted(brand_counts.items(), key=lambda x: -x[1])],
            "seasons": [{"key": k, "count": n} for k, n in season_counts.items()],
            "occasions": [{"key": k, "count": n} for k, n in occasion_counts.items()],
            "warmth_levels": [{"level": k, "count": n} for k, n in sorted(warmth_counts.items())],
        }

    async def _replace_tags(self, edits: list[tuple[Item, list[str]]]) -> None:
        names = sorted({name for _, desired in edits for name in desired})
        touched = {tag.id for item, _ in edits for tag in item.tags}
        if names:
            await self.session.execute(
                insert(Tag).values([
                    {"id": uuid7(), "user_id": self.user_id, "name": name, "usage_count": 0}
                    for name in names
                ]).on_conflict_do_nothing(constraint="uq_tag_user_name")
            )
        tags = await self.session.scalars(
            select(Tag).where(Tag.user_id == self.user_id, or_(Tag.name.in_(names), Tag.id.in_(touched)))
            .order_by(Tag.name).with_for_update()
        )
        lookup = {tag.name: tag for tag in tags}
        if not all(name in lookup for name in names):
            raise Conflict("TAG_CHANGED", "标签已变更，请刷新后重试")
        for item, desired in edits:
            item.tags = [lookup[name] for name in desired]
            item.ai_filled_fields = [k for k in item.ai_filled_fields or [] if k != "tags"]
        await self._recount_tags({tag.id for tag in lookup.values()})

    async def _recount_tags(self, tag_ids: set[UUID]) -> None:
        if not tag_ids:
            return
        # Lock before counting in a separate statement, so concurrent recognition
        # and edits on different items are visible under READ COMMITTED.
        tags = list(await self.session.scalars(
            select(Tag).where(Tag.user_id == self.user_id, Tag.id.in_(tag_ids))
            .order_by(Tag.name).with_for_update().execution_options(populate_existing=True)
        ))
        counts = dict((await self.session.execute(
            select(ItemTag.tag_id, func.count()).join(Item, Item.id == ItemTag.item_id)
            .where(ItemTag.tag_id.in_(tag_ids), Item.user_id == self.user_id, Item.deleted_at.is_(None))
            .group_by(ItemTag.tag_id)
        )).all())
        for tag in tags:
            tag.usage_count = counts.get(tag.id, 0)


def _tag_names(raw: object) -> list[str]:
    if not isinstance(raw, list) or any(not isinstance(n, str) for n in raw):
        raise ValidationFailed("标签必须是文本列表")
    return list(dict.fromkeys(n.strip()[:20].strip() for n in raw if n.strip()))


def _resolve_upload_names(names: list[str] | None, file_count: int) -> list[str | None]:
    if names is None:
        return [None] * file_count
    if len(names) != file_count:
        raise ValidationFailed(
            "单品名称数量须与图片数量一致",
            [{"field": "names", "message": "名称数量须与图片数量一致"}],
        )
    resolved: list[str | None] = []
    for raw in names:
        text = str(raw).strip()[:50] if raw is not None else ""
        resolved.append(text or None)
    return resolved


def _auto_name(color_key: str | None, category_name: str) -> str:
    from app.domain.colors import COLOR_BY_KEY

    color = COLOR_BY_KEY[color_key].name_zh if color_key and color_key in COLOR_BY_KEY else ""
    return f"{color}{category_name}"[:50]


def preview_upload_colors(images: ImageService, settings: Settings, files: list[bytes]) -> list[dict]:
    """Extract primary colors for upload previews without storing photos or creating items."""
    if not files:
        raise ValidationFailed("请选择图片")
    if len(files) > settings.UPLOAD_MAX_BATCH:
        raise ValidationFailed(f"一次最多上传 {settings.UPLOAD_MAX_BATCH} 张")
    if any(len(data) > settings.UPLOAD_MAX_FILE_SIZE for data in files):
        raise ValidationFailed("文件超限", [{"field": "files", "message": "单文件不能超过 20MB"}])
    items: list[dict] = []
    for data in files:
        prepared, *_ = images.prepare_upload(data)
        primary, _ = images.extract_colors(prepared)
        items.append({"primary_color": color_payload(primary)})
    return items
