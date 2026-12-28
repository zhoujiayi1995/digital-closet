from __future__ import annotations

import asyncio
from uuid import UUID

import structlog
from sqlalchemy import delete, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ai import AIFeedback, AISuggestion, AISuggestionItem, AISuggestionOutfit
from app.models.assistant import (
    AssistantDailySuggestion,
    AssistantMessage,
    AssistantSession,
    WardrobeNote,
)
from app.models.item import ImageAsset, Item, ItemTag, Tag
from app.models.job import Job
from app.models.outfit import Outfit, OutfitLayer, OutfitRender
from app.models.user import User, UserProfile
from app.models.wear_log import WearLog, WearLogItem
from app.services.image_service import ImageService

logger = structlog.get_logger(__name__)

_STORAGE_DELETE_CONCURRENCY = 16


def _collect_asset_keys(assets: list[ImageAsset]) -> list[str]:
    keys: list[str] = []
    for asset in assets:
        if asset.storage_key:
            keys.append(asset.storage_key)
        for info in (asset.variants or {}).values():
            if isinstance(info, dict) and info.get("key"):
                keys.append(str(info["key"]))
    return list(dict.fromkeys(keys))


class UserDataService:
    """Clears all wardrobe and usage records owned by a user while keeping account, profile, and settings."""

    def __init__(
        self,
        session: AsyncSession,
        images: ImageService,
        user_id: UUID,
        *,
        redis=None,
    ) -> None:
        self.session = session
        self.images = images
        self.user_id = user_id
        self.redis = redis

    async def clear_user_data(self) -> dict:
        # Serialize per-user mutations using the same User -> UserProfile lock order as other services.
        await self.session.get(User, self.user_id, with_for_update=True, populate_existing=True)
        profile = await self.session.get(
            UserProfile, self.user_id, with_for_update=True, populate_existing=True
        )
        preserved_portrait_id = profile.portrait_image_id if profile else None

        # Snapshot storage keys before committing so files are removed only after DB commit succeeds.
        asset_select = select(ImageAsset).where(ImageAsset.user_id == self.user_id)
        if preserved_portrait_id is not None:
            asset_select = asset_select.where(ImageAsset.id != preserved_portrait_id)
        assets_to_delete = list((await self.session.execute(asset_select)).scalars().all())
        storage_keys = _collect_asset_keys(assets_to_delete)

        user_item_ids = select(Item.id).where(Item.user_id == self.user_id)
        user_tag_ids = select(Tag.id).where(Tag.user_id == self.user_id)
        user_outfit_ids = select(Outfit.id).where(Outfit.user_id == self.user_id)
        user_wear_log_ids = select(WearLog.id).where(WearLog.user_id == self.user_id)
        user_suggestion_ids = select(AISuggestion.id).where(AISuggestion.user_id == self.user_id)
        user_suggestion_outfit_ids = select(AISuggestionOutfit.id).where(
            AISuggestionOutfit.suggestion_id.in_(user_suggestion_ids)
        )

        # Delete in strict foreign-key topological order (children before parents).
        await self.session.execute(
            delete(AIFeedback).where(
                or_(
                    AIFeedback.user_id == self.user_id,
                    AIFeedback.suggestion_outfit_id.in_(user_suggestion_outfit_ids),
                    AIFeedback.disliked_item_id.in_(user_item_ids),
                )
            )
        )
        await self.session.execute(
            delete(AISuggestionItem).where(
                or_(
                    AISuggestionItem.suggestion_outfit_id.in_(user_suggestion_outfit_ids),
                    AISuggestionItem.item_id.in_(user_item_ids),
                )
            )
        )
        await self.session.execute(
            delete(AISuggestionOutfit).where(
                or_(
                    AISuggestionOutfit.suggestion_id.in_(user_suggestion_ids),
                    AISuggestionOutfit.adopted_outfit_id.in_(user_outfit_ids),
                )
            )
        )
        await self.session.execute(delete(AISuggestion).where(AISuggestion.user_id == self.user_id))

        await self.session.execute(
            delete(WearLogItem).where(
                or_(
                    WearLogItem.wear_log_id.in_(user_wear_log_ids),
                    WearLogItem.item_id.in_(user_item_ids),
                )
            )
        )
        wear_logs_res = await self.session.execute(
            delete(WearLog).where(WearLog.user_id == self.user_id)
        )

        await self.session.execute(
            delete(OutfitLayer).where(
                or_(
                    OutfitLayer.outfit_id.in_(user_outfit_ids),
                    OutfitLayer.item_id.in_(user_item_ids),
                )
            )
        )
        # Break the Outfit <-> OutfitRender reference cycle before deleting renders and outfits.
        await self.session.execute(
            update(Outfit)
            .where(Outfit.user_id == self.user_id, Outfit.featured_render_id.is_not(None))
            .values(featured_render_id=None)
        )
        await self.session.execute(delete(OutfitRender).where(OutfitRender.user_id == self.user_id))
        outfits_res = await self.session.execute(
            delete(Outfit).where(Outfit.user_id == self.user_id)
        )

        await self.session.execute(
            delete(ItemTag).where(
                or_(
                    ItemTag.item_id.in_(user_item_ids),
                    ItemTag.tag_id.in_(user_tag_ids),
                )
            )
        )
        items_res = await self.session.execute(delete(Item).where(Item.user_id == self.user_id))
        await self.session.execute(delete(Tag).where(Tag.user_id == self.user_id))

        await self.session.execute(
            delete(AssistantMessage).where(AssistantMessage.user_id == self.user_id)
        )
        sessions_res = await self.session.execute(
            delete(AssistantSession).where(AssistantSession.user_id == self.user_id)
        )
        await self.session.execute(
            delete(AssistantDailySuggestion).where(AssistantDailySuggestion.user_id == self.user_id)
        )
        notes_res = await self.session.execute(
            delete(WardrobeNote).where(WardrobeNote.user_id == self.user_id)
        )
        await self.session.execute(delete(Job).where(Job.user_id == self.user_id))

        asset_delete = delete(ImageAsset).where(ImageAsset.user_id == self.user_id)
        if preserved_portrait_id is not None:
            asset_delete = asset_delete.where(ImageAsset.id != preserved_portrait_id)
        images_res = await self.session.execute(asset_delete)

        await self.session.commit()

        failed_files = await self._delete_storage_keys(storage_keys)
        await self._clear_redis_caches()

        deleted = {
            "items": int(items_res.rowcount or 0),
            "outfits": int(outfits_res.rowcount or 0),
            "wear_logs": int(wear_logs_res.rowcount or 0),
            "notes": int(notes_res.rowcount or 0),
            "assistant_sessions": int(sessions_res.rowcount or 0),
            "images": int(images_res.rowcount or 0),
        }
        logger.info(
            "user_data_cleared",
            user_id=str(self.user_id),
            failed_storage_files=failed_files,
            **deleted,
        )
        return {"ok": True, "deleted": deleted}

    async def _delete_storage_keys(self, keys: list[str]) -> int:
        if not keys:
            return 0
        sem = asyncio.Semaphore(_STORAGE_DELETE_CONCURRENCY)
        failed = 0

        async def _remove(key: str) -> None:
            nonlocal failed
            async with sem:
                try:
                    await self.images.storage.delete(key)
                except Exception as exc:
                    failed += 1
                    logger.warning(
                        "user_data_storage_delete_failed",
                        user_id=str(self.user_id),
                        storage_key=key,
                        error=str(exc),
                    )

        await asyncio.gather(*(_remove(k) for k in keys))
        return failed

    async def _clear_redis_caches(self) -> None:
        if self.redis is None:
            return
        uid = str(self.user_id)
        # Clear data caches only; keep rate-limit and daily AI quota counters intact.
        patterns = (
            f"styling_cache:{uid}:*",
            f"assistant_daily_warmed:{uid}:*",
            f"assistant_daily_backoff:{uid}:*",
        )
        try:
            keys_to_delete: list[str] = []
            for pattern in patterns:
                async for key in self.redis.scan_iter(match=pattern, count=100):
                    keys_to_delete.append(key)
            if keys_to_delete:
                await self.redis.delete(*keys_to_delete)
        except Exception as exc:
            logger.warning("user_data_redis_cleanup_failed", user_id=uid, error=str(exc))
