from __future__ import annotations

import math
import re
from collections import Counter
from collections.abc import Iterable

from app.domain.colors import COOL_KEYS, NEUTRAL_KEYS, PATTERN_KEYS, WARM_KEYS
from app.domain.enums import (
    CANVAS_BACKGROUNDS,
    DEFAULT_CANVAS_BACKGROUND,
    Slot,
)

CANVAS_WIDTH = 1080
CANVAS_HEIGHT = 1440
MAX_LAYERS = 20
DEFAULT_OUTFIT_NAME_PREFIX = "灵感搭配"
_DEFAULT_OUTFIT_SEQ_RE = re.compile(r"^灵感搭配(\d+)\s+(\d{2}-\d{2})$")


def next_default_outfit_name(existing_names: Iterable[str], mm_dd: str) -> str:
    max_seq = 0
    for raw in existing_names:
        match = _DEFAULT_OUTFIT_SEQ_RE.match((raw or "").strip())
        if match and match.group(2) == mm_dd:
            max_seq = max(max_seq, int(match.group(1)))
    return f"{DEFAULT_OUTFIT_NAME_PREFIX}{max_seq + 1} {mm_dd}"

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

SLOT_Z_BASE: dict[str, int] = {
    Slot.BOTTOM: 10,
    Slot.ONEPIECE: 20,
    Slot.TOP: 30,
    Slot.OUTER: 40,
    Slot.SHOES: 50,
    Slot.BAG: 60,
    Slot.ACCESSORY: 70,
    Slot.INTIMATE: 25,
}

DEFAULT_ASPECT_BY_SLOT: dict[str, float] = {
    Slot.TOP: 0.84,
    Slot.OUTER: 0.78,
    Slot.BOTTOM: 0.64,
    Slot.ONEPIECE: 0.58,
    Slot.SHOES: 1.05,
    Slot.BAG: 0.82,
    Slot.ACCESSORY: 0.80,
    Slot.INTIMATE: 0.85,
}

SOFT_WARM_KEYS = {
    "pink",
    "light_pink",
    "rose",
    "coral",
    "wine",
    "burgundy",
    "beige",
    "camel",
    "cream",
    "ivory",
    "off_white",
    "khaki",
}
COOL_PEARL_KEYS = {
    "blue",
    "light_blue",
    "sky_blue",
    "mint",
    "cyan",
    "lavender",
    "light_purple",
    "purple",
    "silver",
    "white",
}


def slot_counts(slots: list[str]) -> Counter:
    return Counter(slots)


def is_complete_outfit(slots: list[str]) -> bool:
    counts = slot_counts(slots)
    has_onepiece = counts[Slot.ONEPIECE] >= 1
    has_top_bottom = counts[Slot.TOP] >= 1 and counts[Slot.BOTTOM] == 1
    return has_onepiece or has_top_bottom


def validate_slot_constraints(slots: list[str], *, partial: bool = False) -> list[str]:
    errors: list[str] = []
    counts = slot_counts(slots)
    if counts[Slot.ONEPIECE] and counts[Slot.BOTTOM]:
        errors.append("连体装不能与下装同时出现")
    if not partial and not is_complete_outfit(slots):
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


def fit_aspect_box(max_w: float, max_h: float, img_w: int | float | None, img_h: int | float | None, slot: str = "top") -> tuple[float, float]:
    """Fit a garment inside (max_w, max_h) while strictly preserving its natural aspect ratio."""
    if img_w and img_h and img_w > 0 and img_h > 0:
        aspect = float(img_w) / float(img_h)
    else:
        aspect = DEFAULT_ASPECT_BY_SLOT.get(slot, 0.8)
    aspect = max(0.32, min(2.4, aspect))
    if max_w / max_h > aspect:
        h = max_h
        w = h * aspect
    else:
        w = max_w
        h = w / aspect
    return round(w, 1), round(h, 1)


