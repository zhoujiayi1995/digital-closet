from enum import StrEnum


class GenderPreference(StrEnum):
    FEMALE = "female"
    MALE = "male"
    NEUTRAL = "neutral"


class ThemeMode(StrEnum):
    LIGHT = "light"
    DARK = "dark"
    SYSTEM = "system"


class TemperatureUnit(StrEnum):
    C = "C"
    F = "F"


class ItemStatus(StrEnum):
    PROCESSING = "processing"
    REVIEW_FAILED = "review_failed"
    PENDING_REVIEW = "pending_review"
    ACTIVE = "active"
    STORED = "stored"
    PENDING_DISPOSAL = "pending_disposal"
    DISPOSED = "disposed"


class SegmentationStatus(StrEnum):
    PENDING = "pending"
    PROCESSING = "processing"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    SKIPPED = "skipped"


class CoverStatus(StrEnum):
    PENDING = "pending"
    PROCESSING = "processing"
    SUCCEEDED = "succeeded"
    FAILED = "failed"


class OutfitSource(StrEnum):
    MANUAL = "manual"
    AI = "ai"
    RULE = "rule"


class WearLogType(StrEnum):
    ACTUAL = "actual"
    PLANNED = "planned"
    CANCELLED = "cancelled"


class JobStatus(StrEnum):
    QUEUED = "queued"
    PROCESSING = "processing"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    TIMEOUT = "timeout"
    CANCELLED = "cancelled"


class JobType(StrEnum):
    SEGMENTATION = "segmentation"
    ATTRIBUTE_RECOGNITION = "attribute_recognition"
    OUTFIT_COVER_RENDER = "outfit_cover_render"
    OUTFIT_AI_RENDER = "outfit_ai_render"
    AI_STYLING = "ai_styling"
    WEATHER_BACKFILL = "weather_backfill"
    STATS_RECOMPUTE = "stats_recompute"


class OutfitRenderMode(StrEnum):
    FLATLAY = "flatlay"
    MODEL = "model"


class ThinkingDepth(StrEnum):
    OFF = "off"
    LOW = "low"
    HIGH = "high"
    MAX = "max"


THINKING_DEPTH_VALUES: tuple[str, ...] = (
    ThinkingDepth.OFF,
    ThinkingDepth.LOW,
    ThinkingDepth.HIGH,
    ThinkingDepth.MAX,
)
DEFAULT_ASSISTANT_THINKING_DEPTH = ThinkingDepth.HIGH


def resolve_thinking_depth(
    value: str | None,
    *,
    default: str = DEFAULT_ASSISTANT_THINKING_DEPTH,
) -> str:
    cleaned = str(value or "").strip().lower()
    if cleaned == "none":
        return ThinkingDepth.OFF
    if cleaned in THINKING_DEPTH_VALUES:
        return cleaned
    return default


class Slot(StrEnum):
    TOP = "top"
    BOTTOM = "bottom"
    OUTER = "outer"
    ONEPIECE = "onepiece"
    SHOES = "shoes"
    BAG = "bag"
    ACCESSORY = "accessory"
    INTIMATE = "intimate"


class Season(StrEnum):
    SPRING = "spring"
    SUMMER = "summer"
    AUTUMN = "autumn"
    WINTER = "winter"


class Occasion(StrEnum):
    COMMUTE = "commute"
    CASUAL = "casual"
    FORMAL = "formal"
    SPORT = "sport"
    HOME = "home"
    DATE = "date"
    VACATION = "vacation"
    PARTY = "party"


class ImageKind(StrEnum):
    ORIGINAL = "original"
    CUTOUT = "cutout"
    OUTFIT_COVER = "outfit_cover"
    OUTFIT_AI_RENDER = "outfit_ai_render"
    WEAR_PHOTO = "wear_photo"
    AVATAR = "avatar"
    PORTRAIT = "portrait"
    ASSISTANT_REF = "assistant_ref"


class WeatherDataType(StrEnum):
    CURRENT = "current"
    FORECAST = "forecast"
    ARCHIVE = "archive"


class GenerationMode(StrEnum):
    MODEL = "model"
    RULE = "rule"


class SuggestionStatus(StrEnum):
    PENDING = "pending"
    PROCESSING = "processing"
    SUCCEEDED = "succeeded"
    FAILED = "failed"


