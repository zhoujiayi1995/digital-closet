from __future__ import annotations

import asyncio
from datetime import date, datetime, timezone

import httpx

from app.config import Settings
from app.domain.cities import is_cjk, search_known_cities, strip_cjk_admin_suffix
from app.providers.weather.base import CurrentWeather, DailyWeather, GeoLocation, WeatherProvider

_IGNORED_FEATURE_CODES = frozenset({
    "AIRB", "AIRF", "AIRH", "AIRP", "AIRQ", "AIRS",
    "HLL", "HLLS", "MT", "MTS", "PK", "PKS", "PASS",
    "LK", "STM", "BAY", "ISLF", "RSTN", "HTL", "SHTL",
})
_NON_CITY_NAME_SUFFIXES = ("机场", "機場", "火车站", "火車站", "airport", "station")
_NO_CITY_SUFFIX_ENDINGS = ("市", "县", "縣", "区", "區", "州", "盟", "省", "镇", "鎮", "村", "乡", "鄉", "旗", "都", "府")


def _clean_admin1(value: str | None) -> str | None:
    if not value:
        return None
    if " or " in value:
        return value.split(" or ", 1)[0].strip() or None
    return value.strip() or None


def _is_non_city_poi(row: dict) -> bool:
    code = str(row.get("feature_code") or "").upper()
    if code in _IGNORED_FEATURE_CODES:
        return True
    name_low = str(row.get("name") or "").strip().lower()
    return any(name_low.endswith(suffix) for suffix in _NON_CITY_NAME_SUFFIXES)


def _geocode_variants(query: str) -> list[str]:
    variants = [query]
    if all(is_cjk(c) for c in query):
        stripped = strip_cjk_admin_suffix(query)
        if stripped != query and stripped not in variants:
            variants.append(stripped)
        if 2 <= len(query) <= 4 and not query.endswith(_NO_CITY_SUFFIX_ENDINGS):
            variants.append(f"{query}市")
    return variants


def _is_nearby(a_lat: float, a_lon: float, b_lat: float, b_lon: float) -> bool:
    return abs(a_lat - b_lat) < 0.15 and abs(a_lon - b_lon) < 0.15


