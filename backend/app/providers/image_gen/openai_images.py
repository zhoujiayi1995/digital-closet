from __future__ import annotations

import asyncio
import base64
import io
import socket
import time
from ipaddress import ip_address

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


async def _bounded_body(response: httpx.Response, limit: int) -> bytes:
    # Identity encoding keeps the wire and decoded limits identical.
    if response.headers.get("content-encoding", "identity").lower() != "identity":
        raise ImageGenError("IMAGE_GEN_DECODE_ERROR", "生图响应压缩格式不受支持")
    length = response.headers.get("content-length", "")
    if length.isdecimal() and (len(length) > 20 or int(length) > limit):
        raise ImageGenError("IMAGE_GEN_TOO_LARGE", "生图响应过大")
    result = bytearray()
    async for chunk in response.aiter_bytes():
        if len(result) + len(chunk) > limit:
            raise ImageGenError("IMAGE_GEN_TOO_LARGE", "生图响应过大")
        result.extend(chunk)
    return bytes(result)


async def _post_edit(client: httpx.AsyncClient, url: str, limit: int, **kwargs) -> httpx.Response:
    async with client.stream("POST", url, **kwargs) as response:
        # Allow Base64 expansion plus JSON metadata, also on provider fallback.
        cap = (limit + 2) // 3 * 4 + 65536 if response.is_success else 65536
        body = await _bounded_body(response, cap)
        return httpx.Response(response.status_code, content=body)


def _image_size(raw: bytes, pixel_limit: int) -> tuple[int, int]:
    try:
        with Image.open(io.BytesIO(raw), formats=["JPEG", "PNG", "WEBP"]) as img:
            if img.width * img.height > pixel_limit or getattr(img, "is_animated", False):
                raise ImageGenError("IMAGE_GEN_TOO_LARGE", "生成图片像素超限或包含多帧")
            img.load()
            return img.size
    except (Image.DecompressionBombError, OSError, ValueError, SyntaxError) as exc:
        raise ImageGenError("IMAGE_GEN_DECODE_ERROR", "生成图片无效") from exc


