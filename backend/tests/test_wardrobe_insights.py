from __future__ import annotations

import pytest

from app.domain.similarity import color_distance, is_hex_color, match_level
from app.domain.temperature import percentile, temperature_insight


def _snapshot(low: float | None, high: float | None) -> dict:
    return {"apparent_temp_min": low, "apparent_temp_max": high}


def test_percentile_matches_postgres_percentile_cont():
    values = [float(v) for v in range(1, 11)]
    assert percentile(values, 0.10) == pytest.approx(1.9)
    assert percentile(values, 0.90) == pytest.approx(9.1)
    assert percentile([7.0], 0.90) == 7.0


def test_temperature_insight_needs_enough_usable_samples():
    logs = [_snapshot(10, 18)] * 9
    # Missing snapshots and missing readings are not samples.
    assert temperature_insight([*logs, None, _snapshot(None, 20)], 10) is None
    assert temperature_insight([], 0) is None

    insight = temperature_insight([*logs, _snapshot(-15, 40)], 10)
    assert insight["sample_size"] == 10
    # One extreme day must not stretch the range to -15..40.
    assert insight["comfortable_range"] == {"min": 7.5, "max": 20.2}
    assert sum(d["count"] for d in insight["distribution"]) == 10


def test_temperature_insight_keeps_zero_degree_readings():
    insight = temperature_insight([_snapshot(0, 0)] * 10, 10)
    assert insight["comfortable_range"] == {"min": 0.0, "max": 0.0}


def test_color_distance_handles_keys_hex_and_patterns():
    assert color_distance("black", target_key="black") == 0.0
    assert color_distance("black", target_hex="#1A1A1A") == 0.0
    assert color_distance("black", target_key="white") > 60
    assert color_distance("stripe", target_key="stripe") == 0.0
    # Patterns share a placeholder gray and must not look identical to each other or to gray.
    assert color_distance("stripe", target_key="plaid") is None
    assert color_distance("stripe", target_hex="#888888") is None
    assert color_distance(None, target_key="black") is None
    assert color_distance("black") is None
    assert is_hex_color("#a0B1c2") and not is_hex_color("#abc") and not is_hex_color("nope")


@pytest.mark.parametrize(
    "target,item,distance,expected",
    [
        (112, 112, 3.0, "duplicate"),  # same type, same color
        (112, 111, 3.0, "similar"),  # sibling type in the same group
        (112, 112, 22.0, "similar"),
        (112, 112, 80.0, "related"),
        (112, 112, None, "related"),
        (112, 121, 3.0, None),  # a shirt is not a T-shirt
        (112, 100, 3.0, "similar"),  # item only has a body part
        (112, 100, 80.0, None),
        (100, 121, 3.0, "similar"),  # user only picked a body part
        (100, 121, None, "related"),
        (112, 211, 0.0, None),  # different body part
        (112, 997, 0.0, None),  # still uncategorised
    ],
)
def test_match_level(target, item, distance, expected):
    assert match_level(target, item, distance) == expected
