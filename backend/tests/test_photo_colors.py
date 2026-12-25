import io
from types import SimpleNamespace

from PIL import Image

from app.services.image_service import ImageService


def test_local_color_excludes_connected_backdrop_after_jpeg():
    service = ImageService(SimpleNamespace(UPLOAD_MAX_DIMENSION=1200), None)
    photo = Image.new("RGB", (350, 450), "#faf9f6")
    photo.paste("#809ade", (95, 48, 255, 401))
    buffer = io.BytesIO()
    photo.save(buffer, "PNG")
    jpeg, *_ = service.prepare_upload(buffer.getvalue())
    assert service.extract_colors(jpeg)[0] in {"blue", "light_blue", "sky_blue", "denim"}


def test_blank_photo_has_no_confident_color_and_transparent_cutout_keeps_white():
    service = ImageService(None, None)
    for base, expected in [("white", None), ((0, 0, 0, 0), "white")]:
        photo = Image.new("RGBA", (100, 100), base)
        photo.paste("white", (20, 20, 80, 80))
        buf = io.BytesIO()
        photo.save(buf, "PNG")
        assert service.extract_colors(buf.getvalue())[0] == expected
