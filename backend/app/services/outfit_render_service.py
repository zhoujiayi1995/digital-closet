from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import Settings
from app.core.errors import AppError, NotFound, ValidationFailed
from app.core.ids import uuid7
from app.core.rate_limit import RateLimiter
from app.domain.enums import JobType, OutfitRenderMode
from app.domain.render_scenes import format_render_scene_label, get_scene_preset
from app.models.item import Item
from app.models.outfit import Outfit, OutfitRender
from app.models.user import UserProfile, UserSettings
from app.services.ai_preferences import require_ai
from app.services.image_service import ImageService
from app.services.job_service import JobService
from app.services.serializers import image_urls, iso


async def render_inputs(session: AsyncSession, outfit: Outfit) -> tuple[dict, list[Item]]:
    """Bind consent to this saved set of layers and the exact assets they use."""
    rows = (
        await session.execute(
            select(Item)
            .where(
                Item.id.in_([layer.item_id for layer in outfit.layers]),
                Item.user_id == outfit.user_id,
                Item.deleted_at.is_(None),
            )
            .options(selectinload(Item.cutout_image), selectinload(Item.original_image))
            .execution_options(populate_existing=True)
        )
    ).scalars().all()
    images = {}
    garments = []
    for item in rows:
        asset = item.cutout_image or item.original_image
        if asset and asset.user_id == outfit.user_id and asset.deleted_at is None:
            images[str(item.id)] = str(asset.id)
            garments.append(item)
    return {
        "layers": {str(layer.id): str(layer.item_id) for layer in outfit.layers},
        "images": images,
        "occasions": list(outfit.occasions or []),
    }, garments


