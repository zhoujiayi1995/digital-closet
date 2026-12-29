from __future__ import annotations

import io
from types import SimpleNamespace
from uuid import uuid4

import pytest
from PIL import Image

from app.api.v1.meta import dictionaries
from app.config import Settings
from app.core.errors import NotFound, ValidationFailed
from app.domain.categories import CATEGORY_BY_CODE
from app.domain.enums import OutfitRenderMode
from app.domain.render_scenes import (
    FLATLAY_SCENE_PRESETS,
    MODEL_SCENE_PRESETS,
    format_render_scene_label,
    get_scene_preset,
    select_render_scene,
)
from app.providers.image_gen.base import ImageGenResult
from app.services.outfit_render_service import OutfitRenderService
from app.services.serializers import resolve_outfit_cover
from app.workers.handlers.outfit_ai_render import build_outfit_render_prompt, run_outfit_ai_render


def _snapshot(outfit, items):
    images = {}
    layers = {}
    for layer in outfit.layers:
        layer.id = uuid4()
        layers[str(layer.id)] = str(layer.item_id)
    for item in items:
        asset = item.cutout_image
        asset.id, asset.user_id, asset.deleted_at = uuid4(), outfit.user_id, None
        images[str(item.id)] = str(asset.id)
    return {"layers": layers, "images": images, "occasions": outfit.occasions}


def _make_settings() -> Settings:
    return Settings(
        APP_SECRET_KEY="test-secret",
        DATABASE_URL="postgresql+asyncpg://u:p@localhost:5432/db",
        IMAGE_GEN_ENABLED=True,
        IMAGE_GEN_API_KEY="sk-packy-test",
        IMAGE_GEN_MODEL="gpt-image-2.6-flare",
    )


