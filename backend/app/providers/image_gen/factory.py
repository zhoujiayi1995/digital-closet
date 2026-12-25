from __future__ import annotations

from app.config import Settings
from app.providers.image_gen.base import ImageGenProvider
from app.providers.image_gen.openai_images import OpenAIImageGenProvider


def build_image_gen_provider(settings: Settings) -> ImageGenProvider:
    return OpenAIImageGenProvider(settings)
