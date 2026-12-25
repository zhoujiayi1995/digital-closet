from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from uuid import UUID

from sqlalchemy import delete, func, or_, select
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
from app.domain.enums import ALLOWED_ITEM_TRANSITIONS, ItemStatus, JobType, SegmentationStatus
from app.domain.similarity import MATCH_ORDER, color_distance, is_hex_color, match_level
from app.domain.temperature import SEASONS_BY_WARMTH, temperature_insight
from app.models.item import ImageAsset, Item, ItemTag, Tag
from app.models.outfit import Outfit, OutfitLayer, OutfitRender
from app.models.wear_log import WearLog, WearLogItem
from app.repositories.item_repo import ItemRepo, TagRepo
from app.services.ai_preferences import ai_enabled, require_ai
from app.services.image_service import ImageService
from app.services.job_service import JobService
from app.services.serializers import resolve_outfit_cover, serialize_item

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
        self.tags = TagRepo(session, user_id)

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

    async def upload(self, files: list[tuple[bytes, str]], *, allow_cloud: bool = False) -> list[dict]:
        if not files:
            raise ValidationFailed("请选择图片")
        if len(files) > self.settings.UPLOAD_MAX_BATCH:
            raise ValidationFailed(f"一次最多上传 {self.settings.UPLOAD_MAX_BATCH} 张")
        # Enqueueing commits photo by photo, so reject bad input before the first write.
        # Clients rely on this: a 4xx means nothing was saved and the photos can be resent.
        if any(len(data) > self.settings.UPLOAD_MAX_FILE_SIZE for data, _ in files):
            raise ValidationFailed("文件超限", [{"field": "files", "message": "单文件不能超过 20MB"}])
        photos = [self.images.prepare_upload(data) for data, _ in files]
        allow_cloud = allow_cloud and await ai_enabled(self.session, self.user_id)
        if allow_cloud:
            await self._check_image_gen_quota(len(files))
        created: list[dict] = []
        for prepared, mime, w, h in photos:
            asset_id = uuid7()
            key = await self.images.store_original(self.user_id, asset_id, prepared, mime, w, h)
            variants = await self.images.generate_variants(self.user_id, asset_id, _jpeg_as_png(prepared))
            asset = ImageAsset(
                id=asset_id,
                user_id=self.user_id,
                kind="original",
                storage_key=key,
                mime_type=mime,
                width=w,
                height=h,
                file_size=len(prepared),
                variants=variants,
                checksum=self.images.checksum(prepared),
            )
            item = Item(
                id=uuid7(),
                user_id=self.user_id,
                name="处理中",
                category_id=PENDING_CATEGORY_ID,
                status=ItemStatus.PROCESSING,
                original_image_id=asset.id,
                segmentation_status=SegmentationStatus.PENDING,
            )
            self.session.add(asset)
            self.session.add(item)
            await self.session.flush()
            job = await self.jobs.enqueue(
                user_id=self.user_id,
                job_type=JobType.SEGMENTATION,
                target_type="item",
                target_id=item.id,
                payload={"item_id": str(item.id), "allow_cloud": allow_cloud},
            )
            pos, wait = await self.jobs.queue_meta(job)
            created.append(
                {
                    "id": str(item.id),
                    "status": item.status,
                    "segmentation_status": item.segmentation_status,
                    "original_image_url": self.images.signed_urls(asset, self.user_id)["medium"] if asset else None,
                    "job_id": str(job.id),
                    "queue_position": pos,
                    "estimated_wait_seconds": wait,
                }
            )
        await self.session.commit()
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
                .options(selectinload(Outfit.featured_render).selectinload(OutfitRender.image_asset))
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
        )
        await self.repo.add(item)
        if body.get("tags"):
            await self._set_tags(item, body["tags"])
        await self.session.commit()
        item = await self.repo.get_with_relations(item.id)
        return serialize_item(self.settings, item, self.user_id, detail=True)

    async def patch(self, item_id: UUID, body: dict) -> dict:
        item = await self.repo.get_with_relations(item_id)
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
            if value is not None:
                setattr(item, attr, value)
                ai_fields.discard(attr if attr != "category_id" else "category_id")
        if "category_id" in body:
            cat = CATEGORY_BY_ID.get(int(body["category_id"]))
            if not cat or cat.level not in (1, 3) or cat.id >= 900:
                raise ValidationFailed("请选择有效的部位或三级品类")
            default_seasons = list(cat.default_seasons) if cat.default_seasons else DEFAULT_SEASONS_BY_SLOT.get(cat.slot, [])
            default_warmth = cat.default_warmth if cat.default_warmth is not None else DEFAULT_WARMTH_BY_SLOT.get(cat.slot, 2)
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
            await self._set_tags(item, body["tags"] or [])
        if item.status == ItemStatus.PENDING_REVIEW and item.category_id != PENDING_CATEGORY_ID:
            item.status = ItemStatus.ACTIVE
        await self.session.commit()
        item = await self.repo.get_with_relations(item_id)
        return serialize_item(self.settings, item, self.user_id, detail=True)

    async def change_status(self, item_id: UUID, new_status: str) -> dict:
        item = await self.repo.get(item_id)
        if not item:
            raise NotFound("ITEM_NOT_FOUND", "单品不存在或已被删除")
        current = ItemStatus(item.status)
        target = ItemStatus(new_status)
        if target not in ALLOWED_ITEM_TRANSITIONS.get(current, set()):
            raise Conflict("INVALID_STATE_TRANSITION", f"不能从 {current} 转到 {target}")
        item.status = target
        await self.session.commit()
        return {"id": str(item.id), "status": item.status}

    async def resegment(self, item_id: UUID, *, allow_cloud: bool = False) -> dict:
        item = await self.repo.get(item_id)
        if not item:
            raise NotFound("ITEM_NOT_FOUND", "单品不存在或已被删除")
        existing = await self.jobs.find_active(self.user_id, JobType.SEGMENTATION, item.id)
        if existing:
            return {"job_id": str(existing.id), "segmentation_status": item.segmentation_status}
        allow_cloud = allow_cloud and await ai_enabled(self.session, self.user_id)
        provider = self.settings.effective_segmentation_provider
        if provider == "passthrough":
            raise AppError("AI_NOT_CONFIGURED", "尚未配置抠图服务，可继续使用原图", 503)
        if provider == "image_gen" and not allow_cloud:
            raise AppError("AI_DISABLED", "重新抠图需要开启并允许云端处理", 403)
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
        item = await self.repo.get(item_id)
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

    async def soft_delete(self, item_id: UUID) -> dict:
        item = await self.repo.get(item_id)
        if not item:
            raise NotFound("ITEM_NOT_FOUND", "单品不存在或已被删除")
        affected = (
            await self.session.execute(
                select(func.count()).select_from(OutfitLayer).where(OutfitLayer.item_id == item.id)
            )
        ).scalar_one()
        item.deleted_at = datetime.now(UTC)
        item.undo_token = uuid7()
        item.undo_expires_at = datetime.now(UTC) + timedelta(seconds=10)
        await self.session.commit()
        return {
            "deleted": True,
            "affected_outfits": affected,
            "undo_token": str(item.undo_token),
            "undo_expires_in": 10,
        }

    async def restore(self, item_id: UUID, undo_token: UUID) -> dict:
        item = await self.repo.get_or_none_including_deleted(item_id)
        if not item or item.undo_token != undo_token:
            raise NotFound("ITEM_NOT_FOUND", "无法撤销")
        if not item.undo_expires_at or item.undo_expires_at < datetime.now(UTC):
            raise ValidationFailed("撤销已过期")
        item.deleted_at = None
        item.undo_token = None
        item.undo_expires_at = None
        await self.session.commit()
        return {"restored": True}

    async def batch(self, item_ids: list[UUID], action: str, payload: dict) -> dict:
        results = []
        for item_id in item_ids:
            if action == "update_status":
                results.append(await self.change_status(item_id, payload["status"]))
            elif action == "delete":
                results.append(await self.soft_delete(item_id))
            elif action == "add_tags":
                item = await self.repo.get_with_relations(item_id)
                names = list({*(t.name for t in item.tags), *payload.get("tags", [])})
                await self._set_tags(item, names[:10])
                results.append({"id": str(item_id), "ok": True})
            elif action == "remove_tags":
                item = await self.repo.get_with_relations(item_id)
                remove = set(payload.get("tags") or [])
                names = [t.name for t in item.tags if t.name not in remove]
                await self._set_tags(item, names)
                results.append({"id": str(item_id), "ok": True})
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

    async def _set_tags(self, item: Item, names: list[str]) -> None:
        names = [n.strip()[:20] for n in names if n and n.strip()][:10]
        await self.session.execute(delete(ItemTag).where(ItemTag.item_id == item.id))
        for name in names:
            tag = await self.tags.get_by_name(name)
            if not tag:
                tag = Tag(id=uuid7(), user_id=self.user_id, name=name, usage_count=0)
                self.session.add(tag)
                await self.session.flush()
            tag.usage_count += 1
            self.session.add(ItemTag(item_id=item.id, tag_id=tag.id))


def _auto_name(color_key: str | None, category_name: str) -> str:
    from app.domain.colors import COLOR_BY_KEY

    color = COLOR_BY_KEY[color_key].name_zh if color_key and color_key in COLOR_BY_KEY else ""
    return f"{color}{category_name}"[:50]


def _jpeg_as_png(jpeg: bytes) -> bytes:
    import io

    from PIL import Image

    img = Image.open(io.BytesIO(jpeg)).convert("RGBA")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()