class FeedbackSentiment(StrEnum):
    LIKE = "like"
    DISLIKE = "dislike"


class FeedbackReason(StrEnum):
    OCCASION_MISMATCH = "occasion_mismatch"
    COLOR_CLASH = "color_clash"
    TEMPERATURE_MISMATCH = "temperature_mismatch"
    ITEM_DISLIKED = "item_disliked"


class StyleTag(StrEnum):
    MINIMAL = "minimal"
    COMMUTE = "commute"
    STREET = "street"
    VINTAGE = "vintage"
    SWEET = "sweet"
    NEUTRAL = "neutral"
    SPORTY = "sporty"
    PREPPY = "preppy"
    ELEGANT = "elegant"
    OUTDOOR = "outdoor"


class Material(StrEnum):
    COTTON = "cotton"
    LINEN = "linen"
    SILK = "silk"
    WOOL = "wool"
    CASHMERE = "cashmere"
    DOWN = "down"
    DENIM = "denim"
    LEATHER = "leather"
    SUEDE = "suede"
    POLYESTER = "polyester"
    NYLON = "nylon"
    ACRYLIC = "acrylic"
    VISCOSE = "viscose"
    KNIT = "knit"
    FLEECE = "fleece"
    BLEND = "blend"
    OTHER = "other"


class TemperatureBand(StrEnum):
    FRIGID = "frigid"
    COLD = "cold"
    COOL = "cool"
    MILD = "mild"
    WARM = "warm"
    HOT = "hot"
    SWELTERING = "sweltering"


ALLOWED_ITEM_TRANSITIONS: dict[ItemStatus, set[ItemStatus]] = {
    ItemStatus.PROCESSING: {ItemStatus.PENDING_REVIEW, ItemStatus.REVIEW_FAILED},
    ItemStatus.REVIEW_FAILED: {ItemStatus.PROCESSING, ItemStatus.PENDING_REVIEW},
    ItemStatus.PENDING_REVIEW: {ItemStatus.ACTIVE},
    ItemStatus.ACTIVE: {ItemStatus.STORED, ItemStatus.PENDING_DISPOSAL},
    ItemStatus.STORED: {ItemStatus.ACTIVE, ItemStatus.PENDING_DISPOSAL},
    ItemStatus.PENDING_DISPOSAL: {ItemStatus.DISPOSED, ItemStatus.ACTIVE},
    ItemStatus.DISPOSED: set(),
}

VISIBLE_DEFAULT_STATUSES = {ItemStatus.PROCESSING, ItemStatus.REVIEW_FAILED, ItemStatus.PENDING_REVIEW, ItemStatus.ACTIVE}
STAT_COUNTED_STATUSES = {ItemStatus.ACTIVE, ItemStatus.STORED, ItemStatus.PENDING_DISPOSAL}
RECOMMENDABLE_STATUSES = {ItemStatus.ACTIVE}

OCCASION_LABELS: dict[str, str] = {
    "commute": "通勤",
    "casual": "休闲",
    "formal": "正式",
    "sport": "运动",
    "home": "居家",
    "date": "约会",
    "vacation": "度假",
    "party": "派对",
}

SEASON_LABELS: dict[str, str] = {
    "spring": "春",
    "summer": "夏",
    "autumn": "秋",
    "winter": "冬",
}

STYLE_LABELS: dict[str, str] = {
    "minimal": "简约",
    "commute": "通勤",
    "street": "街头",
    "vintage": "复古",
    "sweet": "甜美",
    "neutral": "中性",
    "sporty": "运动",
    "preppy": "学院",
    "elegant": "优雅",
    "outdoor": "户外",
}

MATERIAL_LABELS: dict[str, str] = {
    "cotton": "棉",
    "linen": "麻",
    "silk": "丝",
    "wool": "羊毛",
    "cashmere": "羊绒",
    "down": "羽绒",
    "denim": "牛仔",
    "leather": "皮革",
    "suede": "麂皮",
    "polyester": "涤纶",
    "nylon": "尼龙",
    "acrylic": "腈纶",
    "viscose": "粘胶",
    "knit": "针织",
    "fleece": "摇粒绒",
    "blend": "混纺",
    "other": "其他",
}

