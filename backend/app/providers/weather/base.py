from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime


@dataclass
class GeoLocation:
    name: str
    admin1: str | None
    country: str | None
    latitude: float
    longitude: float
    timezone: str | None


@dataclass
class CurrentWeather:
    temperature: float
    apparent_temperature: float
    relative_humidity: int
    precipitation: float
    wind_speed: float
    weather_code: int
    is_day: bool
    observed_at: datetime


@dataclass
class DailyWeather:
    date: date
    temp_max: float
    temp_min: float
    apparent_temp_max: float
    apparent_temp_min: float
    precipitation_sum: float
    precipitation_probability_max: int | None
    wind_speed_max: float
    uv_index_max: float | None
    weather_code: int
    sunrise: datetime | None
    sunset: datetime | None


class WeatherProvider:
    name: str

    async def geocode(self, query: str, limit: int = 5) -> list[GeoLocation]:
        raise NotImplementedError

    async def get_current(self, lat: float, lon: float) -> tuple[CurrentWeather, DailyWeather]:
        raise NotImplementedError

    async def get_forecast(self, lat: float, lon: float, days: int) -> list[DailyWeather]:
        raise NotImplementedError

    async def get_archive(self, lat: float, lon: float, start: date, end: date) -> list[DailyWeather]:
        raise NotImplementedError

    async def health_check(self) -> bool:
        return True
