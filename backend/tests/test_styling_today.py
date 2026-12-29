from __future__ import annotations

from datetime import date, timedelta
from types import SimpleNamespace
from uuid import UUID

import pytest

from app.core.errors import AppError
from app.domain.categories import PENDING_CATEGORY_ID
from app.domain.temperature import BAND_BY_KEY
from tests.test_styling_service import _item, _make_settings

from app.services.styling_service import StylingService

TODAY = date(2026, 12, 24)
USER_ID = UUID("00000000-0000-0000-0000-000000000001")


def _display_ready(item):
    item.cutout_image = item.original_image = None
    item.brand = item.purchase_price = item.purchase_date = None
    item.purchase_currency = "CNY"
    item.segmentation_status = "skipped"
    item.created_at = None
    item.tags = []
    return item


def _service(items, *, city=True, weather=None) -> StylingService:
    profile = SimpleNamespace(latitude=31.2 if city else None, longitude=121.5, city_name="上海", style_tags=[])

    class _Session:
        async def get(self, _model, _pk):
            return profile

    svc = StylingService(_Session(), _make_settings(), None, None, None, USER_ID)

    async def active_items():
        return list(items)

    async def signals():
        return {"item_mult": {}, "occ_penalty": {}, "temp_penalty": {}, "clashed_color_pairs": set()}

    async def weather_context(_target, _profile):
        return (weather if weather is not None else _weather("mild", 17, 21)), "上海"

    async def display(ids):
        by_id = {i.id: _display_ready(i) for i in items}
        return {i: by_id[i] for i in ids}

    svc._active_items = active_items
    svc._load_feedback_signals = signals
    svc._weather_context = weather_context
    svc._load_display_items = display
    return svc


def _weather(band: str, low: float, high: float, **extra) -> dict:
    return {
        "date": TODAY.isoformat(),
        "temperature_band": band,
        "apparent_temp_min": low,
        "apparent_temp_max": high,
        "needs_outer": BAND_BY_KEY[band].needs_outer,
        **extra,
    }


def _worn(name, code, days, **kwargs):
    return _item(name, code, wear_count=5, last_worn_at=TODAY - timedelta(days=days), **kwargs)


def _wardrobe():
    return [
        _worn("常穿衬衫", "shirt_casual", 1, color="white"),
        _worn("沉睡针织", "knit_thin", 120, color="beige"),
        _worn("常穿长裤", "trousers_casual", 2, color="black"),
        _worn("近期长裤", "trousers_suit", 5, color="gray"),
        _worn("白鞋", "skate", 1, color="white"),
    ]


@pytest.mark.asyncio
async def test_longest_unworn_item_leads_and_result_is_stable_for_the_day():
    items = _wardrobe()
    first = await _service(items).today(TODAY)
    # Row order from the database is unspecified and must not matter.
    second = await _service(list(reversed(items))).today(TODAY)

    assert first["status"] == "ok"
    assert first["outfits"][0]["anchor"]["name"] == "沉睡针织"
    assert "120 天没穿" in first["outfits"][0]["reason"]
    for outfit in first["outfits"]:
        assert "体感" not in outfit["reason"]
        assert "°C" not in outfit["reason"]
        assert "温度" not in outfit["reason"]
    assert [o["key"] for o in first["outfits"]] == [o["key"] for o in second["outfits"]]
    keys = [o["key"] for o in first["outfits"]]
    assert len(keys) == len(set(keys)) > 1


@pytest.mark.asyncio
async def test_today_reason_omits_weather_for_never_worn_and_recent_anchors():
    never_worn_items = [
        _item("新品卫衣", "hoodie", wear_count=0, color="white"),
        _worn("常穿长裤", "trousers_casual", 1, color="black"),
    ]
    res_new = await _service(never_worn_items).today(TODAY)
    assert res_new["outfits"][0]["reason"] == "「新品卫衣」还没穿过，可以试试这套。"

    recent_only = [
        _worn("白衬衫", "shirt_casual", 1, color="white"),
        _worn("黑长裤", "trousers_casual", 2, color="black"),
    ]
    res_recent = await _service(recent_only).today(TODAY)
    assert "体感" not in res_recent["outfits"][0]["reason"]
    assert "温度" not in res_recent["outfits"][0]["reason"]
    assert "「" in res_recent["outfits"][0]["reason"]