def select_backdrop_for_outfit(
    items_meta: list[dict],
    occasions: list[str] | None = None,
    seasons: list[str] | None = None,
    preferred_tone: str = "dark",
) -> str:
    """Choose the most fitting 3:4 studio backdrop (style family + theme-synced dark/light tone)."""
    group_scores: dict[str, float] = {
        "grid": 1.1,
        "blush": 0.9,
        "neon": 0.7,
        "pearl": 0.7,
        "matte": 0.5,
    }

    occ_set: set[str] = {str(o).lower() for o in (occasions or []) if o}
    season_set: set[str] = {str(s).lower() for s in (seasons or []) if s}
    materials: list[str] = []
    tags: set[str] = set()
    all_colors: list[str] = []

    for it in items_meta:
        for o in it.get("occasions") or []:
            occ_set.add(str(o).lower())
        for s in it.get("seasons") or []:
            season_set.add(str(s).lower())
        if it.get("material"):
            materials.append(str(it["material"]).lower())
        for t in it.get("tags") or []:
            name = t.get("name") if isinstance(t, dict) else str(t)
            if name:
                tags.add(name)
        pc = it.get("primary_color")
        if isinstance(pc, dict):
            pc = pc.get("key")
        if pc:
            all_colors.append(str(pc).lower())

    # 1. Style family affinity
    if "date" in occ_set:
        group_scores["blush"] += 2.0
        group_scores["matte"] += 0.4
    if "vacation" in occ_set:
        group_scores["blush"] += 1.2
        group_scores["grid"] += 0.6
        group_scores["neon"] += 0.5
    if "home" in occ_set:
        group_scores["blush"] += 0.8
        group_scores["matte"] += 0.9
    if "formal" in occ_set:
        group_scores["pearl"] += 1.8
        group_scores["matte"] += 0.7
    if "commute" in occ_set:
        group_scores["pearl"] += 1.4
        group_scores["matte"] += 0.8
    if "party" in occ_set:
        group_scores["neon"] += 2.0
        group_scores["pearl"] += 0.8
    if "sport" in occ_set:
        group_scores["grid"] += 1.8

    if tags & {"街头", "潮酷", "嘻哈"}:
        group_scores["neon"] += 2.2
        group_scores["grid"] += 0.6
    if tags & {"甜美", "温柔", "法式", "少女", "复古", "学院"}:
        group_scores["blush"] += 2.0
    if tags & {"优雅", "轻奢", "气质", "清冷", "通勤", "甜酷", "千禧", "Y2K"}:
        group_scores["pearl"] += 1.9
    if tags & {"运动", "户外", "机能", "工装", "中性"}:
        group_scores["grid"] += 1.6
    if "简约" in tags:
        group_scores["matte"] += 1.6
        group_scores["grid"] += 0.5

    mat_counts = Counter(materials)
    if (
        mat_counts["knit"]
        or mat_counts["cashmere"]
        or mat_counts["linen"]
        or mat_counts["suede"]
        or mat_counts["wool"]
    ):
        group_scores["blush"] += 1.2
        group_scores["matte"] += 0.4
    if mat_counts["silk"] or mat_counts["viscose"] or mat_counts["leather"]:
        group_scores["pearl"] += 1.3
    if mat_counts["denim"] or mat_counts["nylon"] or mat_counts["polyester"]:
        group_scores["grid"] += 1.1

    if "summer" in season_set and "winter" not in season_set:
        group_scores["pearl"] += 1.0
        group_scores["grid"] += 0.4
    if "spring" in season_set or "autumn" in season_set:
        group_scores["blush"] += 0.6

    soft_warm_hits = sum(1 for c in all_colors if c in SOFT_WARM_KEYS)
    if soft_warm_hits >= 1:
        group_scores["blush"] += 0.7 * min(soft_warm_hits, 2)
    cool_pearl_hits = sum(1 for c in all_colors if c in COOL_PEARL_KEYS)
    if cool_pearl_hits >= 2 and not soft_warm_hits:
        group_scores["pearl"] += 0.9

    # Busy prints or 3+ chromatic colors work best on distraction-free matte cyclorama
    pattern_hits = sum(1 for c in all_colors if c in PATTERN_KEYS or c == "floral")
    distinct_chromatic = len({c for c in all_colors if c not in NEUTRAL_KEYS})
    if pattern_hits >= 1 or distinct_chromatic >= 3:
        group_scores["matte"] += 2.8
        group_scores["neon"] -= 1.0
        group_scores["blush"] -= 0.4
        group_scores["pearl"] -= 0.4

    best_group = max(group_scores.items(), key=lambda kv: kv[1])[0]

    # 2. Follow theme tone (dark studio boards carry center lift + rim separation for dark garments)
    tone = "light" if preferred_tone == "light" else "dark"

    candidate = f"{best_group}_{tone}"
    return candidate if candidate in CANVAS_BACKGROUNDS else DEFAULT_CANVAS_BACKGROUND


