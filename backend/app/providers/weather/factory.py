from app.config import Settings
from app.providers.weather.base import WeatherProvider
from app.providers.weather.open_meteo import OpenMeteoProvider


def build_weather_provider(settings: Settings) -> WeatherProvider:
    return OpenMeteoProvider(settings)
