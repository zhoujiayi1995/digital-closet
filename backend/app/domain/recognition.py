"""Vocabulary sent to the vision model, and mapping of its answers back to our keys."""

from __future__ import annotations

from app.domain.categories import (
    CATEGORY_BY_CODE,
    L3_CATEGORIES,
    PENDING_CATEGORY_ID,
    CategorySeed,
)
from app.domain.colors import COLOR_BY_KEY, COLORS
from app.domain.enums import MATERIAL_LABELS, OCCASION_LABELS, SEASON_LABELS, STYLE_LABELS


def recognition_dictionaries() -> dict[str, dict[str, str]]:
    return {
        "materials": MATERIAL_LABELS,
        "seasons": SEASON_LABELS,
        "occasions": OCCASION_LABELS,
        "styles": STYLE_LABELS,
        "colors": {c.key: c.name_zh for c in COLORS},
    }


def categories_hint_for_gender(gender: str) -> list[dict]:
    female_only_parents = {240, 410, 550}  # 半身裙、连衣裙、高跟鞋
    female_only_ids = {811, 831, 832}  # 文胸、连体泳衣、分体泳衣
    hints = []
    for c in L3_CATEGORIES:
        if c.id == PENDING_CATEGORY_ID:
            continue
        if gender == "male" and (c.parent_id in female_only_parents or c.id in female_only_ids):
            continue
        hints.append({"code": c.code, "name_zh": c.name_zh, "slot": c.slot})
    return hints


def normalize_enum_key(val) -> str:
    if not isinstance(val, str):
        return ""
    text = val.strip()
    if ":" in text:
        text = text.split(":", 1)[0].strip()
    return text


def resolve_category(val) -> CategorySeed | None:
    code = normalize_enum_key(val)
    if not code:
        return None
    return CATEGORY_BY_CODE.get(code) or next(
        (c for c in L3_CATEGORIES if c.name_zh == code and c.id != PENDING_CATEGORY_ID), None
    )


def resolve_color_key(val) -> str | None:
    key = normalize_enum_key(val)
    if not key:
        return None
    if key in COLOR_BY_KEY:
        return key
    stripped = key.rstrip("色")
    for c in COLORS:
        if c.name_zh == key or c.name_zh.rstrip("色") == stripped:
            return c.key
    return None
