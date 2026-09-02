from __future__ import annotations

from app.config import Settings
from app.providers.segmentation.base import SegmentationProvider
from app.providers.segmentation.rembg_local import PassthroughProvider, RembgLocalProvider


def build_segmentation_provider(settings: Settings) -> SegmentationProvider:
    if settings.SEGMENTATION_PROVIDER == "passthrough":
        return PassthroughProvider()
    try:
        return RembgLocalProvider(
            model_name=settings.SEGMENTATION_MODEL,
            model_cache_dir=settings.SEGMENTATION_MODEL_CACHE_DIR,
        )
    except Exception:
        return PassthroughProvider()
