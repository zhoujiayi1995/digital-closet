from fastapi import APIRouter, Request, Response

from app.domain.colors import COLORS
from app.domain.enums import (
    CANVAS_BACKGROUNDS,
    MATERIAL_LABELS,
    OCCASION_LABELS,
    SEASON_LABELS,
    STYLE_LABELS,
    WARMTH_LABELS,
)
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


@router.get("/meta/dictionaries")
async def dictionaries(response: Response):
    response.headers["ETag"] = '"dict-2026-09-01"'
    return {
        "version": "2026-09-01",
        "colors": [{"key": c.key, "name_zh": c.name_zh, "hex": c.hex, "group": c.group} for c in COLORS],
        "occasions": [{"key": k, "name_zh": v} for k, v in OCCASION_LABELS.items()],
        "seasons": [{"key": k, "name_zh": v} for k, v in SEASON_LABELS.items()],
        "materials": [{"key": k, "name_zh": v} for k, v in MATERIAL_LABELS.items()],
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
            {"key": k, "name_zh": v[0], "hex": v[1]} for k, v in CANVAS_BACKGROUNDS.items()
        ],
    }
