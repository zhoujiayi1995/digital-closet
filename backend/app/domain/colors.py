from dataclasses import dataclass
from math import pow as mpow


@dataclass(frozen=True)
class ColorDef:
    key: str
    name_zh: str
    hex: str
    group: str


COLORS: list[ColorDef] = [
    ColorDef("white", "白色", "#FFFFFF", "neutral"),
    ColorDef("off_white", "米白", "#F5F1E8", "neutral"),
    ColorDef("light_gray", "浅灰", "#D4D4D4", "neutral"),
    ColorDef("gray", "中灰", "#909090", "neutral"),
    ColorDef("dark_gray", "深灰", "#4A4A4A", "neutral"),
    ColorDef("black", "黑色", "#1A1A1A", "neutral"),
    ColorDef("beige", "米色", "#E8DCC8", "earth"),
    ColorDef("khaki", "卡其", "#C3B091", "earth"),
    ColorDef("camel", "驼色", "#B08D57", "earth"),
    ColorDef("brown", "棕色", "#7A5230", "earth"),
    ColorDef("dark_brown", "深棕", "#4A3223", "earth"),
    ColorDef("red", "正红", "#C8102E", "warm"),
    ColorDef("wine", "酒红", "#722F37", "warm"),
    ColorDef("coral", "珊瑚色", "#F08080", "warm"),
    ColorDef("pink", "粉色", "#F4C2C2", "warm"),
    ColorDef("light_pink", "浅粉", "#FADADD", "warm"),
    ColorDef("rose", "玫红", "#C2185B", "warm"),
    ColorDef("orange", "橙色", "#E8703A", "warm"),
    ColorDef("ginger", "姜黄", "#C99A2E", "warm"),
    ColorDef("yellow", "黄色", "#F2D024", "warm"),
    ColorDef("light_yellow", "浅黄", "#F7EBA0", "warm"),
    ColorDef("mustard", "芥末黄", "#A5852B", "warm"),
    ColorDef("green", "绿色", "#4A7C3F", "cool"),
    ColorDef("light_green", "浅绿", "#A8C69F", "cool"),
    ColorDef("mint", "薄荷绿", "#B8E0D2", "cool"),
    ColorDef("olive", "军绿", "#6B7245", "cool"),
    ColorDef("dark_green", "墨绿", "#2E4A38", "cool"),
    ColorDef("light_blue", "浅蓝", "#B8D4E8", "cool"),
    ColorDef("sky_blue", "天蓝", "#6FA8DC", "cool"),
    ColorDef("blue", "蓝色", "#2E5C8A", "cool"),
    ColorDef("denim", "牛仔蓝", "#4A6D8C", "cool"),
    ColorDef("navy", "藏青", "#1F2A44", "cool"),
    ColorDef("royal_blue", "宝蓝", "#1F45A0", "cool"),
    ColorDef("purple", "紫色", "#6B4C8A", "cool"),
    ColorDef("light_purple", "浅紫", "#C5B3D9", "cool"),
    ColorDef("dark_purple", "深紫", "#3E2A56", "cool"),
    ColorDef("gold", "金色", "#C9A227", "metal"),
    ColorDef("silver", "银色", "#C0C0C0", "metal"),
    ColorDef("multicolor", "多色", "#888888", "pattern"),
    ColorDef("print", "印花", "#888888", "pattern"),
    ColorDef("stripe", "条纹", "#888888", "pattern"),
    ColorDef("plaid", "格纹", "#888888", "pattern"),
]

COLOR_BY_KEY = {c.key: c for c in COLORS}

NEUTRAL_KEYS = {"white", "off_white", "light_gray", "gray", "dark_gray", "black", "denim"}
EARTH_KEYS = {"beige", "khaki", "camel", "brown", "dark_brown"}
WARM_KEYS = {
    "red", "wine", "coral", "pink", "light_pink", "rose",
    "orange", "ginger", "yellow", "light_yellow", "mustard",
}
COOL_KEYS = {
    "green", "light_green", "mint", "olive", "dark_green",
    "light_blue", "sky_blue", "blue", "navy", "royal_blue",
    "purple", "light_purple", "dark_purple",
}
PATTERN_KEYS = {"multicolor", "print", "stripe", "plaid"}
METAL_KEYS = {"gold", "silver"}


def _srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else mpow((c + 0.055) / 1.055, 2.4)


def rgb_to_lab(r: int, g: int, b: int) -> tuple[float, float, float]:
    rl, gl, bl = _srgb_to_linear(r / 255), _srgb_to_linear(g / 255), _srgb_to_linear(b / 255)
    x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047
    y = rl * 0.2126729 + gl * 0.7151522 + bl * 0.0721750
    z = (rl * 0.0193339 + gl * 0.1191920 + bl * 0.9503041) / 1.08883

    def f(t: float) -> float:
        return mpow(t, 1 / 3) if t > 0.008856 else (7.787 * t + 16 / 116)

    fx, fy, fz = f(x), f(y), f(z)
    return 116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)


def _hex_to_rgb(hex_color: str) -> tuple[int, int, int]:
    h = hex_color.lstrip("#")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


_LAB_CACHE: dict[str, tuple[float, float, float]] = {
    c.key: rgb_to_lab(*_hex_to_rgb(c.hex)) for c in COLORS if c.group != "pattern"
}


def nearest_color_key(r: int, g: int, b: int) -> str:
    sample = rgb_to_lab(r, g, b)
    best_key = "gray"
    best_d = 1e9
    for key, lab in _LAB_CACHE.items():
        d = (sample[0] - lab[0]) ** 2 + (sample[1] - lab[1]) ** 2 + (sample[2] - lab[2]) ** 2
        if d < best_d:
            best_d = d
            best_key = key
    return best_key


def color_payload(key: str | None) -> dict | None:
    if not key:
        return None
    c = COLOR_BY_KEY.get(key)
    if not c:
        return {"key": key, "name_zh": key, "hex": "#888888"}
    return {"key": c.key, "name_zh": c.name_zh, "hex": c.hex, "group": c.group}


def colors_compatible(a: str | None, b: str | None) -> bool:
    if not a or not b or a == b:
        return True
    if a in NEUTRAL_KEYS or b in NEUTRAL_KEYS:
        return True
    if a in EARTH_KEYS and b in EARTH_KEYS:
        return True
    if a in WARM_KEYS and b in WARM_KEYS:
        return True
    if a in COOL_KEYS and b in COOL_KEYS:
        return True
    return False
