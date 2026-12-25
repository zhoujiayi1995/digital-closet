from __future__ import annotations

import io

import structlog
from PIL import Image

from app.config import Settings
from app.providers.image_gen.base import ImageGenError, ImageGenProvider, ImageGenTimeout
from app.providers.segmentation.base import (
    SegmentationEmptyResult,
    SegmentationError,
    SegmentationProvider,
    SegmentationResult,
    SegmentationTimeout,
)
from app.services.image_service import ImageService

logger = structlog.get_logger(__name__)

CUTOUT_PROMPT = (
    "Isolate ONLY the single primary clothing item, pair of shoes, bag, or fashion accessory from this photo. "
    "Remove the background, any person, hands, mannequin, hanger, tags, shadows, and clutter completely. "
    "Present the item neatly straightened and centered from a clean front-facing e-commerce flat-lay / ghost-mannequin "
    "studio perspective with soft even lighting. "
    "Strictly preserve the exact original colors, fabric texture, pattern, prints, buttons, zippers, logos, and silhouette "
    "— do NOT redesign, recolor, or add extra items. "
    "Output on a completely transparent alpha background."
)


class ImageGenSegmentationProvider(SegmentationProvider):
    """Cloud image-generation cutout provider producing native transparent RGBA studio product PNGs."""

    name = "image_gen"

    def __init__(self, settings: Settings, image_gen: ImageGenProvider) -> None:
        self.settings = settings
        self.image_gen = image_gen

    async def remove_background(self, image_bytes: bytes) -> SegmentationResult:
        try:
            gen = await self.image_gen.edit_images(
                [("garment.jpg", image_bytes, "image/jpeg")],
                CUTOUT_PROMPT,
                model=self.settings.effective_cutout_model,
                size=self.settings.IMAGE_GEN_CUTOUT_SIZE,
                quality=self.settings.IMAGE_GEN_QUALITY,
                background="transparent",
                output_format="png",
            )
        except ImageGenTimeout as exc:
            raise SegmentationTimeout() from exc
        except ImageGenError as exc:
            raise SegmentationError(exc.code, str(exc)) from exc

        png_bytes, width, height, ratio = self._ensure_rgba_transparency(gen.image_bytes)
        if ratio < 0.01:
            raise SegmentationEmptyResult()

        return SegmentationResult(
            image_bytes=png_bytes,
            width=width,
            height=height,
            foreground_ratio=ratio,
            model_name=gen.model_name,
            duration_ms=gen.duration_ms,
        )

    def _ensure_rgba_transparency(self, raw_bytes: bytes) -> tuple[bytes, int, int, float]:
        img = Image.open(io.BytesIO(raw_bytes)).convert("RGBA")
        ratio = _opaque_ratio(img)

        # If upstream relay ignored background=transparent and returned an opaque backdrop, apply fallback strip
        if ratio > 0.98 and self.settings.IMAGE_GEN_ALPHA_FALLBACK:
            logger.warning("image_gen_cutout_opaque_fallback", initial_ratio=round(ratio, 4))
            buf_in = io.BytesIO()
            img.save(buf_in, format="PNG")
            stripped = ImageService(self.settings, storage=None).strip_solid_background_fallback(buf_in.getvalue())  # type: ignore[arg-type]
            img = Image.open(io.BytesIO(stripped)).convert("RGBA")
            ratio = _opaque_ratio(img)

        out = io.BytesIO()
        img.save(out, format="PNG")
        return out.getvalue(), img.width, img.height, ratio

    async def health_check(self) -> bool:
        return await self.image_gen.health_check()


def _opaque_ratio(img: Image.Image) -> float:
    alpha = img.getchannel("A")
    hist = alpha.histogram()
    opaque = sum(hist[8:])
    total = img.width * img.height
    return (opaque / total) if total else 0.0
