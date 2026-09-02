from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class StylingRequest:
    candidates: list[dict]
    weather: dict
    occasion: str
    must_include_ids: list[str]
    style_hints: list[str]
    count: int


@dataclass
class StylingResult:
    outfits: list[dict]
    raw_response: str
    model_name: str
    prompt_tokens: int | None
    completion_tokens: int | None
    duration_ms: int


class StylingProvider:
    name: str

    async def generate_outfits(self, request: StylingRequest) -> StylingResult:
        raise NotImplementedError

    async def recognize_attributes(self, image_bytes: bytes, categories_hint: list[dict]) -> dict:
        raise NotImplementedError

    async def health_check(self) -> bool:
        return False
