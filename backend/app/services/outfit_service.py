from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

import structlog
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import Settings
from app.core.errors import NotFound, ValidationFailed
from app.core.ids import uuid7
from app.core.local_time import resolve_local_now
from app.core.pagination import decode_cursor, encode_cursor
from app.core.security import sign_image_url
from app.domain.categories import CATEGORY_BY_ID
from app.domain.enums import (
    CANVAS_BACKGROUNDS,
    DEFAULT_CANVAS_BACKGROUND,
    LEGACY_CANVAS_BACKGROUND_MAP,
    CoverStatus,
    JobType,
    resolve_canvas_background,
)
from app.domain.outfit_rules import (
    CANVAS_HEIGHT,
    CANVAS_WIDTH,
    DEFAULT_OUTFIT_NAME_PREFIX,
    MAX_LAYERS,
    compose_outfit_layout,
    next_default_outfit_name,
    select_backdrop_for_outfit,
)
from app.domain.render_scenes import format_render_scene_label
from app.models.item import Item
from app.models.job import Job
from app.models.outfit import Outfit, OutfitLayer, OutfitRender
from app.models.user import UserProfile
from app.services.job_service import JobService
from app.services.outfit_render_service import OutfitRenderService
from app.services.serializers import image_urls, iso, resolve_outfit_cover_urls, serialize_item, serialize_outfit_list

logger = structlog.get_logger(__name__)


