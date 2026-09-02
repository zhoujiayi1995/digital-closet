from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import Settings
from app.core.errors import NotFound, ValidationFailed
from app.core.ids import uuid7
from app.core.pagination import item_cursor
from app.core.security import sign_image_url
from app.domain.enums import CoverStatus, JobType
from app.domain.outfit_rules import CANVAS_HEIGHT, CANVAS_WIDTH, MAX_LAYERS, placement_for_slot
from app.models.item import Item
from app.models.outfit import Outfit, OutfitLayer
from app.services.job_service import JobService
from app.services.serializers import iso, serialize_item, serialize_outfit_list


class OutfitService:
    def __init__(self, session: AsyncSession, settings: Settings, jobs: JobService, user_id: UUID) -> None:
        self.session = session
        self.settings = settings
        self.jobs = jobs
        self.user_id = user_id

    async def create(self, body: dict) -> dict:
        layers = body.get("layers") or []
        if not layers:
            raise ValidationFailed("画布为空，无法保存")
        if len(layers) > MAX_LAYERS:
            raise ValidationFailed("单个搭配最多 20 个单品")
        await self._assert_items([UUID(l["item_id"]) for l in layers])
        name = body.get("name") or f"未命名搭配 {datetime.now().strftime('%m-%d')}"
        outfit = Outfit(
            id=uuid7(),
            user_id=self.user_id,
            name=name[:50],
            occasions=body.get("occasions") or [],
            seasons=body.get("seasons") or [],
            rating=body.get("rating"),
            canvas_background=body.get("canvas_background") or "kinari",
            source=body.get("source") or "manual",
            cover_status=CoverStatus.PENDING,
        )
        self.session.add(outfit)
        await self.session.flush()
        self._replace_layers(outfit, layers)
        job = await self.jobs.enqueue(
            user_id=self.user_id,
            job_type=JobType.OUTFIT_COVER_RENDER,
            target_type="outfit",
            target_id=outfit.id,
        )
        await self.session.commit()
        outfit = await self._load(outfit.id)
        data = await self.detail(outfit.id)
        data["cover_job_id"] = str(job.id)
        return data

    async def list_outfits(self, params: dict) -> dict:
        stmt = (
            select(Outfit)
            .where(Outfit.user_id == self.user_id, Outfit.deleted_at.is_(None))
            .options(selectinload(Outfit.layers), selectinload(Outfit.cover_image))
            .order_by(Outfit.created_at.desc())
        )
        if params.get("occasion"):
            stmt = stmt.where(Outfit.occasions.overlap(list(params["occasion"])))
        if params.get("season"):
            stmt = stmt.where(Outfit.seasons.overlap(list(params["season"])))
        limit = int(params.get("limit") or 30)
        rows = list((await self.session.execute(stmt.limit(limit + 1))).scalars().unique().all())
        has_more = len(rows) > limit
        items = rows[:limit]
        total = None if params.get("cursor") else (
            await self.session.execute(
                select(Outfit).where(Outfit.user_id == self.user_id, Outfit.deleted_at.is_(None))
            )
        )
        count = len(list(total.scalars().all())) if total is not None else None
        return {
            "items": [serialize_outfit_list(self.settings, o, self.user_id) for o in items],
            "next_cursor": item_cursor(items[-1].created_at, items[-1].id) if has_more and items else None,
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
                    .options(selectinload(Item.category), selectinload(Item.cutout_image), selectinload(Item.tags))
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
        return {
            "id": str(outfit.id),
            "name": outfit.name,
            "occasions": outfit.occasions or [],
            "seasons": outfit.seasons or [],
            "rating": outfit.rating,
            "canvas_background": outfit.canvas_background,
            "source": outfit.source,
            "cover_status": outfit.cover_status,
            "cover_url": sign_image_url(self.settings, cover.id, "600", self.user_id) if cover else None,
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
        outfit.name = (body.get("name") or outfit.name)[:50]
        outfit.occasions = body.get("occasions") or []
        outfit.seasons = body.get("seasons") or []
        outfit.rating = body.get("rating")
        outfit.canvas_background = body.get("canvas_background") or outfit.canvas_background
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
            .options(selectinload(Outfit.layers), selectinload(Outfit.cover_image))
        )
        return (await self.session.execute(stmt)).scalar_one_or_none()
