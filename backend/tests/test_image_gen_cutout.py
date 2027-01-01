from __future__ import annotations

import base64
import io

import httpx
import pytest
from PIL import Image, ImageDraw

from app.config import Settings
from app.providers.image_gen.base import (
    ImageGenContentFiltered,
    ImageGenResult,
    ImageGenUnavailable,
)
from app.providers.image_gen.openai_images import OpenAIImageGenProvider
from app.providers.segmentation.base import SegmentationEmptyResult, SegmentationUnavailable
from app.providers.segmentation.image_gen_cutout import ImageGenSegmentationProvider
from app.services.image_service import ImageService


def _make_settings(**overrides) -> Settings:
    base = {
        "APP_SECRET_KEY": "test-secret",
        "DATABASE_URL": "postgresql+asyncpg://u:p@localhost:5432/db",
        "IMAGE_GEN_ENABLED": True,
        "IMAGE_GEN_BASE_URL": "https://api.packycode.com/v1",
        "IMAGE_GEN_API_KEY": "sk-test-packy",
        "IMAGE_GEN_MODEL": "gpt-image-2.6-flare",
        "IMAGE_GEN_MAX_RETRIES": 1,
        "IMAGE_GEN_ALPHA_FALLBACK": True,
    }
    base.update(overrides)
    return Settings(**base)


