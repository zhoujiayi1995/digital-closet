from __future__ import annotations

import io
import math
from types import SimpleNamespace
from uuid import uuid4

import pytest
from PIL import Image

from app.config import Settings
from app.domain.enums import (
    CANVAS_BACKGROUND_SPECS,
    CANVAS_BACKGROUNDS,
    LEGACY_CANVAS_BACKGROUND_MAP,
    resolve_canvas_background,
    sync_canvas_background_tone,
)
from app.domain.outfit_rules import (
    CANVAS_HEIGHT,
    CANVAS_WIDTH,
    compose_outfit_layout,
    next_default_outfit_name,
    select_backdrop_for_outfit,
)
from app.services.image_service import BACKDROPS_DIR, ImageService
from app.services.serializers import resolve_outfit_cover, resolve_outfit_cover_urls


def _make_settings() -> Settings:
    return Settings(
        APP_SECRET_KEY="test-secret",
        DATABASE_URL="postgresql+asyncpg://u:p@localhost:5432/db",
    )


def _rotated_bounds(layer: dict) -> tuple[float, float, float, float]:
    rad = math.radians(abs(layer["rotation"]))
    hw = (layer["width"] * math.cos(rad) + layer["height"] * math.sin(rad)) / 2.0
    hh = (layer["width"] * math.sin(rad) + layer["height"] * math.cos(rad)) / 2.0
    return (
        layer["pos_x"] - hw,
        layer["pos_y"] - hh,
        layer["pos_x"] + hw,
        layer["pos_y"] + hh,
    )


@pytest.mark.parametrize(
    "items",
    [
        # 2 pieces: top + bottom
        [
            {"item_id": "a", "slot": "top", "width": 800, "height": 900},
            {"item_id": "b", "slot": "bottom", "width": 600, "height": 1000},
        ],
        # 3 pieces: outer + top + bottom
        [
            {"item_id": "a", "slot": "outer", "width": 750, "height": 960},
            {"item_id": "b", "slot": "top", "width": 820, "height": 900},
            {"item_id": "c", "slot": "bottom", "width": 640, "height": 1020},
        ],
        # 4 pieces: outer + top + bottom + scarf
        [
            {"item_id": "a", "slot": "outer", "width": 750, "height": 960},
            {"item_id": "b", "slot": "top", "width": 900, "height": 900},
            {"item_id": "c", "slot": "bottom", "width": 620, "height": 1000},
            {"item_id": "d", "slot": "accessory", "width": 520, "height": 880},
        ],
        # 6 pieces: full head-to-toe with shoes, bag, scarf
        [
            {"item_id": "a", "slot": "outer", "width": 780, "height": 920},
            {"item_id": "b", "slot": "top", "width": 900, "height": 900},
            {"item_id": "c", "slot": "bottom", "width": 620, "height": 1000},
            {"item_id": "d", "slot": "shoes", "width": 950, "height": 760},
            {"item_id": "e", "slot": "bag", "width": 700, "height": 880},
            {"item_id": "f", "slot": "accessory", "width": 540, "height": 860},
        ],
        # Onepiece + outer + shoes + bag
        [
            {"item_id": "a", "slot": "onepiece", "width": 560, "height": 1020},
            {"item_id": "b", "slot": "outer", "width": 780, "height": 900},
            {"item_id": "c", "slot": "shoes", "width": 920, "height": 700},
            {"item_id": "d", "slot": "bag", "width": 760, "height": 760},
        ],
    ],
)
def test_compose_outfit_layout_preserves_aspect_and_safe_bounds(items: list[dict]):
    layers = compose_outfit_layout(items)
    assert len(layers) == len(items)
    src_by_id = {it["item_id"]: it for it in items}

    for layer in layers:
        src = src_by_id[layer["item_id"]]
        expected_aspect = src["width"] / src["height"]
        actual_aspect = layer["width"] / layer["height"]
        assert abs(actual_aspect - expected_aspect) / expected_aspect < 0.02

        x0, y0, x1, y1 = _rotated_bounds(layer)
        assert x0 >= 0.0 and y0 >= 0.0
        assert x1 <= CANVAS_WIDTH and y1 <= CANVAS_HEIGHT

    z_values = [l["z_index"] for l in layers]
    assert z_values == list(range(1, len(items) + 1))


