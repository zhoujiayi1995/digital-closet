from random import Random
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import pytest

from app.core.errors import ValidationFailed
from app.domain.styling import styling_band
from app.domain.temperature import BAND_BY_KEY, band_for_temperature
from app.providers.styling.base import StylingRequest
from app.providers.styling.openai_compatible import OpenAICompatibleProvider
from app.services.styling_service import StylingService
from tests.test_styling_service import _item, _make_settings, _svc
from tests.test_styling_today import TODAY, _service, _weather


def wardrobe(*codes):
    # Use real category defaults, not the generic test fixture's warmth=2.
    return [_item(code, code, warmth=None) for code in codes]


def recall(items, band="cold", *, weather=None, must=None, exclude=None, signals=None):
    scores = {}
    picked, warnings = _svc()._recall(
        items,
        BAND_BY_KEY[band],
        weather or {},
        "commute",
        exclude or set(),
        [],
        must=must,
        signals=signals,
        scores=scores,
        rng=Random(7),
    )
    return picked, warnings, scores


@pytest.mark.parametrize("temp", [-5, 5, 16, 16.1, 25, 35])
def test_default_accessories_survive_while_thermal_items_follow_the_band(temp):
    band = band_for_temperature(temp)
    top, bottom = wardrobe("shirt_casual", "trousers_casual")
    top.warmth_level = bottom.warmth_level = band.core_warmth
    accessories = wardrobe("tote", "necklace", "belt_leather", "watch", "scarf_wool", "gloves")
    picked, warnings, _ = recall([top, bottom, *accessories], band.key)
    assert "relaxed_filters" not in warnings
    assert all(i in picked for i in accessories[:4])
    for item, warmth in zip(accessories[4:], (4, 5), strict=True):
        assert (item in picked) == (band.warmth_min <= warmth <= band.warmth_max)


def test_bag_ignores_warmth_and_temperature_feedback_but_respects_rain_and_exclusion():
    items = wardrobe("sweater_thick", "jeans_straight", "tote", "sunglasses")
    top, _, bag, glasses = items
    _, _, baseline = recall(items)
    bag.warmth_level = 5
    penalties = {(i.id, "cold"): 0.3 for i in items}
    _, _, scores = recall(items, signals={"temp_penalty": penalties}, weather={"uv_index_max": 8})
    assert scores[bag.id] == baseline[bag.id]
    assert scores[top.id] < baseline[top.id]
    assert scores[glasses.id] > baseline[glasses.id]
    assert bag not in recall(items, exclude={bag.id})[0]
    bag.material = "suede"
    assert bag not in recall(items, weather={"precipitation_probability_max": 60})[0]
    with pytest.raises(ValidationFailed, match="天气"):
        recall(items, weather={"severity": 3}, must=[bag.id])


def test_rule_sampling_uses_scores_and_can_add_both_bag_and_accessory():
    svc = _svc()
    items = wardrobe("hoodie_fleece", "sweater_thick", "trousers_fleece", "tote", "necklace")
    first, second, _, bag, necklace = items
    scores = {first.id: 0.9, second.id: 0.3}
    rng = Random(31)
    outfits = [
        svc._rule_outfits(
            items, BAND_BY_KEY["cold"], {}, "commute", [], 1, set(), scores=scores, rng=rng
        )[0]["items"]
        for _ in range(200)
    ]
    assert 150 < sum(first in o for o in outfits) < 200
    assert any(bag in o and necklace in o for o in outfits)
    assert any(bag not in o and necklace not in o for o in outfits)


def test_optional_items_respect_color_feedback_and_must_items_are_not_duplicated():
    items = wardrobe("sweater_thick", "jeans_straight", "tote", "ring", "necklace")
    items[2].primary_color = "white"
    outfits = _svc()._rule_outfits(
        items,
        BAND_BY_KEY["cold"],
        {},
        "commute",
        [items[3].id],
        4,
        {("black", "white")},
        rng=Random(2),
    )
    assert outfits
    for outfit in outfits:
        assert items[2] not in outfit["items"]
        assert items[3] in outfit["items"] and items[4] not in outfit["items"]