def compose_outfit_layout(items_meta: list[dict]) -> list[dict]:
    """Compute a balanced, aspect-ratio-preserving editorial flat-lay composition on 1080x1440."""
    if not items_meta:
        return []

    buckets: dict[str, list[dict]] = {
        Slot.OUTER: [],
        Slot.TOP: [],
        Slot.ONEPIECE: [],
        Slot.BOTTOM: [],
        Slot.SHOES: [],
        Slot.BAG: [],
        Slot.ACCESSORY: [],
    }
    for it in items_meta:
        slot = str(it.get("slot") or Slot.TOP)
        if slot not in buckets:
            slot = Slot.TOP
        buckets[slot].append(it)

    outers = buckets[Slot.OUTER]
    tops = buckets[Slot.TOP]
    onepieces = buckets[Slot.ONEPIECE]
    bottoms = buckets[Slot.BOTTOM]
    shoes = buckets[Slot.SHOES]
    bags = buckets[Slot.BAG]
    accessories = buckets[Slot.ACCESSORY]

    has_outer = len(outers) > 0
    has_top = len(tops) > 0
    has_onepiece = len(onepieces) > 0
    has_bottom = len(bottoms) > 0
    has_shoes = len(shoes) > 0
    has_bag = len(bags) > 0
    has_acc = len(accessories) > 0

    has_rail = has_bag or has_acc
    main_x = 420.0 if has_rail else 540.0
    rail_x = 825.0

    placed: list[dict] = []

    def add_piece(
        item: dict,
        cx: float,
        cy: float,
        max_w: float,
        max_h: float,
        rotation: float,
        z_order: int,
    ) -> None:
        slot = str(item.get("slot") or Slot.TOP)
        w, h = fit_aspect_box(max_w, max_h, item.get("width"), item.get("height"), slot)
        placed.append(
            {
                "item_id": str(item["item_id"]),
                "pos_x": cx,
                "pos_y": cy,
                "width": w,
                "height": h,
                "rotation": float(rotation),
                "flip_h": False,
                "z_index": z_order,
            }
        )

    # Vertical anchors adjust cleanly based on whether shoes are present
    upper_y = 355.0 if has_shoes else 420.0
    lower_y = 825.0 if has_shoes else 950.0
    shoes_y = 1215.0

    if has_onepiece:
        op_y = 570.0 if has_shoes else 690.0
        op_h = 840.0 if has_shoes else 980.0
        op_w = 460.0 if has_rail else 540.0
        add_piece(onepieces[0], main_x + (35.0 if has_outer else 0.0), op_y, op_w, op_h, 0.0, SLOT_Z_BASE[Slot.ONEPIECE])
        if has_outer:
            add_piece(outers[0], main_x - 165.0, op_y - 160.0, 380.0, 490.0, -3.0, SLOT_Z_BASE[Slot.OUTER])
        for idx, t in enumerate(tops):
            add_piece(t, main_x + 155.0, op_y - 170.0 + idx * 40.0, 320.0, 370.0, 2.0, SLOT_Z_BASE[Slot.TOP] + idx)
    else:
        # Upper body: outer + top(s)
        if has_outer and has_top:
            # Editorial offset layering: outer slightly left (-2°), inner top slightly right (+1.5°)
            outer_x = main_x - (145.0 if has_rail else 155.0)
            top_x = main_x + (115.0 if has_rail else 130.0)
            outer_w, outer_h = (390.0, 480.0) if has_rail else (440.0, 540.0)
            top_w, top_h = (365.0, 445.0) if has_rail else (415.0, 500.0)
            add_piece(outers[0], outer_x, upper_y + 10.0, outer_w, outer_h, -2.0, SLOT_Z_BASE[Slot.OUTER])
            add_piece(tops[0], top_x, upper_y + 5.0, top_w, top_h, 1.5, SLOT_Z_BASE[Slot.TOP])
            for idx, extra_top in enumerate(tops[1:], start=1):
                add_piece(
                    extra_top,
                    top_x + 45.0 * idx,
                    upper_y + 55.0 * idx,
                    top_w * 0.86,
                    top_h * 0.86,
                    3.0,
                    SLOT_Z_BASE[Slot.TOP] + idx,
                )
        elif has_outer:
            add_piece(outers[0], main_x, upper_y, 450.0 if has_rail else 510.0, 520.0, -1.0, SLOT_Z_BASE[Slot.OUTER])
        elif has_top:
            t_w = 435.0 if has_rail else 500.0
            t_h = 485.0 if has_shoes else 540.0
            add_piece(tops[0], main_x - (55.0 if len(tops) > 1 else 0.0), upper_y, t_w, t_h, 0.0, SLOT_Z_BASE[Slot.TOP])
            for idx, extra_top in enumerate(tops[1:], start=1):
                add_piece(
                    extra_top,
                    main_x + 115.0,
                    upper_y + 25.0 * idx,
                    t_w * 0.88,
                    t_h * 0.88,
                    2.5,
                    SLOT_Z_BASE[Slot.TOP] + idx,
                )

        # Lower body
        if has_bottom:
            b_w = 420.0 if has_rail else 480.0
            b_h = 560.0 if has_shoes else 640.0
            add_piece(bottoms[0], main_x - (10.0 if has_outer and has_top else 0.0), lower_y, b_w, b_h, 0.0, SLOT_Z_BASE[Slot.BOTTOM])

    # Footwear anchored below bottoms
    if has_shoes:
        s_x = main_x + 15.0
        add_piece(shoes[0], s_x, shoes_y, 330.0, 240.0, -2.5, SLOT_Z_BASE[Slot.SHOES])

    # Right editorial rail: bags + accessories neatly counterbalanced
    if has_bag and has_acc:
        # Accessories upper-right, bag mid-lower-right
        acc_count = len(accessories)
        acc_max_h = 310.0 if acc_count == 1 else max(165.0, 420.0 / acc_count)
        acc_start_y = 390.0 if acc_count == 1 else 280.0
        acc_step = 0.0 if acc_count == 1 else min(210.0, 410.0 / max(1, acc_count - 1))
        for idx, acc in enumerate(accessories):
            rot = 4.0 if idx % 2 == 0 else -3.5
            add_piece(acc, rail_x, acc_start_y + idx * acc_step, 245.0, acc_max_h, rot, SLOT_Z_BASE[Slot.ACCESSORY] + idx)
        bag_y = 875.0 if has_shoes else 850.0
        add_piece(bags[0], rail_x, bag_y, 285.0, 360.0, 2.5, SLOT_Z_BASE[Slot.BAG])
    elif has_bag:
        bag_y = 700.0 if has_shoes else 680.0
        add_piece(bags[0], rail_x, bag_y, 300.0, 390.0, 2.5, SLOT_Z_BASE[Slot.BAG])
    elif has_acc:
        acc_count = len(accessories)
        if acc_count == 1:
            # Place single scarf/accessory harmoniously beside upper-mid silhouette (not stranded in far corner)
            acc_y = 600.0 if has_shoes else 620.0
            add_piece(accessories[0], rail_x - 10.0, acc_y, 265.0, 360.0, 3.5, SLOT_Z_BASE[Slot.ACCESSORY])
        else:
            start_y = 360.0
            step = min(230.0, 620.0 / max(1, acc_count - 1))
            for idx, acc in enumerate(accessories):
                rot = 3.5 if idx % 2 == 0 else -3.5
                add_piece(acc, rail_x, start_y + idx * step, 245.0, 240.0, rot, SLOT_Z_BASE[Slot.ACCESSORY] + idx)

    normalized = _normalize_layout_bounds(placed)
    # Assign clean sequential z_index preserving relative slot z-order
    normalized.sort(key=lambda l: l["z_index"])
    for idx, layer in enumerate(normalized, start=1):
        layer["z_index"] = idx
    return normalized