def test_all_paired_backdrops_exist_and_match_canvas_dimensions():
    assert len(CANVAS_BACKGROUND_SPECS) == 10
    groups: dict[str, set[str]] = {}
    for key, (_, _, group, tone) in CANVAS_BACKGROUND_SPECS.items():
        assert len(key) <= 16
        groups.setdefault(group, set()).add(tone)
        path = BACKDROPS_DIR / f"{key}.webp"
        assert path.is_file(), f"Missing backdrop asset: {path}"
        with Image.open(path) as im:
            assert im.size == (CANVAS_WIDTH, CANVAS_HEIGHT)
            rgb = im.convert("RGB")
            sample = rgb.resize((64, 86))
            raw = sample.tobytes()
            mean_luma = sum(raw) / len(raw)
            if tone == "dark":
                assert mean_luma < 80, f"Dark backdrop {key} too bright: {mean_luma:.1f}"
            else:
                assert mean_luma > 180, f"Light backdrop {key} too dark: {mean_luma:.1f}"

    assert set(groups.keys()) == {"grid", "blush", "neon", "pearl", "matte"}
    for group, tones in groups.items():
        assert tones == {"dark", "light"}, f"Group {group} must include both dark and light tones"

    assert resolve_canvas_background("concrete_dark") == "blush_dark"
    assert resolve_canvas_background("concrete_light") == "blush_light"
    assert resolve_canvas_background("metal_dark") == "pearl_dark"
    assert resolve_canvas_background("metal_light") == "pearl_light"
    for legacy_key, target_key in LEGACY_CANVAS_BACKGROUND_MAP.items():
        assert resolve_canvas_background(legacy_key) == target_key
        assert target_key in CANVAS_BACKGROUNDS


def test_select_backdrop_theme_tone_and_affinity():
    # Tone follows UI theme preference (dark by default, light when requested)
    all_white = [
        {"slot": "top", "primary_color": "white", "material": "cotton"},
        {"slot": "bottom", "primary_color": "off_white", "material": "cotton"},
    ]
    assert select_backdrop_for_outfit(all_white, occasions=["commute"], preferred_tone="dark").endswith("_dark")
    assert select_backdrop_for_outfit(all_white, occasions=["commute"], preferred_tone="light").endswith("_light")

    all_black = [
        {"slot": "top", "primary_color": "black", "material": "cotton"},
        {"slot": "bottom", "primary_color": "charcoal", "material": "denim"},
    ]
    assert select_backdrop_for_outfit(all_black, occasions=["casual"], preferred_tone="dark").endswith("_dark")
    assert select_backdrop_for_outfit(all_black, occasions=["casual"], preferred_tone="light").endswith("_light")

    # Romantic date knitwear picks blush family
    romantic_date = [
        {"slot": "top", "primary_color": "light_pink", "material": "knit", "tags": ["甜美"]},
        {"slot": "bottom", "primary_color": "beige", "material": "wool", "tags": ["温柔"]},
    ]
    assert select_backdrop_for_outfit(romantic_date, occasions=["date"], seasons=["spring"]) == "blush_dark"
    assert select_backdrop_for_outfit(romantic_date, occasions=["date"], seasons=["spring"], preferred_tone="light") == "blush_light"

    # Formal elegant silk outfit picks pearl family
    elegant_silk = [
        {"slot": "onepiece", "primary_color": "light_purple", "material": "silk", "tags": ["优雅"]},
        {"slot": "bag", "primary_color": "white", "material": "leather", "tags": ["轻奢"]},
    ]
    assert select_backdrop_for_outfit(elegant_silk, occasions=["formal"], seasons=["summer"]) == "pearl_dark"
    assert select_backdrop_for_outfit(elegant_silk, occasions=["formal"], seasons=["summer"], preferred_tone="light") == "pearl_light"

    # Streetwear party outfit picks neon family
    streetwear = [
        {"slot": "top", "primary_color": "green", "material": "cotton", "tags": ["街头"]},
        {"slot": "bottom", "primary_color": "gray", "material": "cotton", "tags": ["街头"]},
    ]
    assert select_backdrop_for_outfit(streetwear, occasions=["party"]) == "neon_dark"

    # Summer sporty outfit picks grid family
    sporty = [
        {"slot": "top", "primary_color": "light_blue", "material": "polyester", "seasons": ["summer"], "tags": ["运动"]},
        {"slot": "bottom", "primary_color": "blue", "material": "nylon", "seasons": ["summer"]},
    ]
    assert select_backdrop_for_outfit(sporty, occasions=["sport"], seasons=["summer"]) == "grid_dark"

    # Patterned/multicolor outfit picks clean matte family
    patterned = [
        {"slot": "top", "primary_color": "floral", "material": "silk"},
        {"slot": "bottom", "primary_color": "red", "material": "cotton"},
    ]
    assert select_backdrop_for_outfit(patterned, occasions=["casual"]) == "matte_dark"


