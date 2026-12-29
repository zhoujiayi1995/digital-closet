from __future__ import annotations

from collections.abc import AsyncIterator
from dataclasses import dataclass, field


class ToolsUnsupportedError(RuntimeError):
    """Raised when the upstream chat model rejects OpenAI tools / function calling."""


@dataclass
class StylingRequest:
    candidates: list[dict]
    weather: dict
    occasion: str
    must_include_ids: list[str]
    style_hints: list[str]
    count: int
    target_date: str = ""
    city_name: str = ""
    user_note: str | None = None
    personal_notes: list[dict] = field(default_factory=list)
    few_shot_examples: list[dict] = field(default_factory=list)
    correction_feedback: list[str] = field(default_factory=list)


@dataclass
class StylingResult:
    outfits: list[dict]
    raw_response: str
    model_name: str
    prompt_tokens: int | None
    completion_tokens: int | None
    duration_ms: int
    prompt_version: str = "v2.0"


class StylingProvider:
    name: str

    async def generate_outfits(self, request: StylingRequest) -> StylingResult:
        raise NotImplementedError

    async def recognize_attributes(
        self,
        image_bytes: bytes,
        categories_hint: list[dict],
        dictionaries: dict | None = None,
    ) -> dict:
        raise NotImplementedError

    async def validate_portrait(self, image_bytes: bytes) -> dict:
        raise NotImplementedError

    async def chat_stream(
        self,
        messages: list[dict],
        *,
        tools: list[dict] | None = None,
        use_vision: bool = False,
        temperature: float = 0.6,
        timeout_seconds: float | None = None,
        thinking: bool = False,
        thinking_depth: str | None = None,
    ) -> AsyncIterator[dict]:
        raise NotImplementedError
        yield {}  # pragma: no cover

    async def generate_daily_suggestions(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        temperature: float = 0.75,
        timeout_seconds: float | None = None,
    ) -> dict:
        raise NotImplementedError

    async def health_check(self) -> bool:
        return False
