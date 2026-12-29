from __future__ import annotations

import asyncio
import io
from uuid import UUID

import structlog
from PIL import Image, ImageOps
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.core.errors import AppError
from app.core.ids import uuid7
from app.domain.categories import CATEGORY_BY_ID
from app.domain.colors import COLOR_BY_KEY
from app.domain.enums import (
    MATERIAL_LABELS,
    OCCASION_LABELS,
    SLOT_LABELS,
    STYLE_LABELS,
    ImageKind,
    OutfitRenderMode,
)
from app.domain.render_scenes import (
    ResolvedRenderScene,
    format_render_scene_label,
    portrait_framing_style,
    sanitize_scene_hint,
    select_portrait_pose,
    select_render_scene,
)
from app.models.item import ImageAsset, Item
from app.models.job import Job
from app.models.outfit import Outfit, OutfitRender
from app.models.user import UserProfile, UserSettings
from app.providers.image_gen.base import ImageGenTimeout
from app.providers.image_gen.factory import build_image_gen_provider
from app.providers.storage.factory import build_storage_provider
from app.services.ai_preferences import require_ai
from app.services.image_service import ImageService
from app.services.outfit_render_service import render_inputs

logger = structlog.get_logger(__name__)

MAX_TOTAL_REF_IMAGES = 8

OCCASION_LABELS_EN: dict[str, str] = {
    "commute": "daily commute",
    "casual": "everyday casual wear",
    "formal": "smart formal occasion",
    "sport": "active casual outing",
    "home": "relaxed homewear",
    "date": "casual date outing",
    "vacation": "relaxed vacation outing",
    "party": "evening gathering",
}

SLOT_ORDER = {
    "outer": 0,
    "top": 1,
    "onepiece": 2,
    "bottom": 3,
    "shoes": 4,
    "bag": 5,
    "accessory": 6,
    "intimate": 7,
}


async def _set_progress(session, job: Job | None, progress: int) -> None:
    if job is None:
        return
    job.progress = max(0, min(100, int(progress)))
    commit = getattr(session, "commit", None)
    if commit is not None:
        await commit()


async def _load_portrait_bytes(session, storage, profile: UserProfile | None, outfit_id: UUID, render_id: UUID) -> bytes | None:
    if not profile or not getattr(profile, "portrait_image_id", None):
        return None
    portrait_asset = getattr(profile, "portrait_image", None)
    if portrait_asset is None or getattr(portrait_asset, "id", None) != profile.portrait_image_id:
        portrait_asset = await session.get(ImageAsset, profile.portrait_image_id)
    if not portrait_asset or getattr(portrait_asset, "deleted_at", None) is not None:
        return None
    try:
        raw = await storage.get(portrait_asset.storage_key)
        return _normalize_portrait_image(raw, max_dim=1536)
    except Exception as exc:
        logger.warning(
            "outfit_render_portrait_load_failed",
            outfit_id=str(outfit_id),
            render_id=str(render_id),
            error=str(exc),
        )
        return None


async def _load_outfit(session, outfit_id: UUID, user_id: UUID, *, lock: bool = False):
    stmt = (
        select(Outfit)
        .where(Outfit.id == outfit_id, Outfit.user_id == user_id, Outfit.deleted_at.is_(None))
        .options(selectinload(Outfit.layers))
        .execution_options(populate_existing=True)
    )
    if lock:
        stmt = stmt.with_for_update()
    return (await session.execute(stmt)).scalar_one_or_none()