@pytest.mark.asyncio
@pytest.mark.parametrize("bg_key", ["grid_dark", "blush_dark", "pearl_light", "concrete_light", "metal_dark", "sand"])
async def test_render_outfit_cover_uses_backdrop_and_shadows(bg_key: str):
    settings = _make_settings()
    svc = ImageService(settings, storage=None)  # type: ignore[arg-type]

    item_id = uuid4()
    garment = Image.new("RGBA", (300, 420), (0, 0, 0, 0))
    # Draw an opaque centered rectangle inside transparent cutout
    for y in range(40, 380):
        for x in range(40, 260):
            garment.putpixel((x, y), (35, 50, 95, 255))
    buf = io.BytesIO()
    garment.save(buf, format="PNG")

    outfit = SimpleNamespace(
        canvas_background=bg_key,
        layers=[
            SimpleNamespace(
                item_id=item_id,
                z_index=1,
                pos_x=540,
                pos_y=700,
                width=420,
                height=588,
                rotation=0,
                flip_h=False,
            )
        ],
    )
    rendered = await svc.render_outfit_cover(outfit, {}, {item_id: buf.getvalue()})
    out = Image.open(io.BytesIO(rendered))
    assert out.size == (1080, 1440)
    assert out.format == "WEBP"


def test_resolve_outfit_cover_prefers_succeeded_ai_render():
    settings = _make_settings()
    user_id = uuid4()
    collage_id = uuid4()
    ai_id = uuid4()

    outfit_with_ai = SimpleNamespace(
        cover_image_id=collage_id,
        cover_image=None,
        featured_render=SimpleNamespace(status="succeeded", mode="model", image_asset_id=ai_id, image_asset=None),
    )
    active, collage, is_ai, mode = resolve_outfit_cover(settings, outfit_with_ai, user_id, size="600")
    assert is_ai is True
    assert mode == "model"
    assert str(ai_id) in (active or "")
    assert str(collage_id) in (collage or "")

    outfit_pending_ai = SimpleNamespace(
        cover_image_id=collage_id,
        cover_image=None,
        featured_render=SimpleNamespace(status="processing", mode="model", image_asset_id=None, image_asset=None),
    )
    active2, _, is_ai2, mode2 = resolve_outfit_cover(settings, outfit_pending_ai, user_id, size="600")
    assert is_ai2 is False
    assert mode2 is None
    assert str(collage_id) in (active2 or "")


def test_next_default_outfit_name_increments_per_day_and_ignores_unrelated():
    assert next_default_outfit_name([], "12-28") == "灵感搭配1 12-28"
    assert next_default_outfit_name(["灵感搭配1 12-28"], "12-28") == "灵感搭配2 12-28"
    assert (
        next_default_outfit_name(
            [
                "灵感搭配1 12-27",
                "灵感搭配9 12-27",
                "灵感搭配 12-28 14:15",
                "未命名搭配 12-28",
                "周末通勤穿搭",
            ],
            "12-28",
        )
        == "灵感搭配1 12-28"
    )
    assert next_default_outfit_name(["灵感搭配1 12-28", "灵感搭配3 12-28"], "12-28") == "灵感搭配4 12-28"


def test_sync_canvas_background_tone_pairs_style_groups():
    assert sync_canvas_background_tone("grid_dark", "light") == "grid_light"
    assert sync_canvas_background_tone("grid_light", "dark") == "grid_dark"
    assert sync_canvas_background_tone("blush_dark", "light") == "blush_light"
    assert sync_canvas_background_tone("pearl_light", "dark") == "pearl_dark"
    assert sync_canvas_background_tone("concrete_dark", "light") == "blush_light"
    assert sync_canvas_background_tone("metal_dark", "light") == "pearl_light"
    assert sync_canvas_background_tone("sand", "dark") == "pearl_dark"
    assert sync_canvas_background_tone("sand", "light") == "pearl_light"