@pytest.mark.asyncio
async def test_default_occasion_follows_the_weekday():
    svc = _service(_wardrobe())
    assert (await svc.today(TODAY))["occasion"] == "commute"  # Thursday
    saturday = await svc.today(TODAY + timedelta(days=2))
    assert saturday["occasion"] == "casual"
    with pytest.raises(AppError):
        await svc.today(TODAY, "moon")


@pytest.mark.asyncio
async def test_missing_setup_is_reported_instead_of_guessing_mild_weather():
    assert (await _service(_wardrobe(), city=False).today(TODAY))["status"] == "no_city"
    assert (await _service(_wardrobe(), weather={}).today(TODAY))["status"] == "weather_unavailable"
    other_day = {**_weather("mild", 17, 21), "date": "2026-12-23"}
    assert (await _service(_wardrobe(), weather=other_day).today(TODAY))["status"] == "weather_unavailable"


@pytest.mark.asyncio
async def test_uncategorised_items_never_complete_an_outfit():
    pending = _item("处理中", "tshirt_long")
    pending.category_id = PENDING_CATEGORY_ID
    res = await _service([pending, _item("长裤", "trousers_casual")]).today(TODAY)
    assert (res["status"], res["missing_slots"]) == ("not_enough_items", ["top"])


@pytest.mark.asyncio
async def test_summer_clothes_are_not_recommended_in_freezing_weather():
    items = [_item("吊带", "camisole", warmth=1), _item("加绒裤", "trousers_fleece", warmth=4)]
    res = await _service(items, weather=_weather("frigid", -8, -2)).today(TODAY)
    assert (res["status"], res["missing_slots"], res["outfits"]) == ("no_match", ["top"], [])


@pytest.mark.asyncio
async def test_cold_day_keeps_sneakers_and_flags_missing_outerwear():
    items = [
        _item("厚毛衣", "sweater_thick", warmth=3),
        _item("加绒裤", "trousers_fleece", warmth=4),
        _item("跑鞋", "running", warmth=2),
    ]
    res = await _service(items, weather=_weather("cold", 2, 8)).today(TODAY)
    outfit = res["outfits"][0]
    assert {i["slot"] for i in outfit["items"]} == {"top", "bottom", "shoes"}
    assert outfit["notes"] == ["missing_outer"]


@pytest.mark.asyncio
async def test_top_is_never_layered_over_a_dress():
    items = [
        _item("衬衫", "shirt_casual"),
        _item("长裤", "trousers_casual"),
        _item("连衣裙", "dress_midi"),
    ]
    for offset in range(20):
        day = TODAY + timedelta(days=offset)
        res = await _service(items, weather={**_weather("mild", 17, 21), "date": day.isoformat()}).today(day)
        for outfit in res["outfits"]:
            assert not {"top", "onepiece"} <= {i["slot"] for i in outfit["items"]}


@pytest.mark.asyncio
async def test_zero_degree_forecast_still_asks_for_outerwear():
    class _Forecast:
        async def forecast(self, *_args):
            return {
                "daily": [
                    {
                        "date": TODAY.isoformat(),
                        "apparent_temp_max": 0.0,
                        "apparent_temp_min": 0.0,
                        "weather_code": 0,
                        "temperature_band": "cold",
                    }
                ]
            }

    svc = StylingService(None, _make_settings(), None, _Forecast(), None, USER_ID)
    profile = SimpleNamespace(latitude=1, longitude=1, city_name="x")
    weather, _ = await svc._weather_context(TODAY, profile)
    assert weather["needs_outer"] is True