def _png_bytes(color=(120, 150, 180, 255), size=(120, 160)) -> bytes:
    img = Image.new("RGBA", size, color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_build_outfit_render_prompt_flatlay_ignores_personal_info():
    descs = ["- Reference image 1: 上装 / 白色 / 棉 / 休闲衬衫", "- Reference image 2: 下装 / 黑色 / 西装裤"]
    profile = SimpleNamespace(gender_preference="female", height_cm=165, weight_kg=52, style_tags=["minimal"])

    p_flat = build_outfit_render_prompt(
        mode=OutfitRenderMode.FLATLAY,
        item_descs=descs,
        profile=profile,
        occasions=["commute"],
        scene_hint="暖光杂志风\n测试换行",
        has_portrait=True,
    )
    assert "flat-lay" in p_flat
    assert "暖光杂志风 测试换行" in p_flat
    assert "165cm" not in p_flat
    assert "52kg" not in p_flat
    assert "Subject Portrait" not in p_flat


def test_build_outfit_render_prompt_model_without_portrait():
    descs = ["- Reference image 1: 上装 / 白色 / 棉 / 休闲衬衫", "- Reference image 2: 下装 / 黑色 / 西装裤"]
    profile = SimpleNamespace(gender_preference="female", height_cm=165, weight_kg=52, style_tags=["minimal"])

    p_model = build_outfit_render_prompt(
        mode=OutfitRenderMode.MODEL,
        item_descs=descs,
        profile=profile,
        occasions=["date"],
        scene_hint=None,
        has_portrait=False,
    )
    assert "female fashion model" in p_model
    assert "165cm" in p_model
    assert "52kg" in p_model
    assert "slim proportioned build" in p_model
    assert "real stature" in p_model
    assert "minimal" in p_model or "简约" in p_model

    # Weight-only profile should still be reflected
    p_weight_only = build_outfit_render_prompt(
        mode=OutfitRenderMode.MODEL,
        item_descs=descs,
        profile=SimpleNamespace(gender_preference="male", height_cm=None, weight_kg=74, style_tags=[]),
        occasions=["casual"],
        scene_hint=None,
        has_portrait=False,
    )
    assert "74kg" in p_weight_only
    assert "real stature" in p_weight_only


def test_build_outfit_render_prompt_model_with_portrait_avoids_neutral_gender_conflict():
    descs = [
        "- Reference image 2: 外套 / 卡其 / 棉 / 风衣",
        "- Reference image 3: 下装 / 黑色 / 西装裤",
    ]
    profile = SimpleNamespace(gender_preference="neutral", height_cm=172, weight_kg=64, style_tags=["street"])

    p_portrait = build_outfit_render_prompt(
        mode=OutfitRenderMode.MODEL,
        item_descs=descs,
        profile=profile,
        occasions=["commute"],
        scene_hint=None,
        has_portrait=True,
    )
    assert "Reference image 1 (Subject Portrait)" in p_portrait
    assert "PRIMARY IDENTITY & FACE ANCHOR" in p_portrait
    assert "CRITICAL IDENTITY & FACE CONTINUITY LOCK" in p_portrait
    assert "Reference image 2: 外套" in p_portrait
    assert "172cm" in p_portrait
    assert "64kg" in p_portrait
    assert "replace ONLY the original clothing below the neck/collar" in p_portrait
    assert "Do NOT beautify" in p_portrait
    assert "facing toward the camera" in p_portrait
    # Default neutral preference, style tags, and editorial lookbook/supermodel priors must not distort facial likeness
    assert "androgynous" not in p_portrait
    assert "styling vibe:" not in p_portrait
    assert "high-fashion" not in p_portrait.lower()
    assert "editorial fashion lookbook" not in p_portrait.lower()
    assert "supermodel" not in p_portrait.lower()


@pytest.mark.asyncio
@pytest.mark.parametrize(("count", "portrait"), [(9, True), (20, True), (20, False)])
async def test_run_outfit_ai_render_preserves_all_garments_within_reference_limit(count, portrait):
    user_id = uuid4()
    outfit_id = uuid4()
    render_id = uuid4()
    portrait_id = uuid4()

    item_specs = [
        ("outer", "coat_trench", "卡其风衣", "khaki"),
        ("top", "knit_thin", "米白针织衫", "off_white"),
        ("bottom", "trousers_wide", "黑阔腿裤", "black"),
        ("shoes", "skate", "白板鞋", "white"),
        ("bag", "tote", "黑托特包", "black"),
        ("accessory", "scarf_wool", "蓝围巾", "navy"),
        ("accessory", "belt_leather", "皮带", "brown"),
        ("accessory", "cap", "棒球帽", "gray"),
        ("accessory", "sunglasses", "墨镜", "black"),
    ]
    item_specs.extend(("accessory", "cap", f"测试帽子{i}", "gray") for i in range(9, count))
    items = []
    layers = []
    stored: dict[str, bytes] = {"portrait.jpg": _png_bytes((220, 180, 150, 255), size=(400, 600))}
    for idx, (_, code, name, color) in enumerate(item_specs):
        iid = uuid4()
        key = f"item_{idx}.png"
        stored[key] = _png_bytes((20 + idx * 10, 40, 60, 255))
        items.append(
            SimpleNamespace(
                id=iid,
                name=name,
                category_id=CATEGORY_BY_CODE[code].id,
                primary_color=color,
                material="cotton",
                cutout_image=SimpleNamespace(storage_key=key),
                original_image=None,
            )
        )
        layers.append(SimpleNamespace(item_id=iid))

    outfit = SimpleNamespace(
        id=outfit_id,
        user_id=user_id,
        occasions=["commute"],
        featured_render_id=None,
        layers=list(reversed(layers)),
    )
    render = SimpleNamespace(
        id=render_id,
        user_id=user_id,
        outfit_id=outfit_id,
        mode="model",
        scene_hint="东京极简影棚",
        used_portrait=False,
        status="queued",
        image_asset_id=None,
        model_name=None,
        duration_ms=None,
        error_code=None,
        error_message=None,
    )
    portrait_asset = SimpleNamespace(id=portrait_id, storage_key="portrait.jpg", deleted_at=None)
    profile = SimpleNamespace(
        gender_preference="male",
        height_cm=178,
        weight_kg=70,
        style_tags=["minimal"],
        portrait_image_id=portrait_id,
        portrait_image=portrait_asset,
    )

    class _MemStorage:
        async def get(self, key: str) -> bytes:
            return stored[key]

        async def put(self, key: str, data: bytes, content_type: str) -> str:
            stored[key] = data
            return key

    captured: dict = {}

    class _MockImageGen:
        async def edit_images(self, ref_images, prompt, **kwargs) -> ImageGenResult:
            captured["names"] = [name for name, _, _ in ref_images]
            captured["count"] = len(ref_images)
            colors = set()
            for _, data, _ in ref_images:
                with Image.open(io.BytesIO(data)) as img:
                    colors.update(c for _, c in img.convert("RGB").getcolors())
            assert all((20 + i * 10, 40, 60) in colors for i in range(count))
            captured["prompt"] = prompt
            captured["size"] = kwargs.get("size")
            captured["quality"] = kwargs.get("quality")
            captured["input_fidelity"] = kwargs.get("input_fidelity")
            out = _png_bytes((200, 195, 190, 255), size=(1024, 1536))
            return ImageGenResult(
                image_bytes=out,
                width=1024,
                height=1536,
                model_name="gpt-image-2.6-sunburst",
                duration_ms=4200,
            )

    class _FakeExecResult:
        def __init__(self, one=None, many=None):
            self._one = one
            self._many = many

        def scalar_one_or_none(self):
            return self._one

        def scalars(self):
            return SimpleNamespace(all=lambda: self._many)

    class _FakeSession:
        def __init__(self):
            self._n = 0
            self.added = []

        async def get(self, model, pk):
            if model.__name__ == "UserSettings":
                return SimpleNamespace(ai_enabled=True)
            if model.__name__ == "OutfitRender":
                return render
            if model.__name__ == "UserProfile":
                return profile
            if model.__name__ == "ImageAsset" and pk == portrait_id:
                return portrait_asset
            return None

        async def execute(self, _stmt):
            self._n += 1
            if self._n in (1, 3):
                return _FakeExecResult(one=outfit)
            return _FakeExecResult(many=items)

        def add(self, obj):
            self.added.append(obj)

        async def flush(self):
            return None

    job = SimpleNamespace(
        user_id=user_id,
        payload={
            "snapshot": _snapshot(outfit, items),
            "render_id": str(render_id),
            "outfit_id": str(outfit_id),
            "mode": "model",
            "use_portrait": portrait,
            "portrait_image_id": str(portrait_id),
            "set_as_cover": True,
        },
        result=None,
    )
    ctx = {"storage_provider": _MemStorage(), "image_gen_provider": _MockImageGen()}

    await run_outfit_ai_render(_FakeSession(), _make_settings(), job, ctx)

    assert captured["count"] == 8
    assert captured["names"][0] == ("user_portrait.png" if portrait else "item_1.png")
    assert all(name in captured["prompt"] for _, _, name, _ in item_specs)
    assert captured["names"][1] == "item_2.png"
    assert captured["quality"] == ("high" if portrait else _make_settings().IMAGE_GEN_QUALITY)
    # gpt-image-2.6-sunburst omits input_fidelity by design
    assert captured["input_fidelity"] is None
    assert ("Reference image 1 (Subject Portrait)" in captured["prompt"]) is portrait
    assert "- Reference image 2:" in captured["prompt"]
    assert captured["prompt"].index("卡其风衣") < captured["prompt"].index("米白针织衫") < captured["prompt"].index("黑阔腿裤")
    assert "178cm" in captured["prompt"]
    assert "70kg" in captured["prompt"]
    assert render.status == "succeeded"
    assert render.used_portrait is portrait
    assert outfit.featured_render_id == render_id
    assert job.result["used_portrait"] is portrait
    assert job.result["set_as_cover"] is True


@pytest.mark.asyncio
async def test_run_outfit_ai_render_flatlay_and_use_portrait_false_omit_portrait():
    user_id = uuid4()
    outfit_id = uuid4()
    top_id = uuid4()
    portrait_id = uuid4()

    item = SimpleNamespace(
        id=top_id,
        name="米白针织衫",
        category_id=CATEGORY_BY_CODE["knit_thin"].id,
        primary_color="off_white",
        material="wool",
        cutout_image=SimpleNamespace(storage_key="top.png"),
        original_image=None,
    )
    portrait_asset = SimpleNamespace(id=portrait_id, storage_key="portrait.jpg", deleted_at=None)
    profile = SimpleNamespace(
        gender_preference="female",
        height_cm=166,
        weight_kg=50,
        style_tags=["minimal"],
        portrait_image_id=portrait_id,
        portrait_image=portrait_asset,
    )

    for mode, use_portrait in (("flatlay", True), ("model", False)):
        render_id = uuid4()
        outfit = SimpleNamespace(
            id=outfit_id,
            user_id=user_id,
            occasions=["casual"],
            featured_render_id=None,
            layers=[SimpleNamespace(item_id=top_id)],
        )
        render = SimpleNamespace(
            id=render_id,
            user_id=user_id,
            outfit_id=outfit_id,
            mode=mode,
            scene_hint=None,
            used_portrait=True,
            status="queued",
            image_asset_id=None,
            model_name=None,
            duration_ms=None,
            error_code=None,
            error_message=None,
        )
        stored = {"top.png": _png_bytes()}
        captured: dict = {}

        class _MemStorage:
            async def get(self, key: str) -> bytes:
                assert key != "portrait.jpg", f"portrait should not be loaded for mode={mode}, use_portrait={use_portrait}"
                return stored[key]

            async def put(self, key: str, data: bytes, content_type: str) -> str:
                stored[key] = data
                return key

        class _MockImageGen:
            async def edit_images(self, ref_images, prompt, **kwargs) -> ImageGenResult:
                captured["names"] = [name for name, _, _ in ref_images]
                captured["prompt"] = prompt
                captured["quality"] = kwargs.get("quality")
                captured["input_fidelity"] = kwargs.get("input_fidelity")
                return ImageGenResult(_png_bytes(size=(960, 1280)), 960, 1280, "gpt-image-2.6-sunburst", 1500)

        class _FakeExecResult:
            def __init__(self, one=None, many=None):
                self._one = one
                self._many = many

            def scalar_one_or_none(self):
                return self._one

            def scalars(self):
                return SimpleNamespace(all=lambda: self._many)

        class _FakeSession:
            def __init__(self):
                self._n = 0

            async def get(self, model, pk):
                if model.__name__ == "UserSettings":
                    return SimpleNamespace(ai_enabled=True)
                if model.__name__ == "OutfitRender":
                    return render
                if model.__name__ == "UserProfile":
                    return profile
                return None

            async def execute(self, _stmt):
                self._n += 1
                return _FakeExecResult(one=outfit) if self._n == 1 else _FakeExecResult(many=[item])

            def add(self, obj):
                return None

            async def flush(self):
                return None

        job = SimpleNamespace(
            user_id=user_id,
            payload={
                "snapshot": _snapshot(outfit, [item]),
                "render_id": str(render_id),
                "outfit_id": str(outfit_id),
                "mode": mode,
                "use_portrait": use_portrait,
                "set_as_cover": False,
            },
            result=None,
        )
        await run_outfit_ai_render(_FakeSession(), _make_settings(), job, {
            "storage_provider": _MemStorage(),
            "image_gen_provider": _MockImageGen(),
        })

        assert captured["names"] == ["item_1.png"]
        assert captured["quality"] == "medium"
        assert captured["input_fidelity"] is None
        assert render.used_portrait is False
        assert job.result["used_portrait"] is False
        if mode == "flatlay":
            assert "166cm" not in captured["prompt"]
            assert "50kg" not in captured["prompt"]
        else:
            assert "166cm" in captured["prompt"]
            assert "50kg" in captured["prompt"]


@pytest.mark.asyncio
async def test_run_outfit_ai_render_model_falls_back_if_portrait_deleted():
    user_id = uuid4()
    outfit_id = uuid4()
    render_id = uuid4()
    top_id = uuid4()
    portrait_id = uuid4()

    item = SimpleNamespace(
        id=top_id,
        name="白衬衫",
        category_id=CATEGORY_BY_CODE["shirt_casual"].id,
        primary_color="white",
        material="cotton",
        cutout_image=SimpleNamespace(storage_key="top.png"),
        original_image=None,
    )
    outfit = SimpleNamespace(
        id=outfit_id,
        user_id=user_id,
        occasions=["commute"],
        featured_render_id=None,
        layers=[SimpleNamespace(item_id=top_id)],
    )
    render = SimpleNamespace(
        id=render_id,
        user_id=user_id,
        outfit_id=outfit_id,
        mode="model",
        scene_hint=None,
        used_portrait=True,
        status="queued",
        image_asset_id=None,
        model_name=None,
        duration_ms=None,
        error_code=None,
        error_message=None,
    )
    deleted_portrait = SimpleNamespace(id=portrait_id, storage_key="deleted.jpg", deleted_at="2026-12-24T00:00:00Z")
    profile = SimpleNamespace(
        gender_preference="female",
        height_cm=162,
        weight_kg=48,
        style_tags=[],
        portrait_image_id=portrait_id,
        portrait_image=deleted_portrait,
    )
    stored = {"top.png": _png_bytes()}
    captured: dict = {}

    class _MemStorage:
        async def get(self, key: str) -> bytes:
            return stored[key]

        async def put(self, key: str, data: bytes, content_type: str) -> str:
            stored[key] = data
            return key

    class _MockImageGen:
        async def edit_images(self, ref_images, prompt, **kwargs) -> ImageGenResult:
            captured["names"] = [name for name, _, _ in ref_images]
            captured["prompt"] = prompt
            return ImageGenResult(_png_bytes(size=(960, 1280)), 960, 1280, "gpt-image-2.6-sunburst", 1200)

    class _FakeExecResult:
        def __init__(self, one=None, many=None):
            self._one = one
            self._many = many

        def scalar_one_or_none(self):
            return self._one

        def scalars(self):
            return SimpleNamespace(all=lambda: self._many)

    class _FakeSession:
        def __init__(self):
            self._n = 0

        async def get(self, model, pk):
            if model.__name__ == "UserSettings":
                return SimpleNamespace(ai_enabled=True)
            if model.__name__ == "OutfitRender":
                return render
            if model.__name__ == "UserProfile":
                return profile
            return None

        async def execute(self, _stmt):
            self._n += 1
            return _FakeExecResult(one=outfit) if self._n == 1 else _FakeExecResult(many=[item])

        def add(self, obj):
            return None

        async def flush(self):
            return None

    job = SimpleNamespace(
        user_id=user_id,
        payload={
            "snapshot": _snapshot(outfit, [item]),
            "render_id": str(render_id), "outfit_id": str(outfit_id),
            "mode": "model", "use_portrait": True, "portrait_image_id": str(portrait_id),
        },
        result=None,
    )
    await run_outfit_ai_render(_FakeSession(), _make_settings(), job, {
        "storage_provider": _MemStorage(),
        "image_gen_provider": _MockImageGen(),
    })

    assert captured["names"] == ["item_1.png"]
    assert render.status == "succeeded"
    assert render.used_portrait is False
    assert "Subject Portrait" not in captured["prompt"]
    assert "162cm" in captured["prompt"]
    assert render.scene_preset is not None
    assert job.result["scene_preset"] == render.scene_preset
    assert job.result["scene_label"]


def test_custom_scene_hint_unbinds_hardcoded_studio_and_varies_pose():
    descs = ["- Reference image 1: 外套 / 卡其 / 棉 / 风衣", "- Reference image 2: 下装 / 牛仔蓝 / 牛仔 / 直筒裤"]
    profile = SimpleNamespace(gender_preference="female", height_cm=166, weight_kg=52, style_tags=["minimal"])

    p_model_a = build_outfit_render_prompt(
        mode=OutfitRenderMode.MODEL,
        item_descs=descs,
        profile=profile,
        occasions=["casual"],
        scene_hint="秋日梧桐街拍，午后微风",
        has_portrait=False,
        variation_seed="render-seed-1",
    )
    p_model_b = build_outfit_render_prompt(
        mode=OutfitRenderMode.MODEL,
        item_descs=descs,
        profile=profile,
        occasions=["casual"],
        scene_hint="秋日梧桐街拍，午后微风",
        has_portrait=False,
        variation_seed="render-seed-2",
    )
    assert "studio photograph" not in p_model_a.lower()
    assert "warm off-white japanese magazine studio" not in p_model_a.lower()
    assert "秋日梧桐街拍，午后微风" in p_model_a
    # Seeded pose variations prevent identical static prompts across seeds
    assert len({p_model_a, p_model_b, build_outfit_render_prompt(
        mode=OutfitRenderMode.MODEL,
        item_descs=descs,
        profile=profile,
        occasions=["casual"],
        scene_hint="秋日梧桐街拍，午后微风",
        has_portrait=False,
        variation_seed="render-seed-3",
    )}) >= 2

    p_flat = build_outfit_render_prompt(
        mode=OutfitRenderMode.FLATLAY,
        item_descs=descs,
        profile=profile,
        occasions=["casual"],
        scene_hint="复古胡桃木桌，斜阳树影",
    )
    assert "flat-lay" in p_flat
    assert "studio flat-lay" not in p_flat.lower()
    assert "warm off-white textured studio paper" not in p_flat.lower()
    assert "复古胡桃木桌，斜阳树影" in p_flat


def test_smart_scene_routing_varies_across_outfit_contexts():
    resort_items = [
        SimpleNamespace(category_id=CATEGORY_BY_CODE["shirt_casual"].id, primary_color="light_blue", material="linen", seasons=["summer"], occasions=["vacation"], warmth_level=1, tags=[]),
        SimpleNamespace(category_id=CATEGORY_BY_CODE["trousers_wide"].id, primary_color="khaki", material="linen", seasons=["summer"], occasions=["vacation"], warmth_level=1, tags=[]),
    ]
    sporty_items = [
        SimpleNamespace(category_id=CATEGORY_BY_CODE["hoodie"].id, primary_color="gray", material="nylon", seasons=["spring"], occasions=["sport"], warmth_level=2, tags=[SimpleNamespace(name="运动")]),
        SimpleNamespace(category_id=CATEGORY_BY_CODE["trousers_wide"].id, primary_color="black", material="polyester", seasons=["spring"], occasions=["sport"], warmth_level=2, tags=[]),
    ]
    commute_items = [
        SimpleNamespace(category_id=CATEGORY_BY_CODE["coat_trench"].id, primary_color="camel", material="wool", seasons=["autumn"], occasions=["commute"], warmth_level=4, tags=[]),
        SimpleNamespace(category_id=CATEGORY_BY_CODE["trousers_wide"].id, primary_color="dark_gray", material="wool", seasons=["autumn"], occasions=["commute"], warmth_level=4, tags=[]),
    ]

    r_resort = select_render_scene(mode="model", occasions=["vacation"], seasons=["summer"], items=resort_items, style_tags=["minimal"], variation_seed="s1")
    r_sporty = select_render_scene(mode="model", occasions=["sport"], seasons=["spring"], items=sporty_items, style_tags=["sporty"], variation_seed="s1")
    r_commute = select_render_scene(mode="model", occasions=["commute"], seasons=["autumn"], items=commute_items, style_tags=["commute"], variation_seed="s1")

    assert r_resort.preset and r_sporty.preset and r_commute.preset
    assert len({r_resort.preset.key, r_sporty.preset.key, r_commute.preset.key}) == 3

    f_resort = select_render_scene(mode="flatlay", occasions=["vacation"], seasons=["summer"], items=resort_items, variation_seed="s1")
    f_sporty = select_render_scene(mode="flatlay", occasions=["sport"], seasons=["spring"], items=sporty_items, canvas_background="pearl_dark", variation_seed="s1")
    f_commute = select_render_scene(mode="flatlay", occasions=["formal"], seasons=["winter"], items=commute_items, canvas_background="blush_dark", variation_seed="s1")

    assert f_resort.preset and f_sporty.preset and f_commute.preset
    assert len({f_resort.preset.key, f_sporty.preset.key, f_commute.preset.key}) == 3

    # Legacy concrete/metal canvas keys continue to resolve cleanly into scene routing
    f_legacy = select_render_scene(mode="flatlay", occasions=["formal"], seasons=["winter"], items=commute_items, canvas_background="concrete_dark", variation_seed="s1")
    assert f_legacy.preset and f_legacy.preset.key == f_commute.preset.key


def test_color_contrast_guard_and_dark_rim_light():
    all_dark = [
        SimpleNamespace(category_id=CATEGORY_BY_CODE["coat_trench"].id, primary_color="black", material="leather", seasons=["winter"], occasions=["party"], warmth_level=4, tags=[]),
        SimpleNamespace(category_id=CATEGORY_BY_CODE["trousers_wide"].id, primary_color="navy", material="wool", seasons=["winter"], occasions=["party"], warmth_level=4, tags=[]),
    ]
    all_light = [
        SimpleNamespace(category_id=CATEGORY_BY_CODE["shirt_casual"].id, primary_color="white", material="cotton", seasons=["summer"], occasions=["vacation"], warmth_level=1, tags=[]),
        SimpleNamespace(category_id=CATEGORY_BY_CODE["trousers_wide"].id, primary_color="off_white", material="linen", seasons=["summer"], occasions=["vacation"], warmth_level=1, tags=[]),
    ]

    for mode in ("model", "flatlay"):
        dark_pick = select_render_scene(mode=mode, occasions=["party"], seasons=["winter"], items=all_dark, variation_seed="contrast-1")
        assert dark_pick.preset is not None
        assert dark_pick.preset.tone != "dark"

        light_pick = select_render_scene(mode=mode, occasions=["vacation"], seasons=["summer"], items=all_light, variation_seed="contrast-1")
        assert light_pick.preset is not None
        assert light_pick.preset.tone != "light"

    # Explicit dark preset on dark garments adds subtle rim light safeguard
    forced_dark = select_render_scene(
        mode="model",
        occasions=["party"],
        items=all_dark,
        scene_preset="moody_spotlight",
        variation_seed="forced-1",
    )
    assert forced_dark.preset and forced_dark.preset.key == "moody_spotlight"
    assert forced_dark.needs_dark_rim_light is True
    prompt = build_outfit_render_prompt(
        mode="model",
        item_descs=["- Reference image 1: 外套 / 黑色 / 皮革 / 大衣"],
        profile=None,
        occasions=["party"],
        scene_hint=None,
        items=all_dark,
        scene_preset="moody_spotlight",
        variation_seed="forced-1",
    )
    assert "rim and edge separation lighting" in prompt


def test_history_rotation_avoids_repeating_recent_scenes():
    items = [
        SimpleNamespace(category_id=CATEGORY_BY_CODE["coat_trench"].id, primary_color="khaki", material="cotton", seasons=["autumn"], occasions=["commute"], warmth_level=3, tags=[]),
        SimpleNamespace(category_id=CATEGORY_BY_CODE["trousers_wide"].id, primary_color="black", material="wool", seasons=["autumn"], occasions=["commute"], warmth_level=3, tags=[]),
    ]
    for mode in ("model", "flatlay"):
        seen: list[str] = []
        for idx in range(4):
            resolved = select_render_scene(
                mode=mode,
                occasions=["commute"],
                seasons=["autumn"],
                items=items,
                recent_scene_keys=list(reversed(seen)),
                variation_seed=f"retry-{idx}",
            )
            assert resolved.preset is not None
            if seen:
                assert resolved.preset.key != seen[-1]
            seen.append(resolved.preset.key)
        assert len(set(seen)) >= 3


def test_explicit_preset_plus_custom_hint_and_scene_label():
    prompt = build_outfit_render_prompt(
        mode="model",
        item_descs=["- Reference image 1: 上装 / 米白 / 针织 / 毛衣"],
        profile=None,
        occasions=["date"],
        scene_preset="cafe_terrace",
        scene_hint="带一点秋日银杏落叶",
        variation_seed="merge-1",
    )
    assert "cafe facade" in prompt
    assert "带一点秋日银杏落叶" in prompt
    assert format_render_scene_label("model", "cafe_terrace", None) == "暖阳街角"
    assert format_render_scene_label("model", "cafe_terrace", "秋日落叶") == "暖阳街角 · 秋日落叶"
    assert format_render_scene_label("flatlay", None, "复古木桌") == "复古木桌"
    # Cross-mode preset is rejected by lookup
    assert get_scene_preset("flatlay", "cafe_terrace") is None
    assert get_scene_preset("model", "warm_oak_table") is None


@pytest.mark.asyncio
async def test_create_render_rejects_invalid_scene_preset():
    user_id = uuid4()

    class _Session:
        async def get(self, model, pk):
            if model.__name__ == "UserSettings":
                return SimpleNamespace(ai_enabled=True)
            return None

    svc = OutfitRenderService(_Session(), _make_settings(), jobs=SimpleNamespace(), user_id=user_id)
    with pytest.raises(ValidationFailed, match="场景预设"):
        await svc.create_render(uuid4(), {"mode": "flatlay", "scene_preset": "cafe_terrace"})


@pytest.mark.asyncio
async def test_create_render_passes_recent_scene_keys_and_serializes_scene_label():
    user_id = uuid4()
    outfit_id = uuid4()
    item_id = uuid4()
    asset_id = uuid4()
    layer_id = uuid4()
    enqueued: dict = {}

    item = SimpleNamespace(
        id=item_id,
        cutout_image=SimpleNamespace(id=asset_id, user_id=user_id, deleted_at=None),
        original_image=None,
    )
    outfit = SimpleNamespace(
        id=outfit_id,
        user_id=user_id,
        occasions=["commute"],
        layers=[SimpleNamespace(id=layer_id, item_id=item_id)],
    )

    class _Res:
        def __init__(self, one=None, many=None):
            self._one = one
            self._many = many

        def scalar_one_or_none(self):
            return self._one

        def scalars(self):
            return SimpleNamespace(all=lambda: self._many)

    class _Session:
        def __init__(self):
            self._step = 0
            self.added = []

        async def get(self, model, pk):
            if model.__name__ == "UserSettings":
                return SimpleNamespace(ai_enabled=True)
            return None

        async def execute(self, _stmt):
            self._step += 1
            if self._step == 1:
                return _Res(one=outfit)
            if self._step == 2:
                return _Res(many=[item])
            if self._step == 3:
                return _Res(one=None)  # no active render
            return _Res(many=["city_architectural", "concrete_gallery"])

        def add(self, obj):
            self.added.append(obj)

        async def flush(self):
            return None

        async def commit(self):
            return None

    class _Jobs:
        async def enqueue(self, **kwargs):
            enqueued.update(kwargs)
            return SimpleNamespace(id=uuid4())

    sess = _Session()
    svc = OutfitRenderService(sess, _make_settings(), jobs=_Jobs(), user_id=user_id)
    out = await svc.create_render(outfit_id, {"mode": "model", "scene_preset": "auto"})

    assert out["scene_preset"] is None
    assert enqueued["payload"]["scene_preset"] is None
    assert enqueued["payload"]["recent_scene_keys"] == ["city_architectural", "concrete_gallery"]

    serialized = svc._serialize_render(
        SimpleNamespace(
            id=uuid4(),
            outfit_id=outfit_id,
            mode="model",
            scene_preset="cafe_terrace",
            scene_hint="微风落叶",
            used_portrait=False,
            status="succeeded",
            model_name="gpt-image-2.6-sunburst",
            duration_ms=2100,
            error_code=None,
            error_message=None,
            image_asset=None,
            created_at=None,
        ),
        featured_id=None,
    )
    assert serialized["scene_preset"] == "cafe_terrace"
    assert serialized["scene_label"] == "暖阳街角 · 微风落叶"


@pytest.mark.asyncio
async def test_list_renders_and_outfit_detail_exclude_failed_renders():
    from sqlalchemy.dialects import postgresql

    from app.services.outfit_service import OutfitService

    user_id = uuid4()
    outfit_id = uuid4()
    outfit = SimpleNamespace(
        id=outfit_id,
        user_id=user_id,
        name="通勤搭配",
        occasions=["commute"],
        seasons=["autumn"],
        rating=5,
        canvas_background="grid_dark",
        source="manual",
        cover_status="ready",
        cover_image=None,
        featured_render_id=None,
        featured_render=None,
        wear_count=0,
        last_worn_at=None,
        layers=[],
        created_at=None,
    )
    succeeded_render = SimpleNamespace(
        id=uuid4(),
        outfit_id=outfit_id,
        mode="model",
        scene_preset="city_architectural",
        scene_hint=None,
        used_portrait=True,
        status="succeeded",
        model_name="gpt-image-2.6-sunburst",
        duration_ms=2100,
        error_code=None,
        error_message=None,
        image_asset=None,
        created_at=None,
    )
    executed_sql: list[str] = []

    class _Res:
        def __init__(self, one=None, many=None):
            self._one = one
            self._many = many

        def scalar_one_or_none(self):
            return self._one

        def scalars(self):
            return SimpleNamespace(all=lambda: self._many)

    class _Session:
        def __init__(self):
            self._step = 0

        async def execute(self, stmt):
            executed_sql.append(
                str(stmt.compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}))
            )
            self._step += 1
            if self._step == 1:
                return _Res(one=outfit)
            return _Res(many=[succeeded_render])

    svc = OutfitRenderService(_Session(), _make_settings(), jobs=SimpleNamespace(), user_id=user_id)
    res = await svc.list_renders(outfit_id)
    assert len(res["renders"]) == 1
    assert res["renders"][0]["status"] == "succeeded"
    assert "outfit_renders.status != 'failed'" in executed_sql[-1]

    executed_sql.clear()

    class _DetailSession:
        async def execute(self, stmt):
            executed_sql.append(
                str(stmt.compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}))
            )
            return _Res(many=[succeeded_render])

    outfit_svc = OutfitService(_DetailSession(), _make_settings(), jobs=SimpleNamespace(), user_id=user_id)

    async def _load(_oid):
        return outfit

    outfit_svc._load = _load  # type: ignore[method-assign]
    detail = await outfit_svc.detail(outfit_id)
    assert len(detail["ai_renders"]) == 1
    assert "outfit_renders.status != 'failed'" in executed_sql[-1]


