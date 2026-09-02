from __future__ import annotations

from datetime import date, datetime, timezone

import httpx

from app.config import Settings
from app.providers.weather.base import CurrentWeather, DailyWeather, GeoLocation, WeatherProvider


class OpenMeteoProvider(WeatherProvider):
    name = "open_meteo"

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def _params(self) -> dict[str, str]:
        extra: dict[str, str] = {}
        if self.settings.WEATHER_API_KEY:
            extra["apikey"] = self.settings.WEATHER_API_KEY
        return extra

    async def geocode(self, query: str, limit: int = 5) -> list[GeoLocation]:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(
                self.settings.WEATHER_GEOCODE_URL,
                params={"name": query, "count": limit, "language": "zh", "format": "json", **self._params()},
            )
            resp.raise_for_status()
            data = resp.json()
        results = []
        for row in data.get("results") or []:
            results.append(
                GeoLocation(
                    name=row.get("name") or query,
                    admin1=row.get("admin1"),
                    country=row.get("country"),
                    latitude=row["latitude"],
                    longitude=row["longitude"],
                    timezone=row.get("timezone"),
                )
            )
        return results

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