SLOT_LABELS: dict[str, str] = {
    "top": "上装",
    "bottom": "下装",
    "outer": "外套",
    "onepiece": "连体装",
    "shoes": "鞋履",
    "bag": "包袋",
    "accessory": "配饰",
    "intimate": "内衣家居",
}

WARMTH_LABELS: dict[int, tuple[str, str]] = {
    1: ("极薄", "单穿仅适合炎热天气，几乎无保暖性"),
    2: ("轻薄", "春秋单穿或夏季叠穿，轻微保暖"),
    3: ("中等", "明显保暖，春秋主力"),
    4: ("保暖", "冬季必需，可抵御明显低温"),
    5: ("极暖", "严寒专用"),
}

MATERIAL_WARMTH_DELTA: dict[str, int] = {
    "down": 2,
    "cashmere": 1,
    "wool": 1,
    "fleece": 1,
    "leather": 1,
    "silk": -1,
    "linen": -1,
}

DEFAULT_CANVAS_BACKGROUND = "grid_dark"

# key -> (name_zh, fallback_hex, group, tone)
CANVAS_BACKGROUND_SPECS: dict[str, tuple[str, str, str, str]] = {
    "grid_dark": ("暗黑切割垫", "#13161F", "grid", "dark"),
    "grid_light": ("潮白切割垫", "#F2F1EC", "grid", "light"),
    "blush_dark": ("莓雾微光", "#1E1722", "blush", "dark"),
    "blush_light": ("桃雾日光", "#F3E7E6", "blush", "light"),
    "neon_dark": ("霓虹暗墙", "#141824", "neon", "dark"),
    "neon_light": ("荧光潮墙", "#ECEAE2", "neon", "light"),
    "pearl_dark": ("黑蝶贝光", "#191B26", "pearl", "dark"),
    "pearl_light": ("贝母柔光", "#EFEBF3", "pearl", "light"),
    "matte_dark": ("暗房哑光", "#171920", "matte", "dark"),
    "matte_light": ("极简潮白", "#F2F4F7", "matte", "light"),
}

CANVAS_BACKGROUNDS: dict[str, tuple[str, str]] = {
    key: (name_zh, hex_color)
    for key, (name_zh, hex_color, _, _) in CANVAS_BACKGROUND_SPECS.items()
}

LEGACY_CANVAS_BACKGROUND_MAP: dict[str, str] = {
    "kinari": "grid_light",
    "ash": "blush_light",
    "sand": "pearl_light",
    "linen": "neon_light",
    "mist": "pearl_light",
    "white": "matte_light",
    "concrete_dark": "blush_dark",
    "concrete_light": "blush_light",
    "metal_dark": "pearl_dark",
    "metal_light": "pearl_light",
}


def resolve_canvas_background(key: str | None, default: str = DEFAULT_CANVAS_BACKGROUND) -> str:
    """Resolve current or legacy canvas_background keys into a valid studio backdrop key."""
    if key in CANVAS_BACKGROUND_SPECS:
        return key
    if key in LEGACY_CANVAS_BACKGROUND_MAP:
        return LEGACY_CANVAS_BACKGROUND_MAP[key]
    return default if default in CANVAS_BACKGROUND_SPECS else DEFAULT_CANVAS_BACKGROUND


def is_dark_canvas_background(key: str | None) -> bool:
    resolved = resolve_canvas_background(key)
    return CANVAS_BACKGROUND_SPECS[resolved][3] == "dark"


def sync_canvas_background_tone(key: str | None, tone: str) -> str:
    """Return the dark or light sibling key for the same studio backdrop style group."""
    resolved = resolve_canvas_background(key)
    group = CANVAS_BACKGROUND_SPECS[resolved][2]
    target_tone = "light" if tone == "light" else "dark"
    candidate = f"{group}_{target_tone}"
    return candidate if candidate in CANVAS_BACKGROUND_SPECS else resolved

ADJACENT_OCCASIONS: dict[str, set[str]] = {
    "commute": {"casual", "formal"},
    "casual": {"commute", "vacation", "date", "home"},
    "formal": {"commute", "party", "date"},
    "sport": {"casual", "home"},
    "home": {"casual"},
    "date": {"casual", "party", "formal"},
    "vacation": {"casual", "date"},
    "party": {"date", "formal"},
}