@pytest.mark.asyncio
async def test_dictionaries_exposes_render_scene_presets():
    from fastapi import Response

    data = await dictionaries(Response())
    presets = data["render_scene_presets"]
    assert len(presets["flatlay"]) == 6
    assert len(presets["model"]) == 6
    assert {p["key"] for p in presets["flatlay"]}.issubset({p.key for p in FLATLAY_SCENE_PRESETS})
    assert {p["key"] for p in presets["model"]}.issubset({p.key for p in MODEL_SCENE_PRESETS})
    for mode_list in (presets["flatlay"], presets["model"]):
        for entry in mode_list:
            assert entry["key"] and entry["label_zh"] and entry["short_desc_zh"]


def test_portrait_settings_normalization_and_scene_prompts():
    from app.workers.handlers.outfit_ai_render import _normalize_portrait_image

    # Sunburst 2.6 defaults to high quality and omits input_fidelity; gpt-image-1* auto-enables input_fidelity="high"
    s_26 = _make_settings()
    assert s_26.effective_portrait_quality == "high"
    assert s_26.effective_portrait_input_fidelity is None

    s_15 = Settings(
        APP_SECRET_KEY="test-secret",
        DATABASE_URL="postgresql+asyncpg://u:p@localhost:5432/db",
        IMAGE_GEN_LOOKBOOK_MODEL="gpt-image-1.5",
    )
    assert s_15.effective_portrait_input_fidelity == "high"

    s_off = Settings(
        APP_SECRET_KEY="test-secret",
        DATABASE_URL="postgresql+asyncpg://u:p@localhost:5432/db",
        IMAGE_GEN_LOOKBOOK_MODEL="gpt-image-1.5",
        IMAGE_GEN_PORTRAIT_INPUT_FIDELITY="off",
    )
    assert s_off.effective_portrait_input_fidelity is None

    # Portrait preprocessing keeps up to 1536px to preserve facial pixel detail
    large = _png_bytes(size=(1800, 2400))
    norm = _normalize_portrait_image(large)
    norm_img = Image.open(io.BytesIO(norm))
    assert max(norm_img.size) == 1536

    # Moody / street scenes still strip fashion-lookbook priors and keep front-facing clean face lighting for portraits
    for preset_key in ("moody_spotlight", "street_industrial"):
        prompt = build_outfit_render_prompt(
            mode=OutfitRenderMode.MODEL,
            item_descs=["- Reference image 2: 外套 / 黑色 / 皮革 / 夹克"],
            profile=SimpleNamespace(gender_preference="male", height_cm=176, weight_kg=68, style_tags=["street"]),
            occasions=["casual"],
            scene_preset=preset_key,
            scene_hint=None,
            has_portrait=True,
            variation_seed="face-check-1",
        )
        assert "authentic full-body real-person" in prompt
        assert "lookbook" not in prompt.lower()
        assert "high-fashion" not in prompt.lower()
        assert "Face visibility and lighting:" in prompt
        assert "facing" in prompt.lower() and "camera" in prompt.lower()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("setting_quality", "expected_tier", "expected_model"),
    [
        ("standard", "standard", "gpt-image-2.6-flare"),
        ("high", "high", "gpt-image-2.6-sunburst"),
        (None, "standard", "gpt-image-2.6-flare"),
    ],
)
async def test_create_render_routes_model_by_user_render_quality(setting_quality, expected_tier, expected_model):
    user_id = uuid4()
    outfit_id = uuid4()
    item_id = uuid4()
    asset_id = uuid4()
    layer_id = uuid4()
    enqueued: dict = {}

    item = SimpleNamespace(
        id=item_id,
        cutout_image=SimpleNamespace(id=asset_id, user_id=user_id, deleted_at=None),
        original_image=None,
    )
    outfit = SimpleNamespace(
        id=outfit_id,
        user_id=user_id,
        occasions=["commute"],
        layers=[SimpleNamespace(id=layer_id, item_id=item_id)],
    )

    class _Res:
        def __init__(self, one=None, many=None):
            self._one = one
            self._many = many

        def scalar_one_or_none(self):
            return self._one

        def scalars(self):
            return SimpleNamespace(all=lambda: self._many)

    class _Session:
        def __init__(self):
            self._step = 0
            self.added = []

        async def get(self, model, pk):
            if model.__name__ == "UserSettings":
                return SimpleNamespace(ai_enabled=True, render_quality=setting_quality)
            return None

        async def execute(self, _stmt):
            self._step += 1
            if self._step == 1:
                return _Res(one=outfit)
            if self._step == 2:
                return _Res(many=[item])
            if self._step == 3:
                return _Res(one=None)
            return _Res(many=[])

        def add(self, obj):
            self.added.append(obj)

        async def flush(self):
            return None

        async def commit(self):
            return None

    class _Jobs:
        async def enqueue(self, **kwargs):
            enqueued.update(kwargs)
            return SimpleNamespace(id=uuid4())

    sess = _Session()
    svc = OutfitRenderService(sess, _make_settings(), jobs=_Jobs(), user_id=user_id)
    await svc.create_render(outfit_id, {"mode": "model"})

    assert enqueued["payload"]["render_quality"] == expected_tier
    assert enqueued["payload"]["model_name"] == expected_model
    assert sess.added[0].model_name == expected_model