async def test_today_keeps_bag_and_accessory_but_never_sandals_in_freezing_weather():
    items = wardrobe(
        "hoodie_fleece", "trousers_fleece", "down_short", "tote", "earrings", "sandal_flat"
    )
    for i, item in enumerate(items, 1):
        item.id = UUID(int=i)
    svc = _service(items, weather=_weather("frigid", -8, -3))
    result = await svc.today(TODAY)
    assert result["status"] == "ok"
    names = {i["name"] for o in result["outfits"] for i in o["items"]}
    assert {"tote", "earrings"} <= names
    assert "sandal_flat" not in names
    assert all(not o["notes"] for o in result["outfits"])


@pytest.mark.parametrize(
    ("weather", "codes", "expected"),
    [
        # A jacket covers a thin shirt. A slight gap on the trousers alone is fine.
        (_weather("cold", 2, 8), ("shirt_casual", "trousers_cargo", "jacket_cargo", "boot_chelsea"), []),
        (_weather("cold", 2, 8), ("shirt_casual", "trousers_cargo"), ["missing_outer"]),
        (
            _weather("cold", 2, 8),
            ("shirt_casual", "jeans_straight", "light_cardigan_outer"),
            ["warmer_outer"],
        ),
        (_weather("frigid", -8, -2), ("sweater_thick", "trousers_fleece", "down_long"), []),
        (_weather("frigid", -8, -2), ("sweater_thick", "jeans_straight", "down_long"), ["warmer_bottom"]),
        (_weather("frigid", -8, -2), ("dress_knit", "jacket_cargo"), ["warmer_outer"]),
        (_weather("warm", 22, 26), ("tshirt_short", "jeans_straight"), []),
        (_weather("hot", 28, 32), ("sweater_thick", "jeans_straight"), ["lighter_outfit"]),
        (_weather("hot", 28, 32), ("dress_knit",), ["lighter_onepiece"]),
        (_weather("sweltering", 33, 37), ("shirt_casual", "shorts_casual"), ["lighter_top"]),
        (_weather("sweltering", 33, 37), ("tshirt_short", "trousers_cargo"), ["lighter_bottom"]),
        (
            _weather("warm", 16, 27, needs_outer=True),
            ("sweater_thick", "trousers_cargo", "jacket_cargo"),
            ["lighter_outer"],
        ),
    ],
)
async def test_today_gives_one_tip_only_when_the_outfit_needs_it(weather, codes, expected):
    result = await _service(wardrobe(*codes), weather=weather).today(TODAY)
    assert result["status"] == "ok"
    assert [outfit["notes"] for outfit in result["outfits"]] == [expected]


def test_one_level_fallback_does_not_broaden_other_slots():
    items = wardrobe(
        "sweater_thick", "trousers_fleece", "sandal_flat", "tshirt_short", "shorts_casual"
    )
    picked, warnings, _ = recall(items, "frigid")
    assert "relaxed_filters" in warnings
    assert picked == items[:2]
    with pytest.raises(ValidationFailed) as exc:
        recall(items[2:], "frigid")
    assert exc.value.details["missing_slots"] == ["top", "bottom"]
    with pytest.raises(ValidationFailed, match="天气"):
        recall(items, "frigid", must=[items[3].id])


@pytest.mark.parametrize(
    "codes",
    [
        ("tote", "shoulder"),
        ("trousers_suit", "jeans_straight"),
        ("bra",),
        ("pending",),
        ("dress_knit", "trousers_fleece"),
    ],
)
def test_invalid_required_items_rejected_by_recall_model_and_rules(codes):
    svc = _svc()
    items = wardrobe("sweater_thick", "jeans_straight", *codes)
    must = [i.id for i in items[2:]]
    with pytest.raises(ValidationFailed):
        recall(items, must=must)
    assert not svc._rule_outfits(items, BAND_BY_KEY["cold"], {}, "commute", must, 3, set())
    aliases, _ = svc._alias(items)
    valid, errors = svc._validate_model([{"item_ids": list(aliases)}], aliases, items, must)
    assert not valid and errors


def test_bottom_requires_top_even_with_valid_dress_and_only_dress_is_reliable():
    items = wardrobe("dress_knit", "jeans_straight")
    with pytest.raises(ValidationFailed, match="上装"):
        recall(items, must=[items[1].id])
    result = _svc()._rule_outfits(
        items,
        BAND_BY_KEY["cold"],
        {},
        "commute",
        [],
        1,
        set(),
        rng=Random(4),
    )
    assert result[0]["items"] == items[:1]


