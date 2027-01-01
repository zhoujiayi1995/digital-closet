from __future__ import annotations

import asyncio
import io
import os
import time
from concurrent.futures import ThreadPoolExecutor

from PIL import Image

from app.providers.segmentation.base import (
    SegmentationEmptyResult,
    SegmentationProvider,
    SegmentationResult,
    SegmentationUnavailable,
)

# A cancelled asyncio task cannot stop native ONNX inference. Keep even timed-out
# calls on the same thread so a second model run cannot double peak memory.
_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="rembg")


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
            import onnxruntime as ort
            from rembg import new_session
            from rembg.sessions import sessions

            if not sessions[self.model_name].is_local():
                raise SegmentationUnavailable()
            os.environ.setdefault("U2NET_HOME", self.model_cache_dir)
            options = ort.SessionOptions()
            options.intra_op_num_threads = 2
            options.inter_op_num_threads = 1
            options.enable_cpu_mem_arena = False
            self._session = new_session(
                self.model_name, sess_opts=options, providers=["CPUExecutionProvider"]
            )
        except (ImportError, KeyError, OSError, ValueError) as exc:
            raise SegmentationUnavailable() from exc
        return self._session

    def _run(self, image_bytes: bytes) -> SegmentationResult:
        started = time.perf_counter()
        session = self._load()
        from rembg import remove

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
        return SegmentationResult(
            image_bytes=out,
            width=img.width,
            height=img.height,
            foreground_ratio=ratio,
            model_name=self.model_name,
            duration_ms=duration,
        )

    async def remove_background(self, image_bytes: bytes) -> SegmentationResult:
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(_executor, self._run, image_bytes)

    async def health_check(self) -> bool:
        try:
            await asyncio.get_running_loop().run_in_executor(_executor, self._load)
            return True
        except (SegmentationUnavailable, RuntimeError):
            return False