@pytest.mark.asyncio
async def test_run_outfit_ai_render_respects_render_quality_model_and_timeout():
    for tier, expected_model, expect_extended_timeout in (
        ("standard", "gpt-image-2.6-flare", False),
        ("high", "gpt-image-2.6-sunburst", True),
    ):
        user_id = uuid4()
        outfit_id = uuid4()
        render_id = uuid4()
        top_id = uuid4()
        item = SimpleNamespace(
            id=top_id,
            name="白衬衫",
            category_id=CATEGORY_BY_CODE["shirt_casual"].id,
            primary_color="white",
            material="cotton",
            cutout_image=SimpleNamespace(storage_key="top.png"),
            original_image=None,
        )
        outfit = SimpleNamespace(
            id=outfit_id,
            user_id=user_id,
            occasions=["commute"],
            featured_render_id=None,
            layers=[SimpleNamespace(item_id=top_id)],
        )
        render = SimpleNamespace(
            id=render_id,
            user_id=user_id,
            outfit_id=outfit_id,
            mode="model",
            scene_hint=None,
            used_portrait=False,
            status="queued",
            image_asset_id=None,
            model_name=None,
            duration_ms=None,
            error_code=None,
            error_message=None,
        )
        captured: dict = {}

        class _MemStorage:
            async def get(self, key: str) -> bytes:
                return _png_bytes()

            async def put(self, key: str, data: bytes, content_type: str) -> str:
                return key

        class _MockImageGen:
            async def edit_images(self, ref_images, prompt, **kwargs) -> ImageGenResult:
                captured["model"] = kwargs.get("model")
                captured["timeout_seconds"] = kwargs.get("timeout_seconds")
                return ImageGenResult(_png_bytes(size=(960, 1280)), 960, 1280, kwargs["model"], 1800)

        class _FakeExecResult:
            def __init__(self, one=None, many=None):
                self._one = one
                self._many = many

            def scalar_one_or_none(self):
                return self._one

            def scalars(self):
                return SimpleNamespace(all=lambda: self._many)

        class _FakeSession:
            def __init__(self):
                self._n = 0

            async def get(self, model, pk):
                if model.__name__ == "UserSettings":
                    return SimpleNamespace(ai_enabled=True, render_quality=tier)
                if model.__name__ == "OutfitRender":
                    return render
                return None

            async def execute(self, _stmt):
                self._n += 1
                return _FakeExecResult(one=outfit) if self._n == 1 else _FakeExecResult(many=[item])

            def add(self, obj):
                return None

            async def flush(self):
                return None

        job = SimpleNamespace(
            user_id=user_id,
            payload={
                "snapshot": _snapshot(outfit, [item]),
                "render_id": str(render_id),
                "outfit_id": str(outfit_id),
                "mode": "model",
                "use_portrait": False,
                "render_quality": tier,
            },
            result=None,
        )
        await run_outfit_ai_render(_FakeSession(), _make_settings(), job, {
            "storage_provider": _MemStorage(),
            "image_gen_provider": _MockImageGen(),
        })
        assert captured["model"] == expected_model
        if expect_extended_timeout:
            assert captured["timeout_seconds"] == 210.0
        else:
            assert captured["timeout_seconds"] is None
        assert render.model_name == expected_model