async def test_queued_item_removed_does_not_reopen_the_wardrobe():
    svc = _svc()
    missing = uuid4()
    suggestion = SimpleNamespace(
        user_id=svc.user_id,
        target_date=TODAY,
        candidate_item_ids=[missing],
        request_context={"must": [str(missing)]},
    )
    svc.session = SimpleNamespace(get=AsyncMock(return_value=suggestion))
    svc._active_items = AsyncMock()
    svc._load_candidates_by_ids = AsyncMock(return_value=[])
    svc._load_feedback_signals = AsyncMock(return_value={})
    with pytest.raises(ValidationFailed, match="必穿"):
        await svc.execute_suggestion(uuid4())
    svc._active_items.assert_not_awaited()


async def test_wind_correction_reaches_today_recall_and_prompt_without_mutating_band():
    class Forecast:
        async def forecast(self, *_args):
            return {"daily": [_weather("cool", 14, 16, weather_code=0, wind_speed_max=30)]}

    items = wardrobe("sweater_thick", "jeans_straight", "down_short", "tote")
    svc = _service(items)
    svc.weather = Forecast()
    svc._weather_context = StylingService._weather_context.__get__(svc)
    weather, _ = await svc._weather_context(TODAY, await svc.session.get(None, None))
    band = styling_band(weather)
    assert (band.warmth_max, band.core_warmth) == (5, 4)
    assert BAND_BY_KEY["cool"].warmth_max == 4
    picked, warnings = svc._recall(items, band, weather, "commute", set(), [])
    assert items[2] in picked and "relaxed_filters" not in warnings
    result = await svc.today(TODAY)
    assert all(not o["notes"] for o in result["outfits"])
    _, payload = svc._alias(picked)
    prompt = OpenAICompatibleProvider(_make_settings())._build_user_prompt(
        StylingRequest(payload, weather, "通勤", [], [], 1)
    )
    assert "2～5，优先 4 级" in prompt
    assert "保暖:不适用" in prompt


def test_model_prefers_new_core_over_accessory_variants():
    svc = _svc()
    items = wardrobe("sweater_thick", "jeans_straight", "tote", "hoodie_fleece")
    aliases, _ = svc._alias(items)
    outfits, errors = svc._validate_model(
        [
            {"item_ids": ids}
            for ids in (
                ["i01", "i02"],
                ["i01", "i02", "i03"],
                ["i04", "i02"],
                ["i02", "i01"],
            )
        ],
        aliases,
        items,
        [],
        BAND_BY_KEY["cold"],
    )
    assert not errors and len(outfits) == 3
    assert items[3] in outfits[1]["items"]


async def test_snow_increases_core_warmth_and_changes_ranking():
    forecast = AsyncMock()
    forecast.forecast.return_value = {"daily": [_weather("cold", 1, 6, weather_code=71)]}
    svc = _svc()
    svc.weather = forecast
    profile = SimpleNamespace(latitude=1, longitude=1, city_name="x")
    weather, _ = await svc._weather_context(TODAY, profile)
    band = styling_band(weather)
    assert band.core_warmth == 5
    items = wardrobe("hoodie_fleece", "trousers_fleece", "coat_wool", "down_short")
    scores = {}
    svc._recall(items, band, weather, "commute", set(), [], scores=scores, rng=Random(5))
    assert scores[items[3].id] > scores[items[2].id]


async def test_empty_rule_result_cannot_be_persisted_as_success():
    svc = _svc()
    svc.settings.STYLING_ENABLED = False
    svc._load_few_shot_examples = AsyncMock(return_value=[])
    suggestion = SimpleNamespace(status="processing")
    with pytest.raises(ValidationFailed, match="无法组成完整搭配"):
        await svc._run_and_persist_suggestion(
            suggestion=suggestion,
            candidates=wardrobe("sweater_thick"),
            weather={},
            city_name="",
            target_date=TODAY.isoformat(),
            occasion="commute",
            must=[],
            hints=[],
            user_note=None,
            band=BAND_BY_KEY["cold"],
            count=2,
            cache_key=None,
            signals={},
            scores={},
        )
    assert suggestion.status != "succeeded"
