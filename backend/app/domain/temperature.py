from dataclasses import dataclass

from app.domain.enums import TemperatureBand


@dataclass(frozen=True)
class TemperatureBandDef:
    key: str
    name_zh: str
    min_temp: float | None
    max_temp: float | None
    core_warmth: int
    warmth_min: int
    warmth_max: int
    layers: int
    needs_outer: bool
    headline: str
    description: str
    skeleton: str
    color_light: str
    color_dark: str


TEMPERATURE_BANDS: list[TemperatureBandDef] = [
    TemperatureBandDef(
        TemperatureBand.FRIGID, "严寒", None, 0, 5, 4, 5, 4, True,
        "全副武装", "羽绒服或厚呢大衣，内搭厚毛衣，加绒下装，围巾手套帽子齐全",
        "保暖内衣 + 厚毛衣 + 羽绒服 + 加绒裤 + 雪地靴",
        "#5B7C9E", "#7B9CBE",
    ),
    TemperatureBandDef(
        TemperatureBand.COLD, "寒冷", 0, 9, 4, 3, 5, 3, True,
        "厚外套必需", "大衣或棉服，内搭针织衫，配长靴或加绒鞋",
        "打底 + 毛衣 + 大衣 + 长裤 + 短靴",
        "#7A96B5", "#95B1D0",
    ),
    TemperatureBandDef(
        TemperatureBand.COOL, "微凉", 10, 16, 3, 2, 4, 3, True,
        "需要一件外套", "夹克、风衣或厚针织衫，长裤为主",
        "长袖 + 针织衫或夹克 + 长裤 + 休闲鞋",
        "#6F9483", "#8DB2A1",
    ),
    TemperatureBandDef(
        TemperatureBand.MILD, "温和", 17, 21, 2, 1, 3, 2, False,
        "单件长袖刚好", "长袖上衣或薄针织，早晚可备一件薄外套",
        "长袖或薄针织 + 长裤或长裙 + 平底鞋",
        "#8A9B6B", "#A8B989",
    ),
    TemperatureBandDef(
        TemperatureBand.WARM, "温热", 22, 27, 2, 1, 2, 1, False,
        "轻薄透气即可", "短袖或薄长袖，注意室内空调可备薄开衫",
        "短袖或衬衫 + 长裤或半裙 + 帆布鞋",
        "#C09545", "#D4A95C",
    ),
    TemperatureBandDef(
        TemperatureBand.HOT, "炎热", 28, 32, 1, 1, 2, 1, False,
        "越轻薄越好", "短袖、短裤或轻薄连衣裙，选透气材质",
        "短袖或吊带 + 短裤或短裙 + 凉鞋",
        "#C87F4E", "#DC9366",
    ),
    TemperatureBandDef(
        TemperatureBand.SWELTERING, "酷热", 32, None, 1, 1, 1, 1, False,
        "透气与防晒优先", "麻、真丝等透气材质，浅色为主，注意防晒",
        "无袖或短袖 + 阔腿薄裤 + 凉鞋 + 遮阳帽",
        "#B44E3E", "#C86D5C",
    ),
]

BAND_BY_KEY = {b.key: b for b in TEMPERATURE_BANDS}

SNOW_CODES = {71, 73, 75, 77, 85, 86}


def decision_temperature(apparent_max: float, apparent_min: float) -> float:
    return 0.6 * apparent_max + 0.4 * apparent_min


def band_for_temperature(decision_temp: float) -> TemperatureBandDef:
    if decision_temp < 0:
        return BAND_BY_KEY[TemperatureBand.FRIGID]
    if decision_temp <= 9:
        return BAND_BY_KEY[TemperatureBand.COLD]
    if decision_temp <= 16:
        return BAND_BY_KEY[TemperatureBand.COOL]
    if decision_temp <= 21:
        return BAND_BY_KEY[TemperatureBand.MILD]
    if decision_temp <= 27:
        return BAND_BY_KEY[TemperatureBand.WARM]
    if decision_temp <= 32:
        return BAND_BY_KEY[TemperatureBand.HOT]
    return BAND_BY_KEY[TemperatureBand.SWELTERING]


def percentile(values: list[float], fraction: float) -> float:
    """Linear-interpolated percentile, equivalent to PostgreSQL percentile_cont."""
    ordered = sorted(values)
    position = (len(ordered) - 1) * fraction
    lower = int(position)
    upper = min(lower + 1, len(ordered) - 1)
    return ordered[lower] + (ordered[upper] - ordered[lower]) * (position - lower)


