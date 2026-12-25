from __future__ import annotations

from app.config import Settings
from app.providers.image_gen.factory import build_image_gen_provider
from app.providers.segmentation.base import SegmentationProvider
from app.providers.segmentation.image_gen_cutout import ImageGenSegmentationProvider
from app.providers.segmentation.rembg_local import PassthroughProvider, RembgLocalProvider


def build_segmentation_provider(settings: Settings) -> SegmentationProvider:
    kind = settings.effective_segmentation_provider
    if kind == "passthrough":
        return PassthroughProvider()
    if kind == "rembg_local":
        return RembgLocalProvider(
            model_name=settings.SEGMENTATION_MODEL,
            model_cache_dir=settings.SEGMENTATION_MODEL_CACHE_DIR,
        )
    if kind == "image_gen":
        return ImageGenSegmentationProvider(settings, build_image_gen_provider(settings))
    raise ValueError(f"未知的抠图 Provider: {settings.SEGMENTATION_PROVIDER}")
