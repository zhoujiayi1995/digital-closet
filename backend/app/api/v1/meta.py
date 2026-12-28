from fastapi import APIRouter, Depends, Request, Response

from app.config import Settings
from app.deps import settings_dep
from app.domain.brands import BRANDS
from app.domain.colors import COLORS
from app.domain.enums import (
    CANVAS_BACKGROUND_SPECS,
    MATERIAL_LABELS,
    OCCASION_LABELS,
    SEASON_LABELS,
    STYLE_LABELS,
    WARMTH_LABELS,
    OutfitRenderMode,
)
from app.domain.render_scenes import list_featured_presets
from app.domain.temperature import TEMPERATURE_BANDS
from app.domain.weather_codes import WMO_CODES

router = APIRouter(tags=["meta"])


@router.get("/health")
async def health(request: Request):
    db_ok = True
    redis_ok = True
    try:
        redis = request.app.state.redis
        await redis.ping()
    except Exception:
        redis_ok = False
    return {"status": "ok" if db_ok and redis_ok else "degraded", "database": db_ok, "redis": redis_ok}


@router.get("/meta/auth-capabilities")
async def auth_capabilities(settings: Settings = Depends(settings_dep)):
    return {
        "password_reset_enabled": settings.password_reset_enabled,
        "password_reset_expire_minutes": settings.PASSWORD_RESET_EXPIRE_MINUTES,
    }


@router.get("/meta/ai-capabilities")
async def ai_capabilities(settings: Settings = Depends(settings_dep)):
    seg_provider = settings.effective_segmentation_provider
    image_gen_ready = bool(settings.IMAGE_GEN_ENABLED and settings.IMAGE_GEN_API_KEY.strip())
    seg_ready = image_gen_ready if seg_provider == "image_gen" else True
    assistant_ready = bool(settings.ASSISTANT_ENABLED and settings.STYLING_API_KEY.strip())
    return {
        "segmentation_provider": seg_provider,
        "segmentation_configured": seg_ready,
        "attribute_recognition_enabled": bool(
            settings.ATTRIBUTE_RECOGNITION_ENABLED and settings.effective_vision_api_key
        ),
        "portrait_validation_enabled": settings.PORTRAIT_VALIDATION_ENABLED,
        "styling_enabled": bool(settings.STYLING_ENABLED and settings.STYLING_API_KEY),
        "styling_model": settings.STYLING_MODEL,
        "assistant_enabled": assistant_ready,
        "daily_suggestions_enabled": bool(assistant_ready and settings.ASSISTANT_DAILY_SUGGESTIONS_ENABLED),
        "styling_min_items": settings.AI_STYLING_MIN_ITEMS,
        "assistant_vision_enabled": bool(assistant_ready and settings.effective_vision_api_key.strip()),
        "assistant_model": settings.effective_assistant_model,
        "outfit_ai_render_enabled": image_gen_ready,
        "image_gen_model": settings.IMAGE_GEN_MODEL,
        "cutout_model": settings.effective_cutout_model,
        "lookbook_model": settings.effective_lookbook_model,
        "render_standard_model": settings.effective_render_standard_model,
        "render_high_model": settings.effective_render_high_model,
    }


@router.get("/meta/dictionaries")
async def dictionaries(response: Response):
    response.headers["ETag"] = '"dict-2026-12-25"'
    return {
        "version": "2026-12-25",
        "colors": [{"key": c.key, "name_zh": c.name_zh, "hex": c.hex, "group": c.group} for c in COLORS],
        "occasions": [{"key": k, "name_zh": v} for k, v in OCCASION_LABELS.items()],
        "seasons": [{"key": k, "name_zh": v} for k, v in SEASON_LABELS.items()],
        "materials": [{"key": k, "name_zh": v} for k, v in MATERIAL_LABELS.items()],
        "brands": [{"name": b.name, "aliases": list(b.aliases)} for b in BRANDS],
        "style_tags": [{"key": k, "name_zh": v} for k, v in STYLE_LABELS.items()],
        "warmth_levels": [
            {"level": k, "name_zh": v[0], "description": v[1]} for k, v in WARMTH_LABELS.items()
        ],
        "temperature_bands": [
            {
                "key": b.key,
                "name_zh": b.name_zh,
                "min": b.min_temp,
                "max": b.max_temp,
                "color": b.color_light,
            }
            for b in TEMPERATURE_BANDS
        ],
        "weather_codes": [
            {
                "code": c.code,
                "name_zh": c.name_zh,
                "icon": c.icon,
                "is_precipitation": c.is_precipitation,
                "severity": c.severity,
            }
            for c in WMO_CODES.values()
        ],
        "canvas_backgrounds": [
            {"key": k, "name_zh": name_zh, "hex": hex_color, "group": group, "tone": tone}
            for k, (name_zh, hex_color, group, tone) in CANVAS_BACKGROUND_SPECS.items()
        ],
        "render_scene_presets": {
            "flatlay": list_featured_presets(OutfitRenderMode.FLATLAY),
            "model": list_featured_presets(OutfitRenderMode.MODEL),
        },
    }
