from __future__ import annotations

from dataclasses import dataclass


class SegmentationError(Exception):
    def __init__(self, code: str, message: str) -> None:
        self.code = code
        super().__init__(message)


class SegmentationTimeout(SegmentationError):
    def __init__(self) -> None:
        super().__init__("SEGMENTATION_TIMEOUT", "抠图超时")


class SegmentationUnavailable(SegmentationError):
    def __init__(self) -> None:
        super().__init__("SEGMENTATION_UNAVAILABLE", "抠图服务不可用")


class SegmentationEmptyResult(SegmentationError):
    def __init__(self) -> None:
        super().__init__("SEGMENTATION_EMPTY", "未能识别出衣物主体")


@dataclass
class SegmentationResult:
    image_bytes: bytes
    width: int
    height: int
    foreground_ratio: float
    model_name: str
    duration_ms: int


class SegmentationProvider:
    name: str

    async def remove_background(self, image_bytes: bytes) -> SegmentationResult:
        raise NotImplementedError

    async def health_check(self) -> bool:
        return True