@pytest.mark.asyncio
async def test_delete_render_featured_reverts_cover_to_collage_and_cleans_asset():
    user_id = uuid4()
    outfit_id = uuid4()
    render_id = uuid4()
    collage_asset_id = uuid4()
    render_asset_id = uuid4()

    render_asset = SimpleNamespace(id=render_asset_id, user_id=user_id, deleted_at=None)
    render = SimpleNamespace(
        id=render_id,
        user_id=user_id,
        outfit_id=outfit_id,
        status="succeeded",
        mode="model",
        image_asset_id=render_asset_id,
        image_asset=render_asset,
    )
    outfit = SimpleNamespace(
        id=outfit_id,
        user_id=user_id,
        cover_image_id=collage_asset_id,
        cover_image=SimpleNamespace(id=collage_asset_id),
        featured_render_id=render_id,
        featured_render=render,
    )

    events: list[str] = []

    class _Res:
        def __init__(self, one):
            self._one = one

        def scalar_one_or_none(self):
            return self._one

    class _Session:
        def __init__(self):
            self._step = 0

        async def execute(self, _stmt):
            self._step += 1
            return _Res(outfit if self._step == 1 else render)

        async def delete(self, obj):
            assert obj is render
            events.append("delete_render")

        async def flush(self):
            events.append(f"flush:featured={outfit.featured_render_id}")

        async def commit(self):
            events.append("commit")

    class _Images:
        async def delete_asset_files(self, asset):
            assert asset is render_asset
            events.append("delete_asset_files")
            return True

    settings = _make_settings()
    svc = OutfitRenderService(_Session(), settings, jobs=SimpleNamespace(), user_id=user_id, images=_Images())
    result = await svc.delete_render(outfit_id, render_id)

    assert result == {
        "deleted": True,
        "render_id": str(render_id),
        "outfit_id": str(outfit_id),
        "was_featured": True,
        "featured_render_id": None,
        "cover_is_ai": False,
    }
    assert outfit.featured_render_id is None
    assert render_asset.deleted_at is not None
    # featured_render_id must be cleared and flushed before deleting render, and storage cleaned after commit
    assert events == [
        "flush:featured=None",
        "delete_render",
        "flush:featured=None",
        "commit",
        "delete_asset_files",
    ]
    # Simulate ORM relation cleared after commit -> list serializer falls back to collage cover
    outfit.featured_render = None
    active_url, collage_url, cover_is_ai, cover_ai_mode = resolve_outfit_cover(settings, outfit, user_id)
    assert cover_is_ai is False
    assert cover_ai_mode is None
    assert active_url == collage_url
    assert str(collage_asset_id) in (active_url or "")