class OutfitService:
    def __init__(
        self,
        session: AsyncSession,
        settings: Settings,
        jobs: JobService,
        user_id: UUID,
        redis=None,
    ) -> None:
        self.session = session
        self.settings = settings
        self.jobs = jobs
        self.user_id = user_id
        self.redis = redis

    async def next_default_name(self) -> str:
        tz_name = (
            await self.session.execute(
                select(UserProfile.timezone).where(UserProfile.user_id == self.user_id)
            )
        ).scalar_one_or_none()
        local_now = resolve_local_now(tz_name, self.settings.ASSISTANT_DAILY_DEFAULT_TIMEZONE)
        mm_dd = local_now.strftime("%m-%d")
        existing = (
            await self.session.execute(
                select(Outfit.name).where(
                    Outfit.user_id == self.user_id,
                    Outfit.deleted_at.is_(None),
                    Outfit.name.like(f"{DEFAULT_OUTFIT_NAME_PREFIX}% {mm_dd}"),
                )
            )
        ).scalars().all()
        return next_default_outfit_name(existing, mm_dd)

    async def stage_create(self, body: dict) -> tuple[Outfit, Job]:
        layers = body.get("layers") or []
        if not layers:
            raise ValidationFailed("画布为空，无法保存")
        if len(layers) > MAX_LAYERS:
            raise ValidationFailed("单个搭配最多 20 个单品")
        item_ids = [UUID(l["item_id"]) for l in layers]
        await self._assert_items(item_ids)

        requested_bg = body.get("canvas_background")
        if requested_bg in LEGACY_CANVAS_BACKGROUND_MAP:
            requested_bg = LEGACY_CANVAS_BACKGROUND_MAP[requested_bg]
        auto_layout = bool(body.get("auto_layout"))
        if not requested_bg or requested_bg == "auto" or requested_bg not in CANVAS_BACKGROUNDS or auto_layout:
            meta_items = await self._load_items_meta(item_ids)
            if not requested_bg or requested_bg == "auto" or requested_bg not in CANVAS_BACKGROUNDS:
                requested_bg = select_backdrop_for_outfit(
                    meta_items,
                    occasions=body.get("occasions") or [],
                    seasons=body.get("seasons") or [],
                )
            if auto_layout:
                layers = compose_outfit_layout(meta_items)

        raw_name = (body.get("name") or "").strip()
        name = raw_name or await self.next_default_name()
        outfit = Outfit(
            id=uuid7(),
            user_id=self.user_id,
            name=name[:50],
            occasions=body.get("occasions") or [],
            seasons=body.get("seasons") or [],
            rating=body.get("rating"),
            canvas_background=resolve_canvas_background(requested_bg, DEFAULT_CANVAS_BACKGROUND),
            source=body.get("source") or "manual",
            cover_status=CoverStatus.PENDING,
        )
        self.session.add(outfit)
        await self.session.flush()
        self._replace_layers(outfit, layers)
        job = await self.jobs.stage(
            user_id=self.user_id,
            job_type=JobType.OUTFIT_COVER_RENDER,
            target_type="outfit",
            target_id=outfit.id,
        )
        return outfit, job

    async def create(self, body: dict) -> dict:
        outfit, job = await self.stage_create(body)
        await self.jobs.commit_and_publish([job])

        # Materialize the saved result before the optional render transaction.
        # A rollback in that transaction expires even committed ORM objects.
        outfit_id = outfit.id
        data = await self.detail(outfit_id)
        data["cover_job_id"] = str(job.id)
        ai_render_info = None
        if body.get("auto_ai_render") is True:
            ai_render_info = await self._try_auto_ai_render(outfit_id)
        if ai_render_info:
            data["ai_render_id"] = ai_render_info.get("render_id")
            data["ai_render_job_id"] = ai_render_info.get("job_id")
        return data

    async def _try_auto_ai_render(self, outfit_id: UUID) -> dict | None:
        if not self.settings.IMAGE_GEN_ENABLED or not self.settings.IMAGE_GEN_API_KEY:
            return None
        try:
            svc = OutfitRenderService(self.session, self.settings, self.jobs, self.user_id, redis=self.redis)
            return await svc.create_render(
                outfit_id,
                {"mode": "model", "set_as_cover": True, "use_portrait": False},
            )
        except Exception as exc:
            logger.warning("auto_ai_render_skipped", outfit_id=str(outfit_id), error=str(exc))
            await self.session.rollback()
            return None

    async def _load_items_meta(self, ids: list[UUID]) -> list[dict]:
        rows = (
            await self.session.execute(
                select(Item)
                .where(Item.user_id == self.user_id, Item.id.in_(ids), Item.deleted_at.is_(None))
                .options(
                    selectinload(Item.cutout_image),
                    selectinload(Item.original_image),
                    selectinload(Item.tags),
                )
            )
        ).scalars().all()
        by_id = {i.id: i for i in rows}
        meta: list[dict] = []
        for iid in ids:
            it = by_id.get(iid)
            if not it:
                continue
            cat = CATEGORY_BY_ID.get(it.category_id)
            img = it.cutout_image or it.original_image
            meta.append(
                {
                    "item_id": str(it.id),
                    "slot": cat.slot if cat else "top",
                    "width": img.width if img else None,
                    "height": img.height if img else None,
                    "primary_color": it.primary_color,
                    "secondary_color": it.secondary_color,
                    "material": it.material,
                    "occasions": it.occasions or [],
                    "seasons": it.seasons or [],
                    "tags": [t.name for t in (it.tags or [])],
                }
            )
        return meta

    async def list_outfits(self, params: dict) -> dict:
        stmt = (
            select(Outfit)
            .where(Outfit.user_id == self.user_id, Outfit.deleted_at.is_(None))
            .options(
                selectinload(Outfit.layers),
                selectinload(Outfit.cover_image),
                selectinload(Outfit.featured_render).selectinload(OutfitRender.image_asset),
            )
        )
        if params.get("q"):
            stmt = stmt.where(Outfit.name.ilike(f"%{params['q']}%"))
        if params.get("occasion"):
            stmt = stmt.where(Outfit.occasions.overlap(list(params["occasion"])))
        if params.get("season"):
            stmt = stmt.where(Outfit.seasons.overlap(list(params["season"])))
        sort = str(params.get("sort") or "-created_at")
        if sort == "-wear_count":
            stmt = stmt.order_by(Outfit.wear_count.desc(), Outfit.created_at.desc())
        elif sort == "name":
            stmt = stmt.order_by(Outfit.name.asc(), Outfit.created_at.desc())
        else:
            stmt = stmt.order_by(Outfit.created_at.desc())
        stmt = stmt.order_by(Outfit.id.desc())
        count_rows = (await self.session.execute(stmt)).scalars().unique().all() if not params.get("cursor") else None
        count = len(count_rows) if count_rows is not None else None
        limit = int(params.get("limit") or 30)
        offset = int(decode_cursor(params["cursor"]).get("o", 0)) if params.get("cursor") else 0
        if offset:
            stmt = stmt.offset(offset)
        rows = list((await self.session.execute(stmt.limit(limit + 1))).scalars().unique().all())
        has_more = len(rows) > limit
        items = rows[:limit]
        active_counts: dict[UUID, int] = {}
        if items:
            page_ids = [o.id for o in items]
            count_q = (
                select(OutfitLayer.outfit_id, func.count())
                .join(Item, Item.id == OutfitLayer.item_id)
                .where(OutfitLayer.outfit_id.in_(page_ids), Item.deleted_at.is_(None))
                .group_by(OutfitLayer.outfit_id)
            )
            active_counts = {
                oid: int(cnt) for oid, cnt in (await self.session.execute(count_q)).all()
            }
        return {
            "items": [
                serialize_outfit_list(
                    self.settings,
                    o,
                    self.user_id,
                    item_count=active_counts.get(o.id, 0),
                )
                for o in items
            ],
            "next_cursor": encode_cursor({"o": offset + len(items)}) if has_more and items else None,
            "has_more": has_more,
            "total": count,
        }

    async def detail(self, outfit_id: UUID) -> dict:
        outfit = await self._load(outfit_id)
        if not outfit:
            raise NotFound("OUTFIT_NOT_FOUND", "搭配不存在或已被删除")
        item_ids = [l.item_id for l in outfit.layers]
        items = {}
        if item_ids:
            rows = (
                await self.session.execute(
                    select(Item)
                    .where(Item.id.in_(item_ids), Item.user_id == self.user_id)
                    .options(selectinload(Item.category), selectinload(Item.cutout_image), selectinload(Item.original_image), selectinload(Item.tags))
                )
            ).scalars().all()
            items = {i.id: i for i in rows}
        layers = []
        for layer in outfit.layers:
            item = items.get(layer.item_id)
            missing = item is None or item.deleted_at is not None
            layers.append(
                {
                    "id": str(layer.id),
                    "item_id": str(layer.item_id),
                    "item": None if missing else serialize_item(self.settings, item, self.user_id),
                    "missing": missing,
                    "z_index": layer.z_index,
                    "pos_x": float(layer.pos_x),
                    "pos_y": float(layer.pos_y),
                    "width": float(layer.width),
                    "height": float(layer.height),
                    "rotation": float(layer.rotation),
                    "flip_h": layer.flip_h,
                }
            )
        cover = outfit.cover_image
        collage_url = sign_image_url(self.settings, cover.id, "600", self.user_id) if cover else None
        featured = outfit.featured_render
        ai_asset = (
            featured.image_asset
            if featured and featured.status == "succeeded" and featured.image_asset
            else None
        )
        renders_rows = (
            await self.session.execute(
                select(OutfitRender)
                .where(
                    OutfitRender.outfit_id == outfit.id,
                    OutfitRender.user_id == self.user_id,
                    OutfitRender.status != "failed",
                )
                .options(selectinload(OutfitRender.image_asset))
                .order_by(OutfitRender.created_at.desc())
                .limit(10)
            )
        ).scalars().all()
        return {
            "id": str(outfit.id),
            "name": outfit.name,
            "occasions": outfit.occasions or [],
            "seasons": outfit.seasons or [],
            "rating": outfit.rating,
            "canvas_background": resolve_canvas_background(outfit.canvas_background),
            "source": outfit.source,
            "cover_status": outfit.cover_status,
            "cover_url": sign_image_url(self.settings, ai_asset.id, "600", self.user_id) if ai_asset else collage_url,
            "cover_urls": resolve_outfit_cover_urls(self.settings, outfit, self.user_id, size="600"),
            "collage_cover_url": collage_url,
            "cover_is_ai": ai_asset is not None,
            "featured_render_id": str(outfit.featured_render_id) if outfit.featured_render_id else None,
            "ai_renders": [
                {
                    "id": str(r.id),
                    "mode": r.mode,
                    "scene_preset": r.scene_preset,
                    "scene_hint": r.scene_hint,
                    "scene_label": format_render_scene_label(r.mode, r.scene_preset, r.scene_hint),
                    "status": r.status,
                    "model_name": r.model_name,
                    "duration_ms": r.duration_ms,
                    "error_code": r.error_code,
                    "is_featured": outfit.featured_render_id is not None and r.id == outfit.featured_render_id,
                    "image_urls": image_urls(self.settings, r.image_asset, self.user_id) if r.image_asset else None,
                    "created_at": iso(r.created_at),
                }
                for r in renders_rows
            ],
            "wear_count": outfit.wear_count,
            "last_worn_at": outfit.last_worn_at.isoformat() if outfit.last_worn_at else None,
            "layers": layers,
            "created_at": iso(outfit.created_at),
        }

    async def replace(self, outfit_id: UUID, body: dict) -> dict:
        outfit = await self._load(outfit_id)
        if not outfit:
            raise NotFound("OUTFIT_NOT_FOUND", "搭配不存在或已被删除")
        layers = body.get("layers") or []
        if not layers:
            raise ValidationFailed("画布为空，无法保存")
        await self._assert_items([UUID(l["item_id"]) for l in layers])
        raw_name = (body.get("name") or "").strip()
        outfit.name = (raw_name or outfit.name)[:50]
        outfit.occasions = body.get("occasions") or []
        outfit.seasons = body.get("seasons") or []
        outfit.rating = body.get("rating")
        if body.get("canvas_background"):
            outfit.canvas_background = resolve_canvas_background(
                body.get("canvas_background"),
                resolve_canvas_background(outfit.canvas_background),
            )
        outfit.cover_status = CoverStatus.PENDING
        for layer in list(outfit.layers):
            await self.session.delete(layer)
        await self.session.flush()
        self._replace_layers(outfit, layers)
        await self.jobs.enqueue(
            user_id=self.user_id,
            job_type=JobType.OUTFIT_COVER_RENDER,
            target_type="outfit",
            target_id=outfit.id,
        )
        await self.session.commit()
        await self.session.refresh(outfit, attribute_names=["layers"])
        return await self.detail(outfit_id)

    async def patch_meta(self, outfit_id: UUID, body: dict) -> dict:
        outfit = await self._load(outfit_id)
        if not outfit:
            raise NotFound("OUTFIT_NOT_FOUND", "搭配不存在或已被删除")
        for key in ("name", "occasions", "seasons", "rating"):
            if key in body:
                setattr(outfit, key, body[key])
        await self.session.commit()
        return await self.detail(outfit_id)

    async def delete(self, outfit_id: UUID) -> dict:
        outfit = await self._load(outfit_id)
        if not outfit:
            raise NotFound("OUTFIT_NOT_FOUND", "搭配不存在或已被删除")
        outfit.deleted_at = datetime.now(UTC)
        outfit.undo_token = uuid7()
        outfit.undo_expires_at = datetime.now(UTC) + timedelta(seconds=10)
        await self.session.commit()
        return {"deleted": True, "undo_token": str(outfit.undo_token), "undo_expires_in": 10}

    async def duplicate(self, outfit_id: UUID) -> dict:
        original = await self.detail(outfit_id)
        body = {
            "name": f"{original['name']} 副本",
            "occasions": original["occasions"],
            "seasons": original["seasons"],
            "rating": original["rating"],
            "canvas_background": original["canvas_background"],
            "source": "manual",
            "layers": [
                {
                    "item_id": layer["item_id"],
                    "z_index": layer["z_index"],
                    "pos_x": layer["pos_x"],
                    "pos_y": layer["pos_y"],
                    "width": layer["width"],
                    "height": layer["height"],
                    "rotation": layer["rotation"],
                    "flip_h": layer["flip_h"],
                }
                for layer in original["layers"]
                if not layer["missing"]
            ],
        }
        return await self.create(body)

    def _replace_layers(self, outfit: Outfit, layers: list[dict]) -> None:
        for i, layer in enumerate(layers):
            x, y = float(layer["pos_x"]), float(layer["pos_y"])
            if not (0 <= x <= CANVAS_WIDTH and 0 <= y <= CANVAS_HEIGHT):
                raise ValidationFailed("坐标超出画布范围")
            self.session.add(
                OutfitLayer(
                    id=uuid7(),
                    outfit_id=outfit.id,
                    item_id=UUID(layer["item_id"]),
                    z_index=int(layer.get("z_index") or i + 1),
                    pos_x=x,
                    pos_y=y,
                    width=layer["width"],
                    height=layer["height"],
                    rotation=layer.get("rotation") or 0,
                    flip_h=bool(layer.get("flip_h")),
                )
            )

    async def _assert_items(self, ids: list[UUID]) -> None:
        rows = (
            await self.session.execute(
                select(Item.id).where(Item.user_id == self.user_id, Item.id.in_(ids), Item.deleted_at.is_(None))
            )
        ).scalars().all()
        if len(set(rows)) != len(set(ids)):
            raise ValidationFailed("存在不属于当前用户的单品")

    async def _load(self, outfit_id: UUID) -> Outfit | None:
        stmt = (
            select(Outfit)
            .where(Outfit.id == outfit_id, Outfit.user_id == self.user_id, Outfit.deleted_at.is_(None))
            .options(
                selectinload(Outfit.layers),
                selectinload(Outfit.cover_image),
                selectinload(Outfit.featured_render).selectinload(OutfitRender.image_asset),
            )
        )
        return (await self.session.execute(stmt)).scalar_one_or_none()
