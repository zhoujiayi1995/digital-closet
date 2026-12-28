from __future__ import annotations

import asyncio
from uuid import UUID

import structlog
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.core.errors import AppError, ValidationFailed
from app.core.rate_limit import RateLimiter
from app.domain.categories import CATEGORY_BY_CODE, PENDING_CATEGORY_ID
from app.domain.colors import color_payload
from app.domain.recognition import (
    categories_hint_for_gender,
    recognition_dictionaries,
    resolve_category,
    resolve_color_key,
)
from app.domain.similarity import group_id
from app.models.user import UserProfile
from app.providers.styling.base import StylingProvider
from app.services.ai_preferences import require_ai
from app.services.image_service import ImageService

logger = structlog.get_logger(__name__)

# Below this the model is guessing, which usually means the photo shows no garment.
MIN_CONFIDENCE = 0.3


class ItemIdentifyService:
    """Names the garment in a photo without storing the photo or creating an item."""

    def __init__(
        self,
        session: AsyncSession,
        settings: Settings,
        images: ImageService,
        provider: StylingProvider,
        redis,
        user_id: UUID,
    ) -> None:
        self.session = session
        self.settings = settings
        self.images = images
        self.provider = provider
        self.redis = redis
        self.user_id = user_id

    async def identify(self, data: bytes) -> dict:
        await require_ai(self.session, self.user_id)
        if not self.settings.ATTRIBUTE_RECOGNITION_ENABLED or not self.settings.effective_vision_api_key:
            raise AppError("AI_NOT_CONFIGURED", "没有配置识别服务，请手动选择", 503)
        if not data:
            raise ValidationFailed("请先选择照片")
        if len(data) > self.settings.UPLOAD_MAX_FILE_SIZE:
            raise ValidationFailed("单张照片不能超过 20MB")
        prepared, *_ = self.images.prepare_upload(data)
        jpeg = self.images.prepare_vision_jpeg(prepared)
        await self._check_limits()

        profile = await self.session.get(UserProfile, self.user_id)
        hint = categories_hint_for_gender(profile.gender_preference if profile else "neutral")
        # The model call can take tens of seconds; give the connection back to the pool first.
        await self.session.commit()
        try:
            detected = await asyncio.wait_for(
                self.provider.recognize_attributes(jpeg, hint, dictionaries=recognition_dictionaries()),
                timeout=float(self.settings.STYLING_TIMEOUT),
            )
        except Exception as exc:
            logger.warning("item_identify_failed", user_id=str(self.user_id), error=repr(exc))
            raise AppError("IDENTIFY_UNAVAILABLE", "识别服务暂时没有响应，请重试或手动选择", 503) from exc
        return _to_result(detected)

    async def _check_limits(self) -> None:
        limiter = RateLimiter(self.redis)
        ok, _ = await limiter.hit(f"item_identify_min:{self.user_id}", 10, 60)
        if not ok:
            raise AppError("RATE_LIMITED", "识别太频繁了，请稍等一分钟", 429)
        limit = self.settings.CHAT_DAILY_LIMIT_PER_USER
        ok = await limiter.reserve(f"chat_day:{self.user_id}", 1, limit, 86400)
        if not ok:
            raise AppError("RATE_LIMITED", f"今日对话模型额度已达上限（{limit} 次），请手动选择", 429)


def _to_result(detected: dict) -> dict:
    try:
        confidence = float(detected.get("confidence", 0.8))
    except (TypeError, ValueError):
        confidence = 0.8
    category = resolve_category(detected.get("category_code"))
    if confidence < MIN_CONFIDENCE or not category or category.id == PENDING_CATEGORY_ID:
        return {"category": None, "color": None, "confidence": confidence}
    return {
        "category": {
            "id": category.id,
            "name_zh": category.name_zh,
            "slot_category_id": CATEGORY_BY_CODE[category.slot].id,
            "group_category_id": group_id(category.id),
        },
        "color": color_payload(resolve_color_key(detected.get("primary_color"))),
        "confidence": confidence,
    }
