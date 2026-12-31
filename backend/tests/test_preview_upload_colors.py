import io
from types import SimpleNamespace

from PIL import Image

from app.core.errors import ValidationFailed
from app.services.image_service import ImageService
from app.services.item_service import preview_upload_colors


def _jpeg(color: str, size=(120, 160)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, format="JPEG")
    return buf.getvalue()


def _garment_on_backdrop() -> bytes:
    photo = Image.new("RGB", (350, 450), "#faf9f6")
    photo.paste("#1A1A1A", (95, 48, 255, 401))
    buf = io.BytesIO()
    photo.save(buf, format="JPEG")
    return buf.getvalue()


def _service() -> ImageService:
    return ImageService(SimpleNamespace(UPLOAD_MAX_DIMENSION=1200), None)


def test_preview_upload_colors_reuses_extract_colors_for_default_names():
    images = _service()
    settings = SimpleNamespace(UPLOAD_MAX_BATCH=9, UPLOAD_MAX_FILE_SIZE=20 * 1024 * 1024)
    photo = _garment_on_backdrop()
    prepared, *_ = images.prepare_upload(photo)
    expected_key, _ = images.extract_colors(prepared)

    result = preview_upload_colors(images, settings, [photo])

    assert expected_key == "black"
    assert result == [{"primary_color": {"key": "black", "name_zh": "黑色", "hex": "#1A1A1A", "group": "neutral"}}]


def test_preview_upload_colors_returns_null_when_extract_colors_has_no_confident_color():
    images = _service()
    settings = SimpleNamespace(UPLOAD_MAX_BATCH=9, UPLOAD_MAX_FILE_SIZE=20 * 1024 * 1024)
    blank = _jpeg("white")
    prepared, *_ = images.prepare_upload(blank)
    assert images.extract_colors(prepared)[0] is None

    result = preview_upload_colors(images, settings, [blank])

    assert result == [{"primary_color": None}]


def test_preview_upload_colors_rejects_empty_or_oversized_batches():
    images = _service()
    settings = SimpleNamespace(UPLOAD_MAX_BATCH=1, UPLOAD_MAX_FILE_SIZE=20 * 1024 * 1024)

    try:
        preview_upload_colors(images, settings, [])
        raise AssertionError("empty preview should fail")
    except ValidationFailed as exc:
        assert "请选择图片" in exc.message

    try:
        preview_upload_colors(images, settings, [_jpeg("black"), _jpeg("white")])
        raise AssertionError("oversized batch should fail")
    except ValidationFailed as exc:
        assert "一次最多上传" in exc.message