@pytest.mark.asyncio
async def test_delete_render_non_featured_preserves_existing_cover():
    user_id = uuid4()
    outfit_id = uuid4()
    featured_id = uuid4()
    other_id = uuid4()
    other_asset = SimpleNamespace(id=uuid4(), user_id=user_id, deleted_at=None)
    other_render = SimpleNamespace(
        id=other_id,
        user_id=user_id,
        outfit_id=outfit_id,
        status="succeeded",
        mode="flatlay",
        image_asset_id=other_asset.id,
        image_asset=other_asset,
    )
    outfit = SimpleNamespace(
        id=outfit_id,
        user_id=user_id,
        featured_render_id=featured_id,
    )

    cleaned: list[object] = []

    class _Res:
        def __init__(self, one):
            self._one = one

        def scalar_one_or_none(self):
            return self._one

    class _Session:
        def __init__(self):
            self._step = 0
            self.deleted = []

        async def execute(self, _stmt):
            self._step += 1
            return _Res(outfit if self._step == 1 else other_render)

        async def delete(self, obj):
            self.deleted.append(obj)

        async def flush(self):
            return None

        async def commit(self):
            return None

    class _Images:
        async def delete_asset_files(self, asset):
            cleaned.append(asset)
            return True

    sess = _Session()
    svc = OutfitRenderService(sess, _make_settings(), jobs=SimpleNamespace(), user_id=user_id, images=_Images())
    result = await svc.delete_render(outfit_id, other_id)

    assert result == {
        "deleted": True,
        "render_id": str(other_id),
        "outfit_id": str(outfit_id),
        "was_featured": False,
        "featured_render_id": str(featured_id),
        "cover_is_ai": True,
    }
    assert outfit.featured_render_id == featured_id
    assert sess.deleted == [other_render]
    assert other_asset.deleted_at is not None
    assert cleaned == [other_asset]