async def run_outfit_ai_render(session, settings, job: Job, ctx: dict | None = None) -> None:
    payload = job.payload or {}
    render_id = UUID(payload["render_id"])
    outfit_id = UUID(payload["outfit_id"])
    set_as_cover = bool(payload.get("set_as_cover"))
    use_portrait = payload.get("use_portrait") is True

    render = await session.get(OutfitRender, render_id)
    if not render:
        raise ValueError("OutfitRender record not found")

    outfit = await _load_outfit(session, outfit_id, job.user_id)
    if not outfit or render.outfit_id != outfit_id or render.user_id != job.user_id:
        raise AppError("OUTFIT_CHANGED", "搭配已删除，未发送图片", 409)
    snapshot, rows = await render_inputs(session, outfit)
    # Jobs queued before snapshots were introduced cannot establish which photos were approved.
    if not rows or snapshot != payload.get("snapshot"):
        raise AppError("OUTFIT_CHANGED", "搭配或单品图片已变化，请重新生成", 409)

    await require_ai(session, outfit.user_id)
    render.status = "processing"
    await session.flush()
    await _set_progress(session, job, 18)

    storage = (ctx or {}).get("storage_provider") or build_storage_provider(settings)
    images = ImageService(settings, storage)
    image_gen = (ctx or {}).get("image_gen_provider") or build_image_gen_provider(settings)

    def sort_key(it: Item) -> int:
        cat = CATEGORY_BY_ID.get(it.category_id)
        return SLOT_ORDER.get(cat.slot if cat else "top", 99)

    ordered_items = sorted(rows, key=sort_key)

    # Personal profile & portrait apply strictly to "model" (AI 上身) mode; "flatlay" stays pure garment studio shot.
    profile: UserProfile | None = None
    portrait_bytes: bytes | None = None
    if render.mode == OutfitRenderMode.MODEL:
        profile = await session.get(UserProfile, outfit.user_id)
        # Consent applies only to the photo selected at submission.
        if use_portrait and profile and payload.get("portrait_image_id") == str(profile.portrait_image_id):
            portrait_bytes = await _load_portrait_bytes(session, storage, profile, outfit.id, render.id)

    has_portrait = portrait_bytes is not None
    render.used_portrait = has_portrait

    ref_images: list[tuple[str, bytes, str]] = []
    if has_portrait and portrait_bytes is not None:
        ref_images.append(("user_portrait.png", portrait_bytes, "image/png"))

    item_descs: list[str] = []
    slots = MAX_TOTAL_REF_IMAGES - len(ref_images)
    groups = min(slots, len(ordered_items))
    for idx in range(groups):
        # Balance contiguous groups, preserving the prompt's garment order.
        group = ordered_items[idx * len(ordered_items) // groups:(idx + 1) * len(ordered_items) // groups]
        ref_idx = len(ref_images) + 1
        photos = []
        for pos, item in enumerate(group):
            asset = item.cutout_image or item.original_image
            photos.append(await storage.get(asset.storage_key))
            desc = _describe_item(ref_idx, item)
            if len(group) > 1:
                label = ("left", "right") if len(group) == 2 else ("top left", "top right", "bottom left")
                desc = desc.replace(": ", f": {label[pos]} — ", 1)
            item_descs.append(desc)
        prepared = _group_reference(photos)
        ref_images.append((f"item_{ref_idx}.png", prepared, "image/png"))

    requested_scene_preset = payload.get("scene_preset") or getattr(render, "scene_preset", None)
    recent_scene_keys = payload.get("recent_scene_keys") or []
    outfit_seasons = getattr(outfit, "seasons", None) or []
    outfit_canvas_bg = getattr(outfit, "canvas_background", None)
    profile_styles = (getattr(profile, "style_tags", None) or []) if (render.mode == OutfitRenderMode.MODEL and profile) else []

    resolved_scene = select_render_scene(
        mode=render.mode,
        occasions=outfit.occasions or [],
        seasons=outfit_seasons,
        items=ordered_items,
        style_tags=profile_styles,
        canvas_background=outfit_canvas_bg,
        scene_preset=requested_scene_preset,
        scene_hint=render.scene_hint,
        recent_scene_keys=recent_scene_keys,
        variation_seed=str(render.id),
    )
    resolved_preset_key = resolved_scene.preset.key if resolved_scene.preset else None
    render.scene_preset = resolved_preset_key
    scene_label = format_render_scene_label(render.mode, resolved_preset_key, render.scene_hint)

    prompt = build_outfit_render_prompt(
        mode=render.mode,
        item_descs=item_descs,
        profile=profile,
        occasions=outfit.occasions or [],
        scene_hint=render.scene_hint,
        has_portrait=has_portrait,
        seasons=outfit_seasons,
        items=ordered_items,
        canvas_background=outfit_canvas_bg,
        scene_preset=requested_scene_preset,
        recent_scene_keys=recent_scene_keys,
        variation_seed=str(render.id),
        resolved_scene=resolved_scene,
    )

    raw_render_tier = str(payload.get("render_quality") or "").strip().lower()
    if raw_render_tier not in ("standard", "high"):
        user_settings = await session.get(UserSettings, outfit.user_id)
        raw_render_tier = str(getattr(user_settings, "render_quality", None) or "standard").strip().lower()
    render_tier = "high" if raw_render_tier == "high" else "standard"
    target_model = str(payload.get("model_name") or "").strip() or settings.resolve_render_model(render_tier)
    render_timeout = settings.resolve_render_timeout(render_tier)
    render_quality = settings.effective_portrait_quality if has_portrait else settings.IMAGE_GEN_QUALITY
    render_size = settings.effective_portrait_size if has_portrait else settings.IMAGE_GEN_LOOKBOOK_SIZE
    render_input_fidelity = settings.resolve_portrait_input_fidelity(target_model) if has_portrait else None

    await _set_progress(session, job, 40)
    edit_kwargs: dict[str, object] = {}
    if render_input_fidelity:
        edit_kwargs["input_fidelity"] = render_input_fidelity
    if render_timeout != settings.IMAGE_GEN_TIMEOUT:
        edit_kwargs["timeout_seconds"] = float(render_timeout)
    try:
        result = await asyncio.wait_for(
            image_gen.edit_images(
                ref_images,
                prompt,
                model=target_model,
                size=render_size,
                quality=render_quality,
                background="opaque",
                output_format="png",
                **edit_kwargs,
            ),
            timeout=float(render_timeout) + 10.0,
        )
    except TimeoutError as exc:
        raise ImageGenTimeout() from exc
    await _set_progress(session, job, 82)

    asset_id = uuid7()
    key = await storage.put(
        f"{outfit.user_id}/renders/{asset_id}.png",
        result.image_bytes,
        "image/png",
    )
    variants = await images.generate_variants(outfit.user_id, asset_id, result.image_bytes)
    asset = ImageAsset(
        id=asset_id,
        user_id=outfit.user_id,
        kind=ImageKind.OUTFIT_AI_RENDER,
        storage_key=key,
        mime_type="image/png",
        width=result.width,
        height=result.height,
        file_size=len(result.image_bytes),
        variants=variants,
        checksum=images.checksum(result.image_bytes),
    )
    session.add(asset)
    await session.flush()

    render.image_asset_id = asset.id
    render.status = "succeeded"
    render.model_name = result.model_name
    render.duration_ms = result.duration_ms
    render.error_code = None
    render.error_message = None
    if set_as_cover:
        # Never promote an old result over an outfit changed during the model call.
        current = await _load_outfit(session, outfit_id, job.user_id, lock=True)
        set_as_cover = current is not None and (await render_inputs(session, current))[0] == snapshot
        if set_as_cover:
            current.featured_render_id = render.id

    job.result = {
        "render_id": str(render.id),
        "outfit_id": str(outfit.id),
        "mode": render.mode,
        "scene_preset": resolved_preset_key,
        "scene_label": scene_label,
        "used_portrait": has_portrait,
        "model_name": result.model_name,
        "duration_ms": result.duration_ms,
        "image_urls": images.signed_urls(asset, outfit.user_id),
        "set_as_cover": set_as_cover,
    }
    logger.info(
        "outfit_ai_render_succeeded",
        outfit_id=str(outfit.id),
        render_id=str(render.id),
        mode=render.mode,
        scene_preset=resolved_preset_key,
        scene_auto=resolved_scene.is_auto,
        used_portrait=has_portrait,
        render_tier=render_tier,
        model=result.model_name,
        quality=render_quality,
        size=render_size,
        has_height=bool(profile and getattr(profile, "height_cm", None)),
        has_weight=bool(profile and getattr(profile, "weight_kg", None)),
        items_count=len(item_descs),
        duration_ms=result.duration_ms,
    )


def _describe_body_profile(
    profile: UserProfile | None,
    *,
    include_style_tags: bool = True,
) -> tuple[list[str], bool]:
    if not profile:
        return [], False
    bits: list[str] = []
    height_cm = getattr(profile, "height_cm", None)
    weight_kg = getattr(profile, "weight_kg", None)
    if height_cm:
        bits.append(f"approximately {height_cm}cm tall")
    if weight_kg:
        bits.append(f"weighing approximately {weight_kg}kg")
    if height_cm and weight_kg:
        bmi = weight_kg / ((height_cm / 100.0) ** 2)
        if bmi < 18.5:
            build = "slender lean build"
        elif bmi < 21.5:
            build = "slim proportioned build"
        elif bmi < 24.5:
            build = "balanced medium build"
        elif bmi < 27.5:
            build = "solid fuller medium-sturdy build"
        else:
            build = "broad full-figured build"
        bits.append(build)
    if include_style_tags:
        style_tags = getattr(profile, "style_tags", None) or []
        if style_tags:
            styles = ", ".join(STYLE_LABELS.get(s, s) for s in style_tags[:3])
            bits.append(f"styling vibe: {styles}")
    return bits, bool(height_cm or weight_kg)


def build_outfit_render_prompt(
    *,
    mode: str,
    item_descs: list[str],
    profile: UserProfile | None,
    occasions: list[str],
    scene_hint: str | None,
    has_portrait: bool = False,
    seasons: list[str] | None = None,
    items: list[Item] | None = None,
    canvas_background: str | None = None,
    scene_preset: str | None = None,
    recent_scene_keys: list[str] | None = None,
    variation_seed: str | None = None,
    resolved_scene: ResolvedRenderScene | None = None,
) -> str:
    items_block = "\n".join(item_descs)
    occ_text = ", ".join(OCCASION_LABELS.get(o, o) for o in occasions) if occasions else "日常休闲"
    occ_en = ", ".join(OCCASION_LABELS_EN.get(o, o) for o in occasions) if occasions else "everyday casual wear"
    clean_scene = sanitize_scene_hint(scene_hint, max_len=80)

    scene = resolved_scene or select_render_scene(
        mode=mode,
        occasions=occasions,
        seasons=seasons,
        items=items,
        style_tags=(getattr(profile, "style_tags", None) or []) if (mode == OutfitRenderMode.MODEL and profile) else [],
        canvas_background=canvas_background,
        scene_preset=scene_preset,
        scene_hint=clean_scene,
        recent_scene_keys=recent_scene_keys,
        variation_seed=variation_seed,
    )

    if mode == OutfitRenderMode.MODEL:
        proportion_bits, has_body_metrics = _describe_body_profile(
            profile,
            include_style_tags=not has_portrait,
        )
        backdrop_lines: list[str] = []
        if scene.preset:
            backdrop_lines.append(scene.preset.env_prompt)
            if clean_scene:
                backdrop_lines.append(
                    f"Additional user atmosphere and styling direction (prioritize this mood): {clean_scene}."
                )
        else:
            backdrop_lines.append(
                f"Setting, backdrop, and lighting atmosphere: {clean_scene}. Match the environment, natural "
                "lighting direction, realistic shadows, and subtle background depth-of-field to this scene while "
                "keeping the entire outfit sharply in focus as the hero subject."
            )
        if scene.needs_dark_rim_light:
            backdrop_lines.append(
                "Lighting safeguard: add subtle rim and edge separation lighting so dark garments remain crisp "
                "and clearly separated from the dark background."
            )
        backdrop = "\n".join(backdrop_lines)

        proportion_req = (
            "- Accurately reflect this person's real stature, natural everyday head-to-body ratio, "
            "shoulder/waist silhouette, and realistic garment fit, hem length, sleeve drape, and trouser break "
            "true to their stated height and weight.\n"
            if has_body_metrics
            else ""
        )

        if has_portrait:
            framing = portrait_framing_style(scene.preset)
            portrait_pose = select_portrait_pose(
                variation_seed or f"portrait:{scene.preset.key if scene.preset else clean_scene}"
            )
            body_clause = f" ({', '.join(proportion_bits)})" if proportion_bits else ""
            return (
                f"Create a {framing} showing the EXACT SAME real person "
                f"from Reference image 1 (Subject Portrait){body_clause}, wearing EVERY SINGLE clothing item "
                f"and accessory from Reference images 2 onward as one cohesive outfit for {occ_en}.\n"
                "Reference image roles:\n"
                "- Reference image 1 (PRIMARY IDENTITY & FACE ANCHOR): Provides ONLY this exact real person's "
                "head, face, facial identity, skin tone, hair, and natural likeness. Ignore the original clothing, "
                "pose, and background in Reference image 1.\n"
                f"Garment reference items (Reference images 2 onward — OUTFIT GARMENTS ONLY):\n{items_block}\n"
                "CRITICAL IDENTITY & FACE CONTINUITY LOCK (Highest Priority):\n"
                "- Preserve the EXACT facial identity of the person in Reference image 1 so someone who knows them "
                "in real life immediately recognizes them as the exact same person.\n"
                "- Keep ALL distinctive facial geometry and features from Reference image 1 strictly unchanged: "
                "exact face shape, jawline, chin, cheek fullness, forehead, eye shape, eyelids, eye spacing, "
                "eyebrows, nose bridge, nose width and tip, lip shape and fullness, ears, natural skin tone, "
                "authentic natural skin texture, apparent age, and natural expression vibe.\n"
                "- Preserve their exact hairstyle from Reference image 1 (hairline, length, parting, texture, "
                "bangs/fringe, and hair color), as well as any glasses or facial hair worn in Reference image 1.\n"
                "- Do NOT beautify, glamorize, slim the face, enlarge the eyes, over-smooth skin, add unrequested "
                "makeup, shift age, or substitute a generic fashion-model face.\n"
                "- Keep the head, face, hair, and likeness from Reference image 1 intact; replace ONLY the original "
                "clothing below the neck/collar and the background from Reference image 1, dressing them exclusively "
                "in Reference images 2 onward and blending only natural ambient lighting onto the face without "
                "altering any facial feature.\n"
                "Outfit, proportion, and framing requirements:\n"
                f"{proportion_req}"
                "- Strictly preserve every reference garment's exact color, fabric texture, pattern, print, cut, "
                "length, buttons, zippers, logos, and silhouette from Reference images 2 onward.\n"
                "- Render realistic garment layering, natural fabric drape, and accurate scale across clothing, "
                "footwear, and bags.\n"
                "- Do NOT replace or omit any reference item, and do NOT add unrequested statement outerwear, hats, "
                "sunglasses, or bags.\n"
                f"- Pose and framing: {portrait_pose} Keep full head-to-toe framing so shoes, bags, and every "
                "garment layer remain clearly visible while the face stays sharply resolved and unobstructed.\n"
                "- Face visibility and lighting: keep the face facing toward the camera with clean, even, true-to-life "
                "illumination so shadows or color casts never obscure or distort facial features or skin tone.\n"
                f"{backdrop}"
            )

        framing = scene.preset.framing_style if scene.preset else "vertical 3:4 full-body editorial fashion photograph"
        pose_req = (
            f"- Pose and framing: {scene.pose_or_layout} Keep full head-to-toe framing so shoes, bags, and every "
            "garment layer remain clearly visible.\n"
        )
        gender_map = {
            "female": "young East Asian female fashion model",
            "male": "young East Asian male fashion model",
            "neutral": "androgynous East Asian fashion model",
        }
        gender_desc = gender_map.get(
            getattr(profile, "gender_preference", "neutral") if profile else "neutral",
            gender_map["neutral"],
        )
        model_spec = ", ".join([gender_desc, *proportion_bits])
        return (
            f"Create a {framing} of a {model_spec} "
            f"wearing EVERY SINGLE clothing item and accessory shown in the reference images as one cohesive outfit "
            f"suitable for {occ_text}.\n"
            f"Reference items:\n{items_block}\n"
            "Requirements:\n"
            f"{proportion_req}"
            "- Strictly preserve every reference item's exact color, fabric texture, pattern, print, cut, length, buttons, and silhouette.\n"
            "- Show realistic layering and natural fabric drape with authentic lighting integration.\n"
            f"{pose_req}"
            "- Do NOT replace or omit any reference item, and do NOT add unrequested statement outerwear or bags.\n"
            f"{backdrop}"
        )

    framing = scene.preset.framing_style if scene.preset else "vertical 3:4 overhead editorial flat-lay photograph"
    surface_lines: list[str] = []
    if scene.preset:
        surface_lines.append(scene.preset.env_prompt)
        if clean_scene:
            surface_lines.append(
                f"Additional user surface and mood direction (prioritize this mood): {clean_scene}."
            )
    else:
        surface_lines.append(
            f"Surface and lighting mood: {clean_scene}. Render realistic surface texture, unified directional "
            "lighting, and soft natural contact shadows across every piece."
        )
    if scene.needs_dark_rim_light:
        surface_lines.append(
            "Lighting safeguard: use subtle directional edge light so dark garments stay crisply separated from the dark surface."
        )
    backdrop = "\n".join(surface_lines)
    return (
        f"Create a {framing} arranging ALL clothing items, shoes, "
        f"bags, and accessories from the reference images into a refined magazine outfit layout for {occ_text}.\n"
        f"Reference items:\n{items_block}\n"
        "Requirements:\n"
        f"- Layout: {scene.pose_or_layout}\n"
        "- Strictly preserve each item's exact original color, pattern, print, fabric weave, logo, and proportions from the reference images.\n"
        "- Realistic subtle fabric folds and unified lighting across every piece so it looks photographed together in one shot.\n"
        "- Keep the layout clean, breathable, and uncluttered with zero text, watermarks, or extra unrequested garments or props.\n"
        f"{backdrop}"
    )


def _describe_item(idx: int, item: Item) -> str:
    cat = CATEGORY_BY_ID.get(item.category_id)
    slot_zh = SLOT_LABELS.get(cat.slot, "单品") if cat else "单品"
    cat_zh = cat.name_zh if cat else "单品"
    color_zh = COLOR_BY_KEY[item.primary_color].name_zh if item.primary_color in COLOR_BY_KEY else ""
    mat_zh = MATERIAL_LABELS.get(item.material, "") if item.material else ""
    parts = [p for p in (slot_zh, color_zh, mat_zh, cat_zh, item.name) if p]
    return f"- Reference image {idx}: " + " / ".join(dict.fromkeys(parts))


def _group_reference(photos: list[bytes]) -> bytes:
    if len(photos) == 1:
        return _normalize_ref_image(photos[0])
    # 20 garments / 7 available references (with portrait) needs at most 3 cells.
    height = 1024 if len(photos) == 2 else 512
    sheet = Image.new("RGB", (1024, 1024), "white")
    for idx, raw in enumerate(photos):
        with Image.open(io.BytesIO(raw)) as source:
            photo = ImageOps.exif_transpose(source).convert("RGBA")
        photo.thumbnail((504, height - 8), Image.Resampling.LANCZOS)
        x = idx % 2 * 512 + (512 - photo.width) // 2
        y = idx // 2 * height + (height - photo.height) // 2
        sheet.paste(photo, (x, y), photo)
    buf = io.BytesIO()
    sheet.save(buf, format="PNG")
    return buf.getvalue()


def _normalize_ref_image(raw: bytes, max_dim: int = 1024) -> bytes:
    img = Image.open(io.BytesIO(raw)).convert("RGBA")
    if max(img.size) > max_dim:
        img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _normalize_portrait_image(raw: bytes, max_dim: int = 1536) -> bytes:
    img = Image.open(io.BytesIO(raw))
    img = ImageOps.exif_transpose(img).convert("RGB")
    if max(img.size) > max_dim:
        img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()
