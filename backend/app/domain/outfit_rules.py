from collections import Counter

from app.domain.colors import PATTERN_KEYS, WARM_KEYS, COOL_KEYS, NEUTRAL_KEYS
from app.domain.enums import Slot

CANVAS_WIDTH = 1080
CANVAS_HEIGHT = 1440
MAX_LAYERS = 20

SLOT_LIMITS: dict[str, tuple[int, int]] = {
    Slot.TOP: (0, 2),
    Slot.BOTTOM: (0, 1),
    Slot.ONEPIECE: (0, 1),
    Slot.OUTER: (0, 1),
    Slot.SHOES: (0, 1),
    Slot.BAG: (0, 1),
    Slot.ACCESSORY: (0, 5),
    Slot.INTIMATE: (0, 0),
}

DEFAULT_PLACEMENT: dict[str, tuple[float, float, float, float]] = {
    # slot: (pos_x, pos_y, width, height)
    Slot.TOP: (540, 420, 460, 520),
    Slot.BOTTOM: (540, 880, 400, 560),
    Slot.ONEPIECE: (540, 620, 480, 900),
    Slot.OUTER: (320, 400, 440, 640),
    Slot.SHOES: (540, 1240, 280, 240),
    Slot.BAG: (860, 720, 220, 280),
    Slot.ACCESSORY: (900, 360, 160, 160),
    Slot.INTIMATE: (540, 720, 360, 400),
}


def slot_counts(slots: list[str]) -> Counter:
    return Counter(slots)


def is_complete_outfit(slots: list[str]) -> bool:
    counts = slot_counts(slots)
    has_onepiece = counts[Slot.ONEPIECE] >= 1
    has_top_bottom = counts[Slot.TOP] >= 1 and counts[Slot.BOTTOM] == 1
    return has_onepiece or has_top_bottom


def validate_slot_constraints(slots: list[str]) -> list[str]:
    errors: list[str] = []
    counts = slot_counts(slots)
    if counts[Slot.ONEPIECE] and counts[Slot.BOTTOM]:
        errors.append("连体装不能与下装同时出现")
    if not is_complete_outfit(slots):
        errors.append("搭配需包含上装与下装，或包含连体装")
    for slot, (lo, hi) in SLOT_LIMITS.items():
        n = counts[slot]
        if n < lo or n > hi:
            errors.append(f"{slot} 数量 {n} 超出允许范围 {lo}-{hi}")
    return errors


def placement_for_slot(slot: str, index: int = 0) -> dict:
    x, y, w, h = DEFAULT_PLACEMENT.get(slot, (540, 720, 360, 400))
    if slot == Slot.ACCESSORY:
        y = 280 + index * 180
    if slot == Slot.TOP and index == 1:
        x, y = 620, 380
        w, h = 400, 460
    return {
        "pos_x": float(x),
        "pos_y": float(y),
        "width": float(w),
        "height": float(h),
        "rotation": 0.0,
        "flip_h": False,
    }


def color_clash(colors: list[str | None]) -> bool:
    chromatic = [c for c in colors if c and c not in NEUTRAL_KEYS and c not in PATTERN_KEYS]
    unique = set(chromatic)
    if len(unique) > 2:
        return True
    pattern_count = sum(1 for c in colors if c in PATTERN_KEYS)
    if pattern_count > 1:
        return True
    has_warm = any(c in WARM_KEYS for c in chromatic)
    has_cool = any(c in COOL_KEYS for c in chromatic)
    if has_warm and has_cool and len(chromatic) >= 2:
        return True
    return False
