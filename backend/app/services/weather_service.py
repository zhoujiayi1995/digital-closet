from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.core.errors import AppError, ValidationFailed
from app.core.ids import uuid7
from app.domain.temperature import band_for_temperature, build_advice, decision_temperature
from app.domain.weather_codes import lookup_weather_code
from app.models.user import UserProfile
from app.models.weather import WeatherCache
from app.providers.weather.base import DailyWeather, WeatherProvider


class WeatherService:
    def __init__(self, session: AsyncSession, settings: Settings, provider: WeatherProvider) -> None:
        self.session = session
        self.settings = settings
        self.provider = provider

    def grid(self, lat: float, lon: float) -> tuple[Decimal, Decimal]:
        prec = self.settings.WEATHER_GRID_PRECISION
        return (round(Decimal(str(lat)), prec), round(Decimal(str(lon)), prec))

    async def geocode(self, q: str, limit: int = 5) -> dict:
        results = await self.provider.geocode(q, limit)
        return {
            "results": [
                {
                    "name": r.name,
                    "admin1": r.admin1,
                    "country": r.country,
                    "latitude": r.latitude,
                    "longitude": r.longitude,
                    "timezone": r.timezone,
                }
                for r in results
            ]
        }

    async def current(self, lat: float | None, lon: float | None, user_id: UUID | None) -> dict:
        lat, lon, loc_name, tz = await self._resolve_location(lat, lon, user_id)
        payload, is_cached, is_stale, age, fetched_at = await self._cached(
            lat, lon, "current", ttl=self.settings.WEATHER_CACHE_CURRENT_TTL
        )
        if payload is None:
            try:
                current, today = await self.provider.get_current(lat, lon)
                payload = {
                    "current": current.__dict__ | {"observed_at": current.observed_at.isoformat()},
                    "today": self._daily_dict(today),
                    "location": {"name": loc_name, "latitude": lat, "longitude": lon, "timezone": tz},
                }
                await self._store(lat, lon, "current", None, payload, self.settings.WEATHER_CACHE_CURRENT_TTL)
                is_cached, is_stale, age, fetched_at = False, False, 0, datetime.now(UTC)
            except Exception as exc:
                if payload is None:
                    raise AppError("WEATHER_UNAVAILABLE", "天气服务暂时不可用", 424) from exc
        return self._present_current(payload, is_cached, is_stale, age, fetched_at)

    async def forecast(self, lat: float | None, lon: float | None, user_id: UUID | None, days: int = 7) -> dict:
        lat, lon, loc_name, tz = await self._resolve_location(lat, lon, user_id)
        payload, is_cached, is_stale, age, fetched_at = await self._cached(
            lat, lon, "forecast", ttl=self.settings.WEATHER_CACHE_FORECAST_TTL
        )
        if payload is None:
            try:
                daily = await self.provider.get_forecast(lat, lon, days)
                payload = {
                    "daily": [self._daily_dict(d) for d in daily],
                    "location": {"name": loc_name, "timezone": tz},
                }
                await self._store(lat, lon, "forecast", None, payload, self.settings.WEATHER_CACHE_FORECAST_TTL)
                is_cached = False
                is_stale = False
            except Exception as exc:
                raise AppError("WEATHER_UNAVAILABLE", "天气服务暂时不可用", 424) from exc
        days = min(16, max(1, days))
        daily = [self._enrich_daily(d) for d in (payload.get("daily") or [])[:days]]
        return {
            "location": payload.get("location") or {"name": loc_name, "timezone": tz},
            "is_cached": is_cached,
            "is_stale": is_stale,
            "daily": daily,
        }

    async def archive(self, lat: float, lon: float, start: date, end: date) -> dict:
        payload, *_ = await self._cached(lat, lon, "archive", date_key=start, ttl=None)
        if payload is None:
            daily = await self.provider.get_archive(lat, lon, start, end)
            payload = {"daily": [self._daily_dict(d) for d in daily]}
            await self._store(lat, lon, "archive", start, payload, None)
        return {"daily": [self._enrich_daily(d) for d in payload.get("daily") or []]}

    async def snapshot_for_date(self, lat: float, lon: float, target: date) -> dict | None:
        today = date.today()
        try:
            if target >= today:
                data = await self.forecast(lat, lon, None, 16)
                for d in data["daily"]:
                    if d["date"] == target.isoformat():
                        return self._snapshot(d, lat, lon)
            data = await self.archive(lat, lon, target, target)
            if data["daily"]:
                return self._snapshot(data["daily"][0], lat, lon)
        except Exception:
            return None
        return None

    def _snapshot(self, daily: dict, lat: float, lon: float) -> dict:
        code = lookup_weather_code(daily.get("weather_code"))
        return {
            "source": "open-meteo",
            "fetched_at": datetime.now(UTC).isoformat(),
            "latitude": lat,
            "longitude": lon,
            "weather_code": daily.get("weather_code"),
            "temp_max": daily.get("temp_max"),
            "temp_min": daily.get("temp_min"),
            "apparent_temp_max": daily.get("apparent_temp_max"),
            "apparent_temp_min": daily.get("apparent_temp_min"),
            "precipitation_sum": daily.get("precipitation_sum"),
            "precipitation_probability_max": daily.get("precipitation_probability_max"),
            "wind_speed_max": daily.get("wind_speed_max"),
            "uv_index_max": daily.get("uv_index_max"),
            "temperature_band": daily.get("temperature_band"),
            "weather_text": code.name_zh,
            "weather_icon": code.icon,
        }

    async def _resolve_location(
        self, lat: float | None, lon: float | None, user_id: UUID | None
    ) -> tuple[float, float, str, str | None]:
        if lat is not None and lon is not None:
            return lat, lon, "", None
        if user_id:
            profile = await self.session.get(UserProfile, user_id)
            if profile and profile.latitude is not None and profile.longitude is not None:
                return float(profile.latitude), float(profile.longitude), profile.city_name or "", profile.timezone
        raise ValidationFailed("请先设置常驻城市或提供坐标")

    async def _cached(
        self, lat: float, lon: float, data_type: str, ttl: int | None, date_key: date | None = None
    ) -> tuple[dict | None, bool, bool, int, datetime | None]:
        glat, glon = self.grid(lat, lon)
        stmt = select(WeatherCache).where(
            WeatherCache.grid_lat == glat,
            WeatherCache.grid_lon == glon,
            WeatherCache.data_type == data_type,
        )
        if date_key:
            stmt = stmt.where(WeatherCache.date_key == date_key)
        else:
            stmt = stmt.where(WeatherCache.date_key.is_(None))
        row = (await self.session.execute(stmt)).scalar_one_or_none()
        if not row:
            return None, False, False, 0, None
        age = int((datetime.now(UTC) - row.fetched_at).total_seconds())
        stale = bool(row.expires_at and row.expires_at < datetime.now(UTC))
        if stale and data_type != "archive":
            return row.payload, True, True, age, row.fetched_at
        return row.payload, True, False, age, row.fetched_at

    async def _store(self, lat: float, lon: float, data_type: str, date_key: date | None, payload: dict, ttl: int | None) -> None:
        glat, glon = self.grid(lat, lon)
        row = WeatherCache(
            id=uuid7(),
            grid_lat=glat,
            grid_lon=glon,
            data_type=data_type,
            date_key=date_key,
            payload=payload,
            provider=self.provider.name,
            fetched_at=datetime.now(UTC),
            expires_at=(datetime.now(UTC) + timedelta(seconds=ttl)) if ttl else None,
        )
        self.session.add(row)
        await self.session.flush()

    def _daily_dict(self, d: DailyWeather) -> dict:
        return {
            "date": d.date.isoformat(),
            "temp_max": d.temp_max,
            "temp_min": d.temp_min,
            "apparent_temp_max": d.apparent_temp_max,
            "apparent_temp_min": d.apparent_temp_min,
            "precipitation_sum": d.precipitation_sum,
            "precipitation_probability_max": d.precipitation_probability_max,
            "wind_speed_max": d.wind_speed_max,
            "uv_index_max": d.uv_index_max,
            "weather_code": d.weather_code,
            "sunrise": d.sunrise.isoformat() if d.sunrise else None,
            "sunset": d.sunset.isoformat() if d.sunset else None,
        }

    def _enrich_daily(self, d: dict) -> dict:
        code = lookup_weather_code(d.get("weather_code"))
        amax = float(d.get("apparent_temp_max") or 0)
        amin = float(d.get("apparent_temp_min") or 0)
        band = band_for_temperature(decision_temperature(amax, amin))
        return {
            **d,
            "weather_text": code.name_zh,
            "weather_icon": code.icon,
            "temperature_band": band.key,
            "temperature_band_text": band.name_zh,
        }

    def _present_current(self, payload: dict, is_cached: bool, is_stale: bool, age: int, fetched_at) -> dict:
        current = payload["current"]
        today = self._enrich_daily(payload["today"])
        code = lookup_weather_code(current.get("weather_code"))
        advice = build_advice(
            apparent_max=float(today["apparent_temp_max"]),
            apparent_min=float(today["apparent_temp_min"]),
            weather_code=int(current.get("weather_code") or 0),
            precipitation_probability=today.get("precipitation_probability_max"),
            wind_speed_max=today.get("wind_speed_max"),
            uv_index_max=today.get("uv_index_max"),
            relative_humidity=current.get("relative_humidity"),
            is_precipitation=code.is_precipitation,
            severity=code.severity,
        )
        observed = current.get("observed_at")
        return {
            "location": payload.get("location"),
            "observed_at": observed,
            "is_cached": is_cached,
            "is_stale": is_stale,
            "cache_age_seconds": age,
            "current": {
                **current,
                "weather_text": code.name_zh,
                "weather_icon": code.icon,
            },
            "today": today,
            "advice": {
                "band": advice["band"],
                "headline": advice["headline"],
                "layers": advice["layers"],
                "warmth_range": advice["warmth_range"],
                "notes": advice["notes"],
            },
        }
