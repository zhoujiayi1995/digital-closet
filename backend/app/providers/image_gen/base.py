from __future__ import annotations

from dataclasses import dataclass


class ImageGenError(Exception):
    def __init__(self, code: str, message: str) -> None:
        self.code = code
        super().__init__(message)


class ImageGenTimeout(ImageGenError):
    def __init__(self) -> None:
        super().__init__("IMAGE_GEN_TIMEOUT", "生图服务请求超时")


class ImageGenRateLimited(ImageGenError):
    def __init__(self) -> None:
        super().__init__("IMAGE_GEN_RATE_LIMITED", "生图服务繁忙，请稍后再试")


class ImageGenUnavailable(ImageGenError):
    def __init__(self, message: str = "生图服务暂不可用") -> None:
        super().__init__("IMAGE_GEN_UNAVAILABLE", message)


class ImageGenContentFiltered(ImageGenError):
    def __init__(self) -> None:
        super().__init__("IMAGE_GEN_CONTENT_FILTERED", "图片内容未通过安全审核")


@dataclass
class ImageGenResult:
    image_bytes: bytes
    width: int
    height: int
    model_name: str
    duration_ms: int


class ImageGenProvider:
    name: str

    async def edit_images(
        self,
        images: list[tuple[str, bytes, str]],
        prompt: str,
        *,
        model: str | None = None,
        size: str = "1024x1024",
        quality: str = "medium",
        background: str | None = None,
        output_format: str = "png",
        input_fidelity: str | None = None,
        timeout_seconds: float | None = None,
    ) -> ImageGenResult:
        raise NotImplementedError

    async def health_check(self) -> bool:
        return False
