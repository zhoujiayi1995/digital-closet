from dataclasses import dataclass


@dataclass(frozen=True)
class WeatherCode:
    code: int
    name_zh: str
    icon: str
    is_precipitation: bool
    severity: int


WMO_CODES: dict[int, WeatherCode] = {
    0: WeatherCode(0, "晴", "clear", False, 0),
    1: WeatherCode(1, "大部晴朗", "mostly_clear", False, 0),
    2: WeatherCode(2, "局部多云", "partly_cloudy", False, 0),
    3: WeatherCode(3, "阴", "overcast", False, 0),
    45: WeatherCode(45, "雾", "fog", False, 1),
    48: WeatherCode(48, "雾凇", "rime_fog", False, 2),
    51: WeatherCode(51, "小毛毛雨", "drizzle_light", True, 1),
    53: WeatherCode(53, "中毛毛雨", "drizzle", True, 1),
    55: WeatherCode(55, "大毛毛雨", "drizzle_heavy", True, 2),
    56: WeatherCode(56, "冻毛毛雨", "freezing_drizzle", True, 3),
    57: WeatherCode(57, "强冻毛毛雨", "freezing_drizzle_heavy", True, 3),
    61: WeatherCode(61, "小雨", "rain_light", True, 1),
    63: WeatherCode(63, "中雨", "rain", True, 2),
    65: WeatherCode(65, "大雨", "rain_heavy", True, 3),
    66: WeatherCode(66, "冻雨", "freezing_rain", True, 3),
    67: WeatherCode(67, "强冻雨", "freezing_rain_heavy", True, 4),
    71: WeatherCode(71, "小雪", "snow_light", True, 2),
    73: WeatherCode(73, "中雪", "snow", True, 3),
    75: WeatherCode(75, "大雪", "snow_heavy", True, 4),
    77: WeatherCode(77, "雪粒", "snow_grains", True, 2),
    80: WeatherCode(80, "小阵雨", "rain_showers_light", True, 1),
    81: WeatherCode(81, "中阵雨", "rain_showers", True, 2),
    82: WeatherCode(82, "强阵雨", "rain_showers_heavy", True, 3),
    85: WeatherCode(85, "小阵雪", "snow_showers_light", True, 2),
    86: WeatherCode(86, "大阵雪", "snow_showers_heavy", True, 4),
    95: WeatherCode(95, "雷阵雨", "thunderstorm", True, 3),
    96: WeatherCode(96, "雷阵雨伴小冰雹", "thunderstorm_hail", True, 4),
    99: WeatherCode(99, "雷阵雨伴大冰雹", "thunderstorm_hail_heavy", True, 5),
}

UNKNOWN = WeatherCode(-1, "未知", "unknown", False, 0)
SNOW_CODES = {71, 73, 75, 77, 85, 86}


def lookup_weather_code(code: int | None) -> WeatherCode:
    if code is None:
        return UNKNOWN
    return WMO_CODES.get(int(code), UNKNOWN)


def is_snow_code(code: int | None) -> bool:
    return code in SNOW_CODES