class OutfitRenderService:
    def __init__(
        self,
        session: AsyncSession,
        settings: Settings,
        jobs: JobService,
        user_id: UUID,
        redis=None,
        images: ImageService | None = None,
    ) -> None:
        self.session = session
        self.settings = settings
        self.jobs = jobs
        self.user_id = user_id
        self.redis = redis
        self.images = images

    async def create_render(self, outfit_id: UUID, body: dict) -> dict:
        await require_ai(self.session, self.user_id)
        if not self.settings.IMAGE_GEN_ENABLED or not self.settings.IMAGE_GEN_API_KEY:
            raise AppError("AI_NOT_CONFIGURED", "未配置生图模型 API Key，暂无法生成 AI 效果图", 503)

        mode = str(body.get("mode") or OutfitRenderMode.FLATLAY).strip().lower()
        if mode not in (OutfitRenderMode.FLATLAY, OutfitRenderMode.MODEL):
            raise ValidationFailed("mode 必须为 flatlay 或 model")

        raw_preset = (str(body.get("scene_preset") or "").strip().lower()) or None
        if raw_preset == "auto":
            raw_preset = None
        if raw_preset is not None and get_scene_preset(mode, raw_preset) is None:
            raise ValidationFailed("所选场景预设不支持当前模式")

        scene_hint = (str(body.get("scene_hint") or "").strip()[:120]) or None
        set_as_cover = bool(body.get("set_as_cover", False))
        use_portrait = body.get("use_portrait") is True

        portrait_id = None
        if mode == OutfitRenderMode.MODEL and use_portrait:
            profile = await self.session.get(UserProfile, self.user_id)
            portrait_id = profile.portrait_image_id if profile else None
        effective_use_portrait = portrait_id is not None

        user_settings = await self.session.get(UserSettings, self.user_id)
        raw_render_quality = str(getattr(user_settings, "render_quality", None) or "standard").strip().lower()
        render_quality = "high" if raw_render_quality == "high" else "standard"
        target_model = self.settings.resolve_render_model(render_quality)

        outfit = (
            await self.session.execute(
                select(Outfit)
                .where(Outfit.id == outfit_id, Outfit.user_id == self.user_id, Outfit.deleted_at.is_(None))
                # Serialize duplicate checks until enqueue commits the render and job.
                .with_for_update()
                .execution_options(populate_existing=True)
                .options(selectinload(Outfit.layers))
            )
        ).scalar_one_or_none()
        if not outfit:
            raise NotFound("OUTFIT_NOT_FOUND", "搭配不存在或已被删除")
        if not outfit.layers:
            raise ValidationFailed("搭配中没有单品，无法生成效果图")

        snapshot, garments = await render_inputs(self.session, outfit)
        if not garments:
            raise ValidationFailed("搭配中的单品缺少可用图片")

        # Reuse active render of the same outfit + mode + portrait setting to avoid duplicate billing on double-tap
        existing_render = (
            await self.session.execute(
                select(OutfitRender)
                .where(
                    OutfitRender.outfit_id == outfit.id,
                    OutfitRender.user_id == self.user_id,
                    OutfitRender.mode == mode,
                    OutfitRender.used_portrait == effective_use_portrait,
                    OutfitRender.status.in_(["queued", "processing"]),
                )
                .order_by(OutfitRender.created_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        active_job = None
        if existing_render:
            active_job = await self.jobs.find_active(
                self.user_id, JobType.OUTFIT_AI_RENDER, outfit.id, render_id=existing_render.id
            )
        if (
            active_job and existing_render
            and active_job.payload.get("snapshot") == snapshot
            and active_job.payload.get("portrait_image_id") == (str(portrait_id) if portrait_id else None)
            and active_job.payload.get("set_as_cover") == set_as_cover
            and existing_render.scene_hint == scene_hint
            and active_job.payload.get("scene_preset") == raw_preset
            and (active_job.payload.get("render_quality") or "standard") == render_quality
        ):
            return {
                "render_id": str(existing_render.id),
                "job_id": str(active_job.id),
                "mode": existing_render.mode,
                "scene_preset": existing_render.scene_preset,
                "used_portrait": existing_render.used_portrait,
                "status": existing_render.status,
            }

        recent_scene_keys: list[str] = []
        if raw_preset is None and scene_hint is None:
            recent_rows = (
                await self.session.execute(
                    select(OutfitRender.scene_preset)
                    .where(
                        OutfitRender.outfit_id == outfit.id,
                        OutfitRender.user_id == self.user_id,
                        OutfitRender.mode == mode,
                        OutfitRender.status != "failed",
                        OutfitRender.scene_preset.is_not(None),
                    )
                    .order_by(OutfitRender.created_at.desc())
                    .limit(5)
                )
            ).scalars().all()
            recent_scene_keys = [str(k) for k in recent_rows if k]

        if self.redis is not None:
            limiter = RateLimiter(self.redis)
            ok = await limiter.reserve(
                f"imggen_day:{self.user_id}", 1,
                self.settings.IMAGE_GEN_DAILY_LIMIT_PER_USER,
                86400,
            )
            if not ok:
                raise AppError(
                    "RATE_LIMITED",
                    f"今日 AI 生图额度已达上限（{self.settings.IMAGE_GEN_DAILY_LIMIT_PER_USER} 次）",
                    429,
                )

        render = OutfitRender(
            id=uuid7(),
            user_id=self.user_id,
            outfit_id=outfit.id,
            mode=mode,
            scene_preset=raw_preset,
            scene_hint=scene_hint,
            used_portrait=effective_use_portrait,
            status="queued",
            model_name=target_model,
        )
        self.session.add(render)
        await self.session.flush()

        job = await self.jobs.enqueue(
            user_id=self.user_id,
            job_type=JobType.OUTFIT_AI_RENDER,
            target_type="outfit",
            target_id=outfit.id,
            payload={
                "snapshot": snapshot,
                "render_id": str(render.id),
                "outfit_id": str(outfit.id),
                "mode": mode,
                "scene_preset": raw_preset,
                "recent_scene_keys": recent_scene_keys,
                "use_portrait": effective_use_portrait,
                "portrait_image_id": str(portrait_id) if portrait_id else None,
                "set_as_cover": set_as_cover,
                "render_quality": render_quality,
                "model_name": target_model,
            },
        )
        await self.session.commit()
        return {
            "render_id": str(render.id),
            "job_id": str(job.id),
            "mode": mode,
            "scene_preset": render.scene_preset,
            "used_portrait": effective_use_portrait,
            "status": render.status,
        }

    async def list_renders(self, outfit_id: UUID) -> dict:
        outfit = (
            await self.session.execute(
                select(Outfit).where(
                    Outfit.id == outfit_id,
                    Outfit.user_id == self.user_id,
                    Outfit.deleted_at.is_(None),
                )
            )
        ).scalar_one_or_none()
        if not outfit:
            raise NotFound("OUTFIT_NOT_FOUND", "搭配不存在或已被删除")

        rows = (
            await self.session.execute(
                select(OutfitRender)
                .where(
                    OutfitRender.outfit_id == outfit.id,
                    OutfitRender.user_id == self.user_id,
                    OutfitRender.status != "failed",
                )
                .options(selectinload(OutfitRender.image_asset))
                .order_by(OutfitRender.created_at.desc())
                .limit(20)
            )
        ).scalars().all()

        return {
            "featured_render_id": str(outfit.featured_render_id) if outfit.featured_render_id else None,
            "renders": [self._serialize_render(r, outfit.featured_render_id) for r in rows],
        }

    async def set_cover_mode(self, outfit_id: UUID, body: dict) -> dict:
        outfit = (
            await self.session.execute(
                select(Outfit).where(
                    Outfit.id == outfit_id,
                    Outfit.user_id == self.user_id,
                    Outfit.deleted_at.is_(None),
                )
            )
        ).scalar_one_or_none()
        if not outfit:
            raise NotFound("OUTFIT_NOT_FOUND", "搭配不存在或已被删除")

        raw_render_id = body.get("render_id")
        if not raw_render_id:
            outfit.featured_render_id = None
            await self.session.commit()
            return {"outfit_id": str(outfit.id), "featured_render_id": None, "cover_is_ai": False}

        try:
            target_render_id = UUID(str(raw_render_id))
        except ValueError as exc:
            raise ValidationFailed("所选 AI 效果图不存在或尚未生成完成") from exc

        render = (
            await self.session.execute(
                select(OutfitRender).where(
                    OutfitRender.id == target_render_id,
                    OutfitRender.outfit_id == outfit.id,
                    OutfitRender.user_id == self.user_id,
                )
            )
        ).scalar_one_or_none()
        if not render or render.status != "succeeded" or not render.image_asset_id:
            raise ValidationFailed("所选 AI 效果图不存在或尚未生成完成")

        outfit.featured_render_id = render.id
        await self.session.commit()
        return {
            "outfit_id": str(outfit.id),
            "featured_render_id": str(render.id),
            "cover_is_ai": True,
        }

    async def delete_render(self, outfit_id: UUID, render_id: UUID) -> dict:
        outfit = (
            await self.session.execute(
                select(Outfit)
                .where(
                    Outfit.id == outfit_id,
                    Outfit.user_id == self.user_id,
                    Outfit.deleted_at.is_(None),
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if not outfit:
            raise NotFound("OUTFIT_NOT_FOUND", "搭配不存在或已被删除")

        render = (
            await self.session.execute(
                select(OutfitRender)
                .where(
                    OutfitRender.id == render_id,
                    OutfitRender.outfit_id == outfit.id,
                    OutfitRender.user_id == self.user_id,
                )
                .options(selectinload(OutfitRender.image_asset))
            )
        ).scalar_one_or_none()
        if not render:
            raise NotFound("RENDER_NOT_FOUND", "AI 效果图不存在或已被删除")
        if render.status in ("queued", "processing"):
            raise ValidationFailed("正在渲染中的效果图暂不支持删除")

        was_featured = outfit.featured_render_id == render.id
        if was_featured:
            outfit.featured_render_id = None
            await self.session.flush()

        asset = render.image_asset
        if asset is not None and asset.user_id != self.user_id:
            asset = None

        await self.session.delete(render)
        await self.session.flush()
        if asset is not None:
            asset.deleted_at = datetime.now(UTC)
        await self.session.commit()

        if asset is not None and self.images is not None:
            await self.images.delete_asset_files(asset)

        return {
            "deleted": True,
            "render_id": str(render_id),
            "outfit_id": str(outfit.id),
            "was_featured": was_featured,
            "featured_render_id": str(outfit.featured_render_id) if outfit.featured_render_id else None,
            "cover_is_ai": outfit.featured_render_id is not None,
        }

    def _serialize_render(self, render: OutfitRender, featured_id: UUID | None) -> dict:
        return {
            "id": str(render.id),
            "outfit_id": str(render.outfit_id),
            "mode": render.mode,
            "scene_preset": render.scene_preset,
            "scene_hint": render.scene_hint,
            "scene_label": format_render_scene_label(render.mode, render.scene_preset, render.scene_hint),
            "used_portrait": bool(render.used_portrait),
            "status": render.status,
            "model_name": render.model_name,
            "duration_ms": render.duration_ms,
            "error_code": render.error_code,
            "error_message": render.error_message,
            "is_featured": featured_id is not None and render.id == featured_id,
            "image_urls": image_urls(self.settings, render.image_asset, self.user_id) if render.image_asset else None,
            "created_at": iso(render.created_at),
        }