def _rotated_half_extents(w: float, h: float, rot_deg: float) -> tuple[float, float]:
    rad = math.radians(abs(rot_deg))
    cos_a = math.cos(rad)
    sin_a = math.sin(rad)
    return (w * cos_a + h * sin_a) / 2.0, (w * sin_a + h * cos_a) / 2.0


def _normalize_layout_bounds(layers: list[dict]) -> list[dict]:
    """Scale and optically center the whole composition inside safe canvas margins so zero clipping occurs."""
    if not layers:
        return []

    min_x = float("inf")
    max_x = float("-inf")
    min_y = float("inf")
    max_y = float("-inf")
    for l in layers:
        hw, hh = _rotated_half_extents(l["width"], l["height"], l["rotation"])
        min_x = min(min_x, l["pos_x"] - hw)
        max_x = max(max_x, l["pos_x"] + hw)
        min_y = min(min_y, l["pos_y"] - hh)
        max_y = max(max_y, l["pos_y"] + hh)

    span_w = max(1.0, max_x - min_x)
    span_h = max(1.0, max_y - min_y)
    center_x = (min_x + max_x) / 2.0
    center_y = (min_y + max_y) / 2.0

    pad_x = 84.0
    pad_top = 86.0
    pad_bottom = 94.0
    avail_w = CANVAS_WIDTH - pad_x * 2
    avail_h = CANVAS_HEIGHT - pad_top - pad_bottom

    scale = min(avail_w / span_w, avail_h / span_h)
    if scale > 1.0:
        # Gently lift compact outfits without blowing up single small accessories
        scale = min(scale, 1.18)

    target_cx = CANVAS_WIDTH / 2.0
    target_cy = pad_top + avail_h / 2.0 - 8.0  # slight upward optical balance

    out: list[dict] = []
    for l in layers:
        nx = target_cx + (l["pos_x"] - center_x) * scale
        ny = target_cy + (l["pos_y"] - center_y) * scale
        nw = max(60.0, l["width"] * scale)
        nh = max(60.0, l["height"] * scale)
        out.append(
            {
                **l,
                "pos_x": round(max(1.0, min(CANVAS_WIDTH - 1.0, nx)), 1),
                "pos_y": round(max(1.0, min(CANVAS_HEIGHT - 1.0, ny)), 1),
                "width": round(nw, 1),
                "height": round(nh, 1),
            }
        )
    return out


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