def temperature_insight(snapshots: list[dict | None], min_samples: int) -> dict | None:
    """Derive the range an item is really worn in. None when the sample is too small."""
    usable = [
        s
        for s in snapshots
        if s and s.get("apparent_temp_min") is not None and s.get("apparent_temp_max") is not None
    ]
    if not usable or len(usable) < min_samples:
        return None
    lows = [float(s["apparent_temp_min"]) for s in usable]
    highs = [float(s["apparent_temp_max"]) for s in usable]
    counts: dict[str, int] = {}
    for low, high in zip(lows, highs, strict=True):
        band = band_for_temperature(decision_temperature(high, low)).key
        counts[band] = counts.get(band, 0) + 1
    return {
        "sample_size": len(usable),
        # P10..P90 keeps one-off outliers from stretching the range.
        "comfortable_range": {
            "min": round(percentile(lows, 0.10), 1),
            "max": round(percentile(highs, 0.90), 1),
        },
        "distribution": [
            {"band": b.key, "band_text": b.name_zh, "count": counts[b.key]}
            for b in TEMPERATURE_BANDS
            if b.key in counts
        ],
    }


SEASONS_BY_WARMTH: dict[int, tuple[str, ...]] = {
    1: ("spring", "summer"),
    2: ("spring", "autumn"),
    3: ("spring", "autumn", "winter"),
    4: ("autumn", "winter"),
    5: ("winter",),
}


def infer_warmth(category_default: int | None, material: str | None) -> int:
    from app.domain.enums import MATERIAL_WARMTH_DELTA

    warmth = category_default or 2
    if material:
        warmth += MATERIAL_WARMTH_DELTA.get(material, 0)
    return max(1, min(5, warmth))


def build_advice(
    *,
    apparent_max: float,
    apparent_min: float,
    weather_code: int,
    precipitation_probability: int | None,
    wind_speed_max: float | None,
    uv_index_max: float | None,
    relative_humidity: int | None,
    is_precipitation: bool,
    severity: int,
) -> dict:
    from app.domain.weather_codes import is_snow_code

    decision = decision_temperature(apparent_max, apparent_min)
    band = band_for_temperature(decision)
    notes: list[str] = []
    warmth_core = band.core_warmth
    warmth_min, warmth_max = band.warmth_min, band.warmth_max
    needs_outer = band.needs_outer

    diurnal = apparent_max - apparent_min
    if diurnal > 8:
        notes.append(f"昼夜温差 {diurnal:.1f} 度，建议叠穿或备一件外套")
        needs_outer = True

    if wind_speed_max is not None and wind_speed_max > 25:
        notes.append("今天风大，体感比温度更冷")
        warmth_core = min(5, warmth_core + 1)
        warmth_max = min(5, warmth_max + 1)
        needs_outer = True

    if relative_humidity is not None and relative_humidity > 80 and decision < 12:
        notes.append("湿冷，体感比数字更冷")
        warmth_core = min(5, warmth_core + 1)

    if is_precipitation:
        notes.append("记得带伞")
        if precipitation_probability and precipitation_probability >= 60:
            notes.append(f"降水概率 {precipitation_probability}%，建议避开麂皮鞋履与包袋")

    if severity >= 3:
        notes.append("降水较强，建议防水鞋履，避开浅色下装")

    if is_snow_code(weather_code):
        notes.append("有雪，建议防滑鞋履")
        warmth_core = min(5, warmth_core + 1)

    if uv_index_max is not None and uv_index_max >= 8:
        notes.append("紫外线极强，建议物理防晒（帽子、墨镜、防晒衣）")
    elif uv_index_max is not None and uv_index_max >= 6:
        notes.append("紫外线较强，注意防晒")

    if decision > 35:
        notes.append("今天极热，注意防晒补水")

    return {
        "band": band.key,
        "band_name": band.name_zh,
        "headline": band.headline,
        "description": band.description,
        "skeleton": band.skeleton,
        "layers": band.layers,
        "warmth_core": warmth_core,
        "warmth_range": {"min": warmth_min, "max": warmth_max},
        "needs_outer": needs_outer,
        "notes": notes,
        "decision_temp": round(decision, 1),
    }
