"""Weather and ranking policies shared by outfit generation and the home page."""

from dataclasses import replace

from app.domain.categories import CATEGORY_BY_CODE, CATEGORY_SEED
from app.domain.enums import Slot
from app.domain.temperature import BAND_BY_KEY, TemperatureBandDef

# Do not infer thermal relevance from warmth=1 or four-season availability.
# Shorts and running shoes, for instance, still need a temperature check.
SUN_CODES = {"sun_hat", "sunglasses"}
DECORATIVE_GROUPS = {CATEGORY_BY_CODE[code].id for code in ("jewelry", "belt")}
DECORATIVE_CODES = {"optical", "watch", "tie", "hair_acc", "jewelry", "belt", "glasses"}
NON_THERMAL_IDS = frozenset(
    cat.id
    for cat in CATEGORY_SEED
    if cat.slot == Slot.BAG
    or cat.parent_id in DECORATIVE_GROUPS
    or cat.code in DECORATIVE_CODES | SUN_CODES
)
SUN_IDS = frozenset(cat.id for cat in CATEGORY_SEED if cat.code in SUN_CODES)
WEATHER_SENSITIVE_IDS = frozenset(
    cat.id for cat in CATEGORY_SEED if cat.slot in (Slot.SHOES, Slot.BAG)
)
STYLING_IDS = frozenset(
    cat.id
    for cat in CATEGORY_SEED
    if cat.slot != Slot.INTIMATE
    and cat.code not in {"uncategorized", "uncategorized_group", "pending"}
)


def styling_band(weather: dict) -> TemperatureBandDef | None:
    """Use the same adjusted range for recall, scoring, validation and queued jobs."""
    band = BAND_BY_KEY.get(weather.get("temperature_band") or "")
    if not band:
        return None
    limits = weather.get("warmth_range") or {}
    return replace(
        band,
        warmth_min=limits.get("min", band.warmth_min),
        warmth_max=limits.get("max", band.warmth_max),
        core_warmth=weather.get("warmth_core", band.core_warmth),
        needs_outer=weather.get("needs_outer", band.needs_outer),
    )


def avoid_suede(weather: dict) -> bool:
    return (weather.get("severity") or 0) >= 3 or (
        weather.get("precipitation_probability_max") or 0
    ) >= 60


def warmth_gap(warmth: int, band: TemperatureBandDef | None) -> int:
    if not band:
        return 0
    return max(band.warmth_min - warmth, warmth - band.warmth_max, 0)