@pytest.mark.asyncio
async def test_store_outfit_cover_variants_renders_dark_and_light_backdrops():
    settings = _make_settings()
    stored: dict[str, bytes] = {}

    class _MemStorage:
        async def put(self, key: str, data: bytes, content_type: str) -> str:
            stored[key] = data
            return key

    svc = ImageService(settings, storage=_MemStorage())  # type: ignore[arg-type]
    user_id = uuid4()
    cover_id = uuid4()
    item_id = uuid4()
    garment = Image.new("RGBA", (200, 260), (0, 0, 0, 0))
    for y in range(60, 200):
        for x in range(60, 140):
            garment.putpixel((x, y), (40, 60, 100, 255))
    buf = io.BytesIO()
    garment.save(buf, format="PNG")

    outfit = SimpleNamespace(
        canvas_background="grid_dark",
        layers=[
            SimpleNamespace(
                item_id=item_id,
                z_index=1,
                pos_x=540,
                pos_y=700,
                width=360,
                height=480,
                rotation=0,
                flip_h=False,
            )
        ],
    )
    key, file_size, variants = await svc.store_outfit_cover_variants(
        user_id, cover_id, outfit, {}, {item_id: buf.getvalue()}
    )
    assert key in stored
    assert file_size > 0
    for size in settings.image_size_list:
        s = str(size)
        assert s in variants
        assert f"{s}_dark" in variants
        assert f"{s}_light" in variants
        # Primary tone ('dark') aliases base size key without duplicating stored files
        assert variants[f"{s}_dark"]["key"] == variants[s]["key"]
        assert variants[f"{s}_light"]["key"] != variants[s]["key"]

    dark_img = Image.open(io.BytesIO(stored[variants["600_dark"]["key"]])).convert("RGB")
    light_img = Image.open(io.BytesIO(stored[variants["600_light"]["key"]])).convert("RGB")
    dark_luma = sum(dark_img.getpixel((10, 10))) / 3
    light_luma = sum(light_img.getpixel((10, 10))) / 3
    assert dark_luma < 80
    assert light_luma > 180


def test_resolve_outfit_cover_urls_handles_dual_tone_legacy_and_ai():
    settings = _make_settings()
    user_id = uuid4()
    collage_id = uuid4()
    ai_id = uuid4()

    dual_outfit = SimpleNamespace(
        cover_image_id=collage_id,
        cover_image=SimpleNamespace(
            id=collage_id,
            variants={
                "600": {"key": "k_base"},
                "600_dark": {"key": "k_base"},
                "600_light": {"key": "k_light"},
            },
        ),
        featured_render=None,
    )
    urls = resolve_outfit_cover_urls(settings, dual_outfit, user_id, size="600")
    assert urls is not None
    assert f"/{collage_id}/600_dark.webp?" in urls["dark"]
    assert f"/{collage_id}/600_light.webp?" in urls["light"]

    legacy_outfit = SimpleNamespace(
        cover_image_id=collage_id,
        cover_image=SimpleNamespace(id=collage_id, variants={"600": {"key": "k_only"}}),
        featured_render=None,
    )
    legacy_urls = resolve_outfit_cover_urls(settings, legacy_outfit, user_id, size="600")
    assert legacy_urls is not None
    assert f"/{collage_id}/600.webp?" in legacy_urls["dark"]
    assert f"/{collage_id}/600.webp?" in legacy_urls["light"]

    ai_outfit = SimpleNamespace(
        cover_image_id=collage_id,
        cover_image=dual_outfit.cover_image,
        featured_render=SimpleNamespace(status="succeeded", mode="model", image_asset_id=ai_id, image_asset=None),
    )
    ai_urls = resolve_outfit_cover_urls(settings, ai_outfit, user_id, size="600")
    assert ai_urls is not None
    assert f"/{ai_id}/600.webp?" in ai_urls["dark"]
    assert ai_urls["dark"] == ai_urls["light"]
