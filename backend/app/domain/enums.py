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
    AI_STYLING = "ai_styling"
    WEATHER_BACKFILL = "weather_backfill"
    STATS_RECOMPUTE = "stats_recompute"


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
    WEAR_PHOTO = "wear_photo"
    AVATAR = "avatar"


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

CANVAS_BACKGROUNDS: dict[str, tuple[str, str]] = {
    "kinari": ("生成色", "#FAF8F5"),
    "white": ("纯白", "#FFFFFF"),
    "ash": ("灰白", "#EDEAE4"),
    "sand": ("砂色", "#F0E9DC"),
    "mist": ("雾青", "#E8ECEE"),
    "linen": ("亚麻", "#E6E1D6"),
}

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
