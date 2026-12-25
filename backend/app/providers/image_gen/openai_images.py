from __future__ import annotations

import asyncio
import base64
import io
import time

import httpx
import structlog
from PIL import Image

from app.config import Settings
from app.providers.image_gen.base import (
    ImageGenContentFiltered,
    ImageGenError,
    ImageGenProvider,
    ImageGenRateLimited,
    ImageGenResult,
    ImageGenTimeout,
    ImageGenUnavailable,
)

logger = structlog.get_logger(__name__)


class OpenAIImageGenProvider(ImageGenProvider):
    """OpenAI Images Edits compatible provider (e.g., PackyCode relay with gpt-image-2.6-flare)."""

    name = "openai_images"

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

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
        if not self.settings.IMAGE_GEN_ENABLED:
            raise ImageGenUnavailable("生图功能未开启")
        if not self.settings.IMAGE_GEN_API_KEY:
            raise ImageGenUnavailable("未配置 IMAGE_GEN_API_KEY")
        if not images:
            raise ImageGenError("IMAGE_GEN_BAD_REQUEST", "至少需要提供一张参考图片")

        target_model = model or self.settings.IMAGE_GEN_MODEL
        url = self.settings.IMAGE_GEN_BASE_URL.rstrip("/") + "/images/edits"
        headers = {"Authorization": f"Bearer {self.settings.IMAGE_GEN_API_KEY}"}

        form_data: dict[str, str] = {
            "model": target_model,
            "prompt": prompt,
            "size": size,
            "quality": quality,
            "output_format": output_format,
        }
        if background:
            form_data["background"] = background
        if input_fidelity:
            form_data["input_fidelity"] = input_fidelity

        # OpenAI Images Edits: single image uses "image"; multiple images use repeated "image[]"
        field_name = "image" if len(images) == 1 else "image[]"
        files = [(field_name, (filename, data, mime)) for filename, data, mime in images]

        started = time.perf_counter()
        max_retries = max(0, int(self.settings.IMAGE_GEN_MAX_RETRIES))
        req_timeout = float(timeout_seconds if timeout_seconds is not None else self.settings.IMAGE_GEN_TIMEOUT)
        timeout = httpx.Timeout(req_timeout, connect=15.0)
        last_exc: Exception | None = None

        async with httpx.AsyncClient(timeout=timeout) as client:
            for attempt in range(max_retries + 1):
                try:
                    resp = await client.post(url, headers=headers, data=form_data, files=files)
                except httpx.TimeoutException as exc:
                    last_exc = ImageGenTimeout()
                    logger.warning(
                        "image_gen_timeout",
                        model=target_model,
                        attempt=attempt + 1,
                        timeout_seconds=req_timeout,
                        error=str(exc),
                    )
                    # Don't double-wait on already-long single generation timeouts.
                    if attempt < max_retries and req_timeout < 90:
                        await asyncio.sleep(1.5 * (attempt + 1))
                        continue
                    raise last_exc from exc
                except httpx.HTTPError as exc:
                    last_exc = ImageGenUnavailable(f"生图网络请求失败: {exc}")
                    logger.warning(
                        "image_gen_http_error",
                        model=target_model,
                        attempt=attempt + 1,
                        error=str(exc),
                    )
                    if attempt < max_retries:
                        await asyncio.sleep(1.5 * (attempt + 1))
                        continue
                    raise last_exc from exc

                if resp.status_code == 429:
                    last_exc = ImageGenRateLimited()
                    if attempt < max_retries:
                        await asyncio.sleep(2.0 * (attempt + 1))
                        continue
                    raise last_exc

                if resp.status_code >= 500:
                    last_exc = ImageGenUnavailable(f"生图上游错误 ({resp.status_code})")
                    logger.warning(
                        "image_gen_upstream_5xx",
                        model=target_model,
                        status=resp.status_code,
                        body=resp.text[:300],
                        attempt=attempt + 1,
                    )
                    if attempt < max_retries:
                        await asyncio.sleep(2.0 * (attempt + 1))
                        continue
                    raise last_exc

                if resp.status_code >= 400:
                    detail = _extract_error_detail(resp)
                    lower = detail.lower()
                    if (
                        "input_fidelity" in form_data
                        and (
                            "input_fidelity" in lower
                            or any(
                                k in lower
                                for k in (
                                    "unknown parameter",
                                    "unrecognized",
                                    "extra_forbidden",
                                    "unsupported parameter",
                                    "not supported",
                                )
                            )
                        )
                    ):
                        logger.warning(
                            "image_gen_input_fidelity_fallback",
                            model=target_model,
                            detail=detail[:200],
                        )
                        form_data.pop("input_fidelity", None)
                        try:
                            resp = await client.post(url, headers=headers, data=form_data, files=files)
                        except httpx.TimeoutException as exc:
                            raise ImageGenTimeout() from exc
                        except httpx.HTTPError as exc:
                            raise ImageGenUnavailable(f"生图网络请求失败: {exc}") from exc
                        if resp.status_code >= 400:
                            detail = _extract_error_detail(resp)
                            lower = detail.lower()
                            if resp.status_code == 429:
                                raise ImageGenRateLimited()
                            if resp.status_code >= 500:
                                raise ImageGenUnavailable(f"生图上游错误 ({resp.status_code})")
                            if any(
                                k in lower
                                for k in ("safety", "policy", "content_policy", "moderation", "blocked")
                            ):
                                raise ImageGenContentFiltered()
                            raise ImageGenError("IMAGE_GEN_BAD_REQUEST", f"生图请求被拒绝: {detail[:200]}")
                    else:
                        if any(k in lower for k in ("safety", "policy", "content_policy", "moderation", "blocked")):
                            raise ImageGenContentFiltered()
                        raise ImageGenError("IMAGE_GEN_BAD_REQUEST", f"生图请求被拒绝: {detail[:200]}")

                payload = resp.json()
                raw_bytes = await self._decode_image(client, payload)
                img = Image.open(io.BytesIO(raw_bytes))
                width, height = img.size
                duration_ms = int((time.perf_counter() - started) * 1000)
                logger.info(
                    "image_gen_succeeded",
                    model=target_model,
                    input_count=len(images),
                    width=width,
                    height=height,
                    duration_ms=duration_ms,
                )
                return ImageGenResult(
                    image_bytes=raw_bytes,
                    width=width,
                    height=height,
                    model_name=target_model,
                    duration_ms=duration_ms,
                )

        raise last_exc or ImageGenUnavailable()

    async def _decode_image(self, client: httpx.AsyncClient, payload: dict) -> bytes:
        data_list = payload.get("data") or []
        if not data_list or not isinstance(data_list, list):
            raise ImageGenError("IMAGE_GEN_EMPTY", "生图服务未返回图片数据")
        first = data_list[0] or {}
        if first.get("b64_json"):
            try:
                return base64.b64decode(first["b64_json"])
            except Exception as exc:
                raise ImageGenError("IMAGE_GEN_DECODE_ERROR", "无法解码返回图片") from exc
        if first.get("url"):
            dl = await client.get(first["url"])
            if dl.status_code != 200 or not dl.content:
                raise ImageGenUnavailable(f"下载生成图片失败 ({dl.status_code})")
            return dl.content
        raise ImageGenError("IMAGE_GEN_EMPTY", "生图响应缺少 b64_json 与 url")

    async def health_check(self) -> bool:
        if not self.settings.IMAGE_GEN_ENABLED or not self.settings.IMAGE_GEN_API_KEY:
            return False
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                resp = await client.get(
                    self.settings.IMAGE_GEN_BASE_URL.rstrip("/") + "/models",
                    headers={"Authorization": f"Bearer {self.settings.IMAGE_GEN_API_KEY}"},
                )
            return resp.status_code < 500
        except Exception:
            return False


def _extract_error_detail(resp: httpx.Response) -> str:
    try:
        body = resp.json()
        err = body.get("error")
        if isinstance(err, dict):
            return str(err.get("message") or err.get("code") or body)
        if err:
            return str(err)
    except Exception:
        pass
    return resp.text[:300]