async def _public_address(host: str) -> str:
    records = await asyncio.get_running_loop().getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    addresses = [ip_address(str(record[4][0])) for record in records]
    if not addresses or any(not addr.is_global or addr.is_multicast for addr in addresses):
        raise ImageGenError("IMAGE_GEN_BAD_URL", "生图下载地址不受信任")
    return str(addresses[0])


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
        headers = {
            "Authorization": f"Bearer {self.settings.IMAGE_GEN_API_KEY}",
            "Accept-Encoding": "identity",
        }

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
        req_timeout = float(
            timeout_seconds if timeout_seconds is not None else self.settings.IMAGE_GEN_TIMEOUT
        )
        timeout = httpx.Timeout(req_timeout, connect=15.0)
        last_exc: Exception | None = None

        async with httpx.AsyncClient(timeout=timeout) as client:
            for attempt in range(max_retries + 1):
                try:
                    resp = await _post_edit(
                        client,
                        url,
                        self.settings.IMAGE_GEN_MAX_BYTES,
                        headers=headers,
                        data=form_data,
                        files=files,
                    )
                except httpx.TimeoutException as exc:
                    last_exc = ImageGenTimeout()
                    logger.warning(
                        "image_gen_timeout",
                        model=target_model,
                        attempt=attempt + 1,
                        timeout_seconds=req_timeout,
                        error=str(exc),
                    )
                    # After submission, a timeout may still mean a billable generation.
                    if attempt < max_retries and isinstance(exc, (httpx.ConnectTimeout, httpx.PoolTimeout)):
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
                    if attempt < max_retries and isinstance(exc, httpx.ConnectError):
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
                        attempt=attempt + 1,
                    )
                    raise last_exc

                if resp.status_code >= 400:
                    detail = _extract_error_detail(resp)
                    lower = detail.lower()
                    if "input_fidelity" in form_data and (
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
                    ):
                        logger.warning(
                            "image_gen_input_fidelity_fallback",
                            model=target_model,
                            detail=detail[:200],
                        )
                        form_data.pop("input_fidelity", None)
                        try:
                            resp = await _post_edit(
                                client,
                                url,
                                self.settings.IMAGE_GEN_MAX_BYTES,
                                headers=headers,
                                data=form_data,
                                files=files,
                            )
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
                                for k in (
                                    "safety",
                                    "policy",
                                    "content_policy",
                                    "moderation",
                                    "blocked",
                                )
                            ):
                                raise ImageGenContentFiltered()
                            raise ImageGenError(
                                "IMAGE_GEN_BAD_REQUEST", f"生图请求被拒绝: {detail[:200]}"
                            )
                    else:
                        if any(
                            k in lower
                            for k in ("safety", "policy", "content_policy", "moderation", "blocked")
                        ):
                            raise ImageGenContentFiltered()
                        raise ImageGenError(
                            "IMAGE_GEN_BAD_REQUEST", f"生图请求被拒绝: {detail[:200]}"
                        )

                try:
                    payload = resp.json()
                except (ValueError, RecursionError) as exc:
                    raise ImageGenError("IMAGE_GEN_DECODE_ERROR", "生图响应格式异常") from exc
                raw_bytes = await self._decode_image(client, payload)
                width, height = await asyncio.to_thread(
                    _image_size, raw_bytes, self.settings.IMAGE_GEN_MAX_PIXELS
                )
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
        data_list = payload.get("data") if isinstance(payload, dict) else None
        if not isinstance(data_list, list) or not data_list or not isinstance(data_list[0], dict):
            raise ImageGenError("IMAGE_GEN_EMPTY", "生图服务未返回图片数据")
        first = data_list[0]
        limit = self.settings.IMAGE_GEN_MAX_BYTES
        encoded = first.get("b64_json")
        if isinstance(encoded, str) and encoded:
            if len(encoded) > (limit + 2) // 3 * 4:
                raise ImageGenError("IMAGE_GEN_TOO_LARGE", "生成图片过大")
            try:
                data = base64.b64decode(encoded, validate=True)
            except ValueError as exc:
                raise ImageGenError("IMAGE_GEN_DECODE_ERROR", "无法解码返回图片") from exc
            if len(data) > limit:
                raise ImageGenError("IMAGE_GEN_TOO_LARGE", "生成图片过大")
            return data
        raw_url = first.get("url")
        if not isinstance(raw_url, str) or not raw_url:
            raise ImageGenError("IMAGE_GEN_EMPTY", "生图响应缺少 b64_json 与 url")
        try:
            url = httpx.URL(raw_url)
            allowed = {
                h.strip().lower()
                for h in self.settings.IMAGE_GEN_DOWNLOAD_HOSTS.split(",")
                if h.strip()
            }
            allowed.add(httpx.URL(self.settings.IMAGE_GEN_BASE_URL).host)
            if (
                url.scheme != "https"
                or not url.host
                or url.host not in allowed
                or url.userinfo
                or url.port not in (None, 443)
            ):
                raise ImageGenError("IMAGE_GEN_BAD_URL", "生图下载来源不受信任")
            # Pin the checked address, retaining the original TLS and HTTP hostname.
            async with asyncio.timeout(30):
                address = await _public_address(url.host)
                async with client.stream(
                    "GET",
                    url.copy_with(host=address),
                    follow_redirects=False,
                    headers={"Host": url.host, "Accept-Encoding": "identity"},
                    extensions={"sni_hostname": url.host},
                ) as response:
                    if response.status_code != 200:
                        raise ImageGenUnavailable(f"下载生成图片失败 ({response.status_code})")
                    return await _bounded_body(response, limit)
        except (OSError, httpx.HTTPError, httpx.InvalidURL, ValueError) as exc:
            raise ImageGenUnavailable("下载生成图片失败") from exc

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
