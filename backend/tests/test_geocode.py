from __future__ import annotations

import pytest

from app.config import Settings
from app.domain.cities import KNOWN_CITIES, search_known_cities, strip_cjk_admin_suffix
from app.providers.weather.open_meteo import OpenMeteoProvider


def _settings() -> Settings:
    return Settings(
        APP_SECRET_KEY="test-secret",
        DATABASE_URL="postgresql+asyncpg://test:test@localhost/test",
    )


def test_strip_cjk_admin_suffix_preserves_two_char_city_names():
    assert strip_cjk_admin_suffix("北京市") == "北京"
    assert strip_cjk_admin_suffix("东京都") == "东京"
    assert strip_cjk_admin_suffix("大阪府") == "大阪"
    assert strip_cjk_admin_suffix("首尔特别市") == "首尔"
    assert strip_cjk_admin_suffix("成都") == "成都"
    assert strip_cjk_admin_suffix("京都") == "京都"


@pytest.mark.parametrize(
    ("query", "expected_name", "expected_country", "expected_tz"),
    [
        ("东京", "东京", "日本", "Asia/Tokyo"),
        ("東京", "东京", "日本", "Asia/Tokyo"),
        ("Tokyo", "东京", "日本", "Asia/Tokyo"),
        ("东京都", "东京", "日本", "Asia/Tokyo"),
        ("大阪", "大阪", "日本", "Asia/Tokyo"),
        ("首尔", "首尔", "韩国", "Asia/Seoul"),
        ("纽约", "纽约", "美国", "America/New_York"),
        ("伦敦", "伦敦", "英国", "Europe/London"),
        ("厦门", "厦门", "中国", "Asia/Shanghai"),
        ("大连", "大连", "中国", "Asia/Shanghai"),
        ("青岛", "青岛", "中国", "Asia/Shanghai"),
        ("台北", "台北", "中国", "Asia/Taipei"),
        ("新加坡", "新加坡", "新加坡", "Asia/Singapore"),
        ("北京市", "北京", "中国", "Asia/Shanghai"),
    ],
)
async def test_geocode_resolves_major_cities_without_village_noise(
    query: str,
    expected_name: str,
    expected_country: str,
    expected_tz: str,
):
    provider = OpenMeteoProvider(_settings())
    results = await provider.geocode(query, limit=5)
    assert results
    top = results[0]
    assert top.name == expected_name
    assert top.country == expected_country
    assert top.timezone == expected_tz


async def test_geocode_expands_city_suffix_and_drops_unpopulated_villages(monkeypatch):
    provider = OpenMeteoProvider(_settings())

    async def fake_fetch(self, client, name: str, count: int):
        if name == "绵阳":
            return [
                {
                    "name": "绵阳",
                    "admin1": "贵州",
                    "country": "中国",
                    "latitude": 27.1,
                    "longitude": 107.2,
                    "timezone": "Asia/Shanghai",
                    "feature_code": "PPL",
                }
            ]
        if name == "绵阳市":
            return [
                {
                    "name": "绵阳市",
                    "admin1": "四川",
                    "country": "中国",
                    "latitude": 31.4675,
                    "longitude": 104.6796,
                    "timezone": "Asia/Shanghai",
                    "feature_code": "PPLA2",
                    "population": 1550000,
                },
                {
                    "name": "绵阳南郊机场",
                    "admin1": "四川",
                    "country": "中国",
                    "latitude": 31.4281,
                    "longitude": 104.741,
                    "timezone": "Asia/Shanghai",
                    "feature_code": "AIRP",
                },
            ]
        return []

    monkeypatch.setattr(OpenMeteoProvider, "_fetch_geocode_variant", fake_fetch)
    results = await provider.geocode("绵阳", limit=5)
    assert len(results) == 1
    assert results[0].name == "绵阳市"
    assert results[0].admin1 == "四川"
    assert results[0].country == "中国"


async def test_geocode_keeps_small_unpopulated_town_when_no_major_city_matches(monkeypatch):
    provider = OpenMeteoProvider(_settings())

    async def fake_fetch(self, client, name: str, count: int):
        if name == "宏村":
            return [
                {
                    "name": "宏村",
                    "admin1": "安徽",
                    "country": "中国",
                    "latitude": 30.0033,
                    "longitude": 117.9844,
                    "timezone": "Asia/Shanghai",
                    "feature_code": "PPL",
                }
            ]
        return []

    monkeypatch.setattr(OpenMeteoProvider, "_fetch_geocode_variant", fake_fetch)
    results = await provider.geocode("宏村", limit=5)
    assert len(results) == 1
    assert results[0].name == "宏村"
    assert results[0].admin1 == "安徽"


def test_known_cities_have_valid_coordinates_and_unique_prefixes():
    for city in KNOWN_CITIES:
        assert -90.0 <= city.latitude <= 90.0
        assert -180.0 <= city.longitude <= 180.0
        assert city.timezone
    matches, exact = search_known_cities("东", limit=5)
    assert not exact
    assert any(m.name == "东京" for m in matches)
