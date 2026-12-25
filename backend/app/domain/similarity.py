from __future__ import annotations

import re
from typing import Literal

from app.domain.categories import CATEGORY_BY_ID, PENDING_CATEGORY_ID
from app.domain.colors import COLOR_BY_KEY, PATTERN_KEYS, rgb_to_lab

MatchLevel = Literal["duplicate", "similar", "related"]

# CIE76 distances. Kept lenient because shop lighting shifts sampled colors.
COLOR_CLOSE = 15.0
COLOR_SIMILAR = 30.0

MATCH_ORDER: dict[str, int] = {"duplicate": 0, "similar": 1, "related": 2}

_HEX_RE = re.compile(r"^#?[0-9a-fA-F]{6}$")


def is_hex_color(value: str) -> bool:
    return bool(_HEX_RE.match(value))


def group_id(category_id: int) -> int | None:
    """Return the level-2 category id, or None when only the body part is known."""
    cat = CATEGORY_BY_ID.get(category_id)
    if not cat or cat.id == PENDING_CATEGORY_ID or cat.level == 1:
        return None
    return cat.id if cat.level == 2 else cat.parent_id


def _lab(hex_color: str) -> tuple[float, float, float]:
    h = hex_color.lstrip("#")
    return rgb_to_lab(int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def color_distance(
    item_color: str | None, *, target_key: str | None = None, target_hex: str | None = None
) -> float | None:
    """Return the perceptual distance, or None when the two colors cannot be compared."""
    if not item_color or not (target_key or target_hex):
        return None
    if target_key and target_key == item_color:
        return 0.0
    # Pattern keys share one placeholder hex, so their distance to anything else is meaningless.
    if item_color in PATTERN_KEYS or target_key in PATTERN_KEYS:
        return None
    item_def = COLOR_BY_KEY.get(item_color)
    target_def = COLOR_BY_KEY.get(target_key) if target_key else None
    hex_color = target_def.hex if target_def else target_hex
    if not item_def or not hex_color:
        return None
    a, b = _lab(item_def.hex), _lab(hex_color)
    return round(sum((x - y) ** 2 for x, y in zip(a, b, strict=True)) ** 0.5, 1)


def match_level(
    target_category_id: int, item_category_id: int, distance: float | None
) -> MatchLevel | None:
    """Classify one wardrobe item against a garment the user is considering buying."""
    target = CATEGORY_BY_ID.get(target_category_id)
    item = CATEGORY_BY_ID.get(item_category_id)
    if not target or not item or item.id == PENDING_CATEGORY_ID or target.slot != item.slot:
        return None

    target_group, item_group = group_id(target.id), group_id(item.id)
    is_close = distance is not None and distance <= COLOR_CLOSE

    if target_group is None or item_group is None:
        # Without a subtype we cannot claim a duplicate; color is the only useful signal.
        if is_close:
            return "similar"
        return "related" if target_group is None else None
    if target_group != item_group:
        return None
    if is_close:
        return "duplicate" if target.level == 3 and target.id == item.id else "similar"
    if distance is not None and distance <= COLOR_SIMILAR:
        return "similar"
    return "related"
