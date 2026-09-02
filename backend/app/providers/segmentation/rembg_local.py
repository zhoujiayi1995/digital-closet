from __future__ import annotations

import asyncio
import io
import time
from functools import lru_cache

from PIL import Image

from app.providers.segmentation.base import (
    SegmentationEmptyResult,
    SegmentationProvider,
    SegmentationResult,
    SegmentationUnavailable,
)


class RembgLocalProvider(SegmentationProvider):
    name = "rembg_local"

    def __init__(self, model_name: str, model_cache_dir: str) -> None:
        self.model_name = model_name
        self.model_cache_dir = model_cache_dir
        self._session = None

    def _load(self):
        if self._session is not None:
            return self._session
        try:
            from rembg import new_session
        except ImportError as exc:
            raise SegmentationUnavailable() from exc
        self._session = new_session(self.model_name)
        return self._session

    def _run(self, image_bytes: bytes) -> SegmentationResult:
        from rembg import remove

        started = time.perf_counter()
        session = self._load()
        out = remove(image_bytes, session=session)
        duration = int((time.perf_counter() - started) * 1000)
        img = Image.open(io.BytesIO(out)).convert("RGBA")
        alpha = img.getchannel("A")
        hist = alpha.histogram()
        opaque = sum(hist[8:])
        total = img.width * img.height
        ratio = opaque / total if total else 0
        if ratio < 0.01:
            raise SegmentationEmptyResult()
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        return SegmentationResult(
            image_bytes=buf.getvalue(),
            width=img.width,
            height=img.height,
            foreground_ratio=ratio,
            model_name=self.model_name,
            duration_ms=duration,
        )

    async def remove_background(self, image_bytes: bytes) -> SegmentationResult:
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(None, self._run, image_bytes)

    async def health_check(self) -> bool:
        try:
            self._load()
            return True
        except Exception:
            return False


class PassthroughProvider(SegmentationProvider):
    """Development fallback when rembg is not installed."""

    name = "passthrough"

    async def remove_background(self, image_bytes: bytes) -> SegmentationResult:
        img = Image.open(io.BytesIO(image_bytes)).convert("RGBA")
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        return SegmentationResult(
            image_bytes=buf.getvalue(),
            width=img.width,
            height=img.height,
            foreground_ratio=1.0,
            model_name="passthrough",
            duration_ms=0,
        )