class OpenMeteoProvider(WeatherProvider):
    name = "open_meteo"

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def _params(self) -> dict[str, str]:
        extra: dict[str, str] = {}
        if self.settings.WEATHER_API_KEY:
            extra["apikey"] = self.settings.WEATHER_API_KEY
        return extra

    async def _fetch_geocode_variant(self, client: httpx.AsyncClient, name: str, count: int) -> list[dict]:
        resp = await client.get(
            self.settings.WEATHER_GEOCODE_URL,
            params={"name": name, "count": count, "language": "zh", "format": "json", **self._params()},
        )
        resp.raise_for_status()
        data = resp.json()
        return list(data.get("results") or [])

    async def geocode(self, query: str, limit: int = 5) -> list[GeoLocation]:
        q = query.strip()
        if not q:
            return []

        known_entries, has_exact = search_known_cities(q, limit=limit)
        known_locs = [
            GeoLocation(
                name=c.name,
                admin1=c.admin1,
                country=c.country,
                latitude=c.latitude,
                longitude=c.longitude,
                timezone=c.timezone,
            )
            for c in known_entries
        ]
        if has_exact:
            return known_locs[:limit]

        variants = _geocode_variants(q)
        fetch_count = max(limit * 2, 10)
        raw_rows: list[dict] = []
        try:
            async with httpx.AsyncClient(timeout=10) as client:
                batches = await asyncio.gather(
                    *(self._fetch_geocode_variant(client, v, fetch_count) for v in variants),
                    return_exceptions=True,
                )
            for batch in batches:
                if isinstance(batch, list):
                    raw_rows.extend(batch)
            if not raw_rows and not known_locs:
                first_err = next((b for b in batches if isinstance(b, BaseException)), None)
                if first_err is not None:
                    raise first_err
        except Exception:
            if known_locs:
                return known_locs[:limit]
            raise

        settlement_rows = [r for r in raw_rows if not _is_non_city_poi(r)]
        candidates_raw = settlement_rows if settlement_rows else raw_rows

        variant_norms = {v.lower() for v in variants}
        variant_norms.add(strip_cjk_admin_suffix(q).lower())

        scored: list[tuple[int, int, GeoLocation]] = []
        for row in candidates_raw:
            lat = row.get("latitude")
            lon = row.get("longitude")
            if lat is None or lon is None:
                continue
            name = (row.get("name") or q).strip()
            pop = int(row["population"]) if row.get("population") is not None else -1
            name_low = name.lower()
            name_stripped = strip_cjk_admin_suffix(name).lower()
            is_exact = name_low in variant_norms or name_stripped in variant_norms
            tier = 1 if is_exact else 2
            scored.append((
                tier,
                pop,
                GeoLocation(
                    name=name,
                    admin1=_clean_admin1(row.get("admin1")),
                    country=(row.get("country") or "").strip() or None,
                    latitude=float(lat),
                    longitude=float(lon),
                    timezone=row.get("timezone"),
                ),
            ))

        has_populated = bool(known_locs) or any(pop >= 10_000 for _, pop, _ in scored)
        if has_populated:
            scored = [item for item in scored if item[1] >= 0]

        scored.sort(key=lambda item: (item[0], -item[1]))

        merged: list[GeoLocation] = list(known_locs)
        for _, _, loc in scored:
            if any(_is_nearby(loc.latitude, loc.longitude, cur.latitude, cur.longitude) for cur in merged):
                continue
            merged.append(loc)
            if len(merged) >= limit:
                break
        return merged[:limit]

    async def get_current(self, lat: float, lon: float) -> tuple[CurrentWeather, DailyWeather]:
        params = {
            "latitude": lat,
            "longitude": lon,
            "timezone": "auto",
            "forecast_days": 1,
            "current": "temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m,is_day",
            "daily": "temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,precipitation_sum,precipitation_probability_max,weather_code,wind_speed_10m_max,uv_index_max,sunrise,sunset",
            **self._params(),
        }
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(self.settings.WEATHER_FORECAST_URL, params=params)
            resp.raise_for_status()
            data = resp.json()
        cur = data["current"]
        daily = self._parse_daily(data["daily"])[0]
        current = CurrentWeather(
            temperature=cur["temperature_2m"],
            apparent_temperature=cur["apparent_temperature"],
            relative_humidity=int(cur.get("relative_humidity_2m") or 0),
            precipitation=float(cur.get("precipitation") or 0),
            wind_speed=float(cur.get("wind_speed_10m") or 0),
            weather_code=int(cur.get("weather_code") or 0),
            is_day=bool(cur.get("is_day")),
            observed_at=datetime.fromisoformat(cur["time"].replace("Z", "+00:00")).astimezone(timezone.utc),
        )
        return current, daily

    async def get_forecast(self, lat: float, lon: float, days: int) -> list[DailyWeather]:
        params = {
            "latitude": lat,
            "longitude": lon,
            "timezone": "auto",
            "forecast_days": min(16, max(1, days)),
            "daily": "temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,precipitation_sum,precipitation_probability_max,weather_code,wind_speed_10m_max,uv_index_max,sunrise,sunset",
            **self._params(),
        }
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(self.settings.WEATHER_FORECAST_URL, params=params)
            resp.raise_for_status()
            data = resp.json()
        return self._parse_daily(data["daily"])

    async def get_archive(self, lat: float, lon: float, start: date, end: date) -> list[DailyWeather]:
        params = {
            "latitude": lat,
            "longitude": lon,
            "start_date": start.isoformat(),
            "end_date": end.isoformat(),
            "timezone": "auto",
            "daily": "temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,precipitation_sum,weather_code,wind_speed_10m_max",
            **self._params(),
        }
        async with httpx.AsyncClient(timeout=15) as client:
            resp = await client.get(self.settings.WEATHER_ARCHIVE_URL, params=params)
            resp.raise_for_status()
            data = resp.json()
        return self._parse_daily(data["daily"])

    def _parse_daily(self, daily: dict) -> list[DailyWeather]:
        n = len(daily.get("time") or [])
        out: list[DailyWeather] = []
        for i in range(n):
            sunrise = daily.get("sunrise", [None] * n)[i]
            sunset = daily.get("sunset", [None] * n)[i]
            out.append(
                DailyWeather(
                    date=date.fromisoformat(daily["time"][i]),
                    temp_max=float(daily["temperature_2m_max"][i] or 0),
                    temp_min=float(daily["temperature_2m_min"][i] or 0),
                    apparent_temp_max=float(daily["apparent_temperature_max"][i] or 0),
                    apparent_temp_min=float(daily["apparent_temperature_min"][i] or 0),
                    precipitation_sum=float((daily.get("precipitation_sum") or [0] * n)[i] or 0),
                    precipitation_probability_max=(
                        int(daily["precipitation_probability_max"][i])
                        if daily.get("precipitation_probability_max") and daily["precipitation_probability_max"][i] is not None
                        else None
                    ),
                    wind_speed_max=float((daily.get("wind_speed_10m_max") or [0] * n)[i] or 0),
                    uv_index_max=(
                        float(daily["uv_index_max"][i])
                        if daily.get("uv_index_max") and daily["uv_index_max"][i] is not None
                        else None
                    ),
                    weather_code=int((daily.get("weather_code") or [0] * n)[i] or 0),
                    sunrise=datetime.fromisoformat(sunrise) if sunrise else None,
                    sunset=datetime.fromisoformat(sunset) if sunset else None,
                )
            )
        return out