def _png_bytes(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _transparent_garment_png() -> bytes:
    img = Image.new("RGBA", (120, 120), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.rectangle([30, 20, 90, 100], fill=(40, 80, 160, 255))
    return _png_bytes(img)


def _opaque_white_bg_garment_with_white_button_png() -> bytes:
    img = Image.new("RGBA", (120, 120), (255, 255, 255, 255))
    draw = ImageDraw.Draw(img)
    draw.rectangle([25, 20, 95, 100], fill=(30, 45, 90, 255))
    # Interior white button must NOT be removed by border flood-fill
    draw.ellipse([54, 54, 66, 66], fill=(255, 255, 255, 255))
    return _png_bytes(img)


@pytest.mark.asyncio
async def test_openai_images_single_b64_and_multi_url(monkeypatch):
    sample_png = _transparent_garment_png()
    b64 = base64.b64encode(sample_png).decode()
    captured_requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured_requests.append(request)
        if request.url.path.endswith("/images/edits"):
            body = request.content.decode("latin1")
            if 'name="image[]"' in body:
                return httpx.Response(200, json={"data": [{"url": "https://cdn.packy.test/out.png"}]})
            return httpx.Response(200, json={"data": [{"b64_json": b64}]})
        if request.url.path == "/out.png":
            assert request.url.host == "93.184.216.34"
            assert request.headers["host"] == request.extensions["sni_hostname"] == "cdn.packy.test"
            assert "authorization" not in request.headers
            return httpx.Response(200, content=sample_png)
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    real_client = httpx.AsyncClient

    def patched_client(*args, **kwargs):
        kwargs["transport"] = transport
        return real_client(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", patched_client)
    async def resolved(host):
        assert host == "cdn.packy.test"
        return "93.184.216.34"

    monkeypatch.setattr("app.providers.image_gen.openai_images._public_address", resolved)
    provider = OpenAIImageGenProvider(_make_settings(IMAGE_GEN_DOWNLOAD_HOSTS="cdn.packy.test"))

    res1 = await provider.edit_images(
        [("garment.jpg", b"fakejpg", "image/jpeg")],
        "cutout prompt",
        background="transparent",
    )
    assert res1.width == 120
    assert res1.height == 120
    assert res1.model_name == "gpt-image-2.6-flare"
    req1_body = captured_requests[0].content.decode("latin1")
    assert 'name="image"' in req1_body
    assert 'name="background"' in req1_body and "transparent" in req1_body

    res2 = await provider.edit_images(
        [("item_1.png", sample_png, "image/png"), ("item_2.png", sample_png, "image/png")],
        "lookbook prompt",
        size="1024x1536",
    )
    assert res2.width == 120
    req2_body = captured_requests[1].content.decode("latin1")
    assert req2_body.count('name="image[]"') == 2


@pytest.mark.asyncio
async def test_openai_images_errors(monkeypatch):
    provider_no_key = OpenAIImageGenProvider(_make_settings(IMAGE_GEN_API_KEY=""))
    with pytest.raises(ImageGenUnavailable):
        await provider_no_key.edit_images([("a.jpg", b"x", "image/jpeg")], "p")

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(400, json={"error": {"message": "Blocked by safety content_policy"}})

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        httpx, "AsyncClient", lambda *a, **kw: real_client(*a, transport=httpx.MockTransport(handler), **kw)
    )
    provider = OpenAIImageGenProvider(_make_settings())
    with pytest.raises(ImageGenContentFiltered):
        await provider.edit_images([("a.jpg", b"x", "image/jpeg")], "p")


@pytest.mark.asyncio
async def test_openai_images_input_fidelity_passthrough_and_fallback(monkeypatch):
    sample_png = _transparent_garment_png()
    b64 = base64.b64encode(sample_png).decode()
    seen_bodies: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = request.content.decode("latin1")
        seen_bodies.append(body)
        if 'name="input_fidelity"' in body:
            return httpx.Response(400, json={"error": {"message": "Unknown parameter: 'input_fidelity'"}})
        return httpx.Response(200, json={"data": [{"b64_json": b64}]})

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        httpx, "AsyncClient", lambda *a, **kw: real_client(*a, transport=httpx.MockTransport(handler), **kw)
    )
    provider = OpenAIImageGenProvider(_make_settings())
    res = await provider.edit_images(
        [("portrait.png", sample_png, "image/png"), ("item.png", sample_png, "image/png")],
        "portrait prompt",
        model="gpt-image-1.5",
        quality="high",
        input_fidelity="high",
    )
    assert res.width == 120
    assert len(seen_bodies) == 2
    assert 'name="input_fidelity"' in seen_bodies[0]
    assert 'name="input_fidelity"' not in seen_bodies[1]


class _StubImageGen:
    def __init__(self, payload: bytes):
        self.payload = payload

    async def edit_images(self, images, prompt, **kwargs) -> ImageGenResult:
        img = Image.open(io.BytesIO(self.payload))
        return ImageGenResult(
            image_bytes=self.payload,
            width=img.width,
            height=img.height,
            model_name=kwargs.get("model") or "gpt-image-2.6-flare",
            duration_ms=123,
        )

    async def health_check(self) -> bool:
        return True


@pytest.mark.asyncio
async def test_cutout_native_transparent_and_opaque_fallback():
    settings = _make_settings()
    # 1. Native transparent PNG stays intact
    native = _transparent_garment_png()
    seg = ImageGenSegmentationProvider(settings, _StubImageGen(native))
    res = await seg.remove_background(b"orig")
    assert 0.25 < res.foreground_ratio < 0.5
    assert res.model_name == "gpt-image-2.6-flare"

    # 2. Opaque solid-white output triggers border-connected fallback strip while preserving interior white button
    opaque = _opaque_white_bg_garment_with_white_button_png()
    seg2 = ImageGenSegmentationProvider(settings, _StubImageGen(opaque))
    res2 = await seg2.remove_background(b"orig")
    assert 0.3 < res2.foreground_ratio < 0.65
    out_img = Image.open(io.BytesIO(res2.image_bytes)).convert("RGBA")
    assert out_img.getpixel((0, 0))[3] == 0
    assert out_img.getpixel((60, 60))[3] == 255  # white button inside garment preserved!

    # 3. Fully transparent image raises SegmentationEmptyResult
    empty = _png_bytes(Image.new("RGBA", (64, 64), (0, 0, 0, 0)))
    seg3 = ImageGenSegmentationProvider(settings, _StubImageGen(empty))
    with pytest.raises(SegmentationEmptyResult):
        await seg3.remove_background(b"orig")


def test_crop_and_pad_with_size_matches_actual_dimensions():
    settings = _make_settings()
    svc = ImageService(settings, storage=None)  # type: ignore[arg-type]
    out, w, h = svc.crop_and_pad_with_size(_transparent_garment_png())
    img = Image.open(io.BytesIO(out))
    assert (w, h) == img.size
    assert w < 120 and h < 120


@pytest.mark.parametrize("key,enabled", [("", True), ("   ", True), ("test", False)])
def test_unconfigured_cloud_cutout_falls_back_to_local(key, enabled):
    from app.providers.segmentation.factory import build_segmentation_provider

    settings = _make_settings(SEGMENTATION_PROVIDER="image_gen", IMAGE_GEN_API_KEY=key, IMAGE_GEN_ENABLED=enabled)
    assert settings.effective_segmentation_provider == "rembg_local"
    assert build_segmentation_provider(settings, allow_cloud=True).name == "rembg_local"


def test_cloud_cutout_requires_explicit_consent():
    from app.providers.segmentation.factory import build_segmentation_provider

    settings = _make_settings()
    assert build_segmentation_provider(settings).name == "rembg_local"
    assert build_segmentation_provider(settings, allow_cloud=True).name == "image_gen"


async def test_cpu_cutout_reuses_session_and_removes_background(monkeypatch):
    import sys
    from types import SimpleNamespace
    from unittest.mock import Mock

    from app.providers.segmentation.factory import build_segmentation_provider

    session = object()
    create = Mock(return_value=session)
    remove = Mock(return_value=_transparent_garment_png())
    monkeypatch.setitem(sys.modules, "onnxruntime", SimpleNamespace(SessionOptions=SimpleNamespace))
    monkeypatch.setitem(sys.modules, "rembg", SimpleNamespace(new_session=create, remove=remove))
    model = SimpleNamespace(is_local=lambda: True)
    monkeypatch.setitem(sys.modules, "rembg.sessions", SimpleNamespace(sessions={"isnet-general-use": model}))
    monkeypatch.setenv("U2NET_HOME", "test-models")
    provider = build_segmentation_provider(_make_settings())
    original = _opaque_white_bg_garment_with_white_button_png()
    for _ in range(2):
        result = await provider.remove_background(original)
        assert 0 < result.foreground_ratio < 1
        assert result.model_name == "isnet-general-use"
        assert Image.open(io.BytesIO(result.image_bytes)).getpixel((0, 0))[3] == 0
    create.assert_called_once()
    assert create.call_args.kwargs["providers"] == ["CPUExecutionProvider"]
    remove.assert_called_with(original, session=session)


async def test_local_cutout_rejects_remote_rembg_sessions(monkeypatch):
    import sys
    from types import SimpleNamespace
    from unittest.mock import Mock

    from app.providers.segmentation.factory import build_segmentation_provider

    create = Mock()
    monkeypatch.setitem(sys.modules, "onnxruntime", SimpleNamespace())
    monkeypatch.setitem(sys.modules, "rembg", SimpleNamespace(new_session=create))
    remote = SimpleNamespace(is_local=lambda: False)
    monkeypatch.setitem(sys.modules, "rembg.sessions", SimpleNamespace(sessions={"remote": remote}))
    provider = build_segmentation_provider(_make_settings(SEGMENTATION_MODEL="remote"))
    with pytest.raises(SegmentationUnavailable):
        await provider.remove_background(b"private photo")
    create.assert_not_called()


@pytest.mark.parametrize("failure", ["read", "gateway"])
async def test_generation_not_resubmitted_after_uncertain_response(monkeypatch, failure):
    from app.providers.image_gen import openai_images
    from app.providers.image_gen.base import ImageGenTimeout

    calls = []

    async def ambiguous(*args, **kwargs):
        calls.append(True)
        if failure == "read":
            raise httpx.ReadTimeout("lost response")
        return httpx.Response(502)

    monkeypatch.setattr(openai_images, "_post_edit", ambiguous)
    provider = OpenAIImageGenProvider(_make_settings(IMAGE_GEN_TIMEOUT=60))
    with pytest.raises(ImageGenTimeout if failure == "read" else ImageGenUnavailable):
        await provider.edit_images([("garment.jpg", b"jpg", "image/jpeg")], "cutout")
    assert len(calls) == 1