@pytest.mark.asyncio
async def test_delete_render_rejects_in_progress_and_missing():
    user_id = uuid4()
    outfit_id = uuid4()
    render_id = uuid4()
    outfit = SimpleNamespace(id=outfit_id, user_id=user_id, featured_render_id=None)

    class _Res:
        def __init__(self, one):
            self._one = one

        def scalar_one_or_none(self):
            return self._one

    # In-flight statuses cannot be deleted
    for status in ("queued", "processing"):
        inflight = SimpleNamespace(
            id=render_id,
            user_id=user_id,
            outfit_id=outfit_id,
            status=status,
            image_asset=None,
        )

        class _InflightSession:
            def __init__(self):
                self._step = 0

            async def execute(self, _stmt):
                self._step += 1
                return _Res(outfit if self._step == 1 else inflight)

        svc = OutfitRenderService(_InflightSession(), _make_settings(), jobs=SimpleNamespace(), user_id=user_id)
        with pytest.raises(ValidationFailed, match="正在渲染中"):
            await svc.delete_render(outfit_id, render_id)

    # Missing outfit -> NotFound
    class _MissingOutfitSession:
        async def execute(self, _stmt):
            return _Res(None)

    svc = OutfitRenderService(_MissingOutfitSession(), _make_settings(), jobs=SimpleNamespace(), user_id=user_id)
    with pytest.raises(NotFound, match="搭配不存在"):
        await svc.delete_render(outfit_id, render_id)

    # Missing render -> NotFound
    class _MissingRenderSession:
        def __init__(self):
            self._step = 0

        async def execute(self, _stmt):
            self._step += 1
            return _Res(outfit if self._step == 1 else None)

    svc = OutfitRenderService(_MissingRenderSession(), _make_settings(), jobs=SimpleNamespace(), user_id=user_id)
    with pytest.raises(NotFound, match="AI 效果图不存在"):
        await svc.delete_render(outfit_id, render_id)
