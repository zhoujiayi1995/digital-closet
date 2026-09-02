from app.config import Settings
from app.providers.styling.base import StylingProvider
from app.providers.styling.openai_compatible import OpenAICompatibleProvider


def build_styling_provider(settings: Settings) -> StylingProvider:
    return OpenAICompatibleProvider(settings)
