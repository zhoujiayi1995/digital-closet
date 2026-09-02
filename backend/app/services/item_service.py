from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import Settings
from app.core.errors import Conflict, NotFound, ValidationFailed
from app.core.ids import uuid7
from app.core.pagination import item_cursor
from app.domain.categories import CATEGORY_BY_ID, L3_CATEGORIES, PENDING_CATEGORY_ID
from app.domain.colors import color_payload
from app.domain.enums import ALLOWED_ITEM_TRANSITIONS, ItemStatus, JobType, SegmentationStatus
from app.models.item import ImageAsset, Item, ItemTag, Tag
from app.models.outfit import OutfitLayer
from app.repositories.item_repo import ItemRepo, TagRepo
from app.services.image_service import ImageService
from app.services.job_service import JobService
from app.services.serializers import serialize_item


class ItemService:
    def __init__(
        self,
        session: AsyncSession,
        settings: Settings,
        image_service: ImageService,
        job_service: JobService,
        user_id: UUID,
    ) -> None:
        self.session = session
        self.settings = settings
        self.images = image_service
        self.jobs = job_service
        self.user_id = user_id
        self.repo = ItemRepo(session, user_id)
        self.tags = TagRepo(session, user_id)

    async def upload(self, files: list[tuple[bytes, str]]) -> list[dict]:
        if not files:
            raise ValidationFailed("请选择图片")
        if len(files) > self.settings.UPLOAD_MAX_BATCH:
            raise ValidationFailed(f"一次最多上传 {self.settings.UPLOAD_MAX_BATCH} 张")
        created: list[dict] = []
        for data, filename in files:
            if len(data) > self.settings.UPLOAD_MAX_FILE_SIZE:
                raise ValidationFailed("文件超限", [{"field": "files", "message": "单文件不能超过 20MB"}])
            prepared, mime, w, h = self.images.prepare_upload(data)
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
                payload={"item_id": str(item.id)},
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
        items, has_more, total = await self.repo.list_page(
            limit=int(params.get("limit") or 30),
            cursor=params.get("cursor"),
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
            never_worn=params.get("never_worn"),
            sort=params.get("sort"),
        )
        next_cursor = item_cursor(items[-1].created_at, items[-1].id) if has_more and items else None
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
        data["temperature_insight"] = None
        data["related_outfits"] = []
        data["recent_wear_logs"] = []
        return data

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
            size_label=body.get("size_label"),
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
            "size_label": "size_label",
            "purchase_price": "purchase_price",
            "purchase_date": "purchase_date",
            "warmth_level": "warmth_level",
            "note": "note",
        }
        for key, attr in mapping.items():
            if key in body and body[key] is not None:
                setattr(item, attr, body[key])
                ai_fields.discard(attr if attr != "category_id" else "category_id")
        if "category_id" in body:
            cat = CATEGORY_BY_ID.get(int(body["category_id"]))
            if not cat or cat.level != 3:
                raise ValidationFailed("必须是三级品类")
            if not item.seasons:
                item.seasons = list(cat.default_seasons)
            if item.warmth_level is None:
                item.warmth_level = cat.default_warmth
        if not item.name or item.name == "处理中":
            cat = CATEGORY_BY_ID.get(item.category_id)
            item.name = _auto_name(item.primary_color, cat.name_zh if cat else "单品")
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

    async def resegment(self, item_id: UUID) -> dict:
        item = await self.repo.get(item_id)
        if not item:
            raise NotFound("ITEM_NOT_FOUND", "单品不存在或已被删除")
        existing = await self.jobs.find_active(self.user_id, JobType.SEGMENTATION, item.id)
        if existing:
            return {"job_id": str(existing.id), "segmentation_status": item.segmentation_status}
        item.status = ItemStatus.PROCESSING
        item.segmentation_status = SegmentationStatus.PENDING
        job = await self.jobs.enqueue(
            user_id=self.user_id,
            job_type=JobType.SEGMENTATION,
            target_type="item",
            target_id=item.id,
            payload={"item_id": str(item.id)},
        )
        await self.session.commit()
        return {"job_id": str(job.id), "segmentation_status": item.segmentation_status}

    async def skip_segmentation(self, item_id: UUID) -> dict:
        item = await self.repo.get_with_relations(item_id)
        if not item:
            raise NotFound("ITEM_NOT_FOUND", "单品不存在或已被删除")
        item.segmentation_status = SegmentationStatus.SKIPPED
        item.status = ItemStatus.PENDING_REVIEW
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
        return {
            "categories": [
                {"id": cid, "name_zh": CATEGORY_BY_ID[cid].name_zh, "count": n}
                for cid, n in sorted(cat_counts.items())
                if cid in CATEGORY_BY_ID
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
    from PIL import Image
    import io

    img = Image.open(io.BytesIO(jpeg)).convert("RGBA")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()
