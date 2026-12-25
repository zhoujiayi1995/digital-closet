import type { NeonTone } from '../layout/GraffitiArt'

export type WeatherVisualKind =
  | 'clear_day'
  | 'clear_night'
  | 'partly_cloudy_day'
  | 'partly_cloudy_night'
  | 'cloudy'
  | 'fog'
  | 'drizzle'
  | 'rain'
  | 'snow'
  | 'thunderstorm'

export interface WeatherCurrentData {
  location?: {
    name?: string
    latitude?: number
    longitude?: number
    timezone?: string | null
  }
  observed_at?: string | null
  is_cached?: boolean
  is_stale?: boolean
  cache_age_seconds?: number
  current?: {
    temperature?: number
    apparent_temperature?: number
    relative_humidity?: number
    precipitation?: number
    wind_speed?: number
    weather_code?: number
    is_day?: boolean
    weather_text?: string
    weather_icon?: string
  }
  today?: {
    date?: string
    temp_max?: number
    temp_min?: number
    apparent_temp_max?: number
    apparent_temp_min?: number
    precipitation_sum?: number
    precipitation_probability_max?: number | null
    wind_speed_max?: number | null
    uv_index_max?: number | null
    weather_code?: number
    weather_text?: string
    weather_icon?: string
    temperature_band?: string
    temperature_band_text?: string
  }
  advice?: {
    band?: string
    headline?: string
    description?: string
    skeleton?: string
    layers?: number
    warmth_range?: { min: number; max: number }
    notes?: string[]
  }
}

export interface WeatherBadgeItem {
  key: string
  label: string
  tone: 'neutral' | 'info' | 'warning'
}

/**
 * Map the 28 backend WMO weather_icon keys (app/domain/weather_codes.py)
 * + day/night flag into crisp icon primitives.
 */
export function resolveWeatherVisual(iconKey?: string | null, isDay = true): WeatherVisualKind {
  const k = (iconKey || '').toLowerCase()
  if (k === 'clear' || k === 'mostly_clear') {
    return isDay ? 'clear_day' : 'clear_night'
  }
  if (k === 'partly_cloudy') {
    return isDay ? 'partly_cloudy_day' : 'partly_cloudy_night'
  }
  if (k === 'overcast') return 'cloudy'
  if (k === 'fog' || k === 'rime_fog') return 'fog'
  if (k.includes('thunderstorm')) return 'thunderstorm'
  if (k.includes('snow')) return 'snow'
  if (k.includes('drizzle')) return 'drizzle'
  if (k.includes('rain')) return 'rain'
  return isDay ? 'partly_cloudy_day' : 'partly_cloudy_night'
}

export interface WeatherTones {
  primary: NeonTone
  secondary: NeonTone
}

const FALLBACK_TONES: WeatherTones = { primary: 'cyan', secondary: 'violet' }

const BAND_TONES = new Map<string, WeatherTones>([
  ['frigid', { primary: 'violet', secondary: 'cyan' }],
  ['cold', { primary: 'cyan', secondary: 'violet' }],
  ['cool', { primary: 'cyan', secondary: 'lime' }],
  ['mild', { primary: 'lime', secondary: 'cyan' }],
  ['warm', { primary: 'lime', secondary: 'pink' }],
  ['hot', { primary: 'pink', secondary: 'lime' }],
  ['sweltering', { primary: 'pink', secondary: 'violet' }],
])

/**
 * Neon pair for the weather card only. Stats keeps `bandColor`,
 * where each band needs its own distinguishable hue.
 */
export function resolveWeatherTones(band?: string | null): WeatherTones {
  return BAND_TONES.get(band || '') ?? FALLBACK_TONES
}

/**
 * Derive up to 2 high-signal micro badges for the collapsed card:
 * layer count + at most one actionable weather alert (rain / wind / UV).
 */
export function buildWeatherBadges(data?: WeatherCurrentData | null): WeatherBadgeItem[] {
  if (!data) return []
  const badges: WeatherBadgeItem[] = []

  const layers = data.advice?.layers
  if (typeof layers === 'number' && layers > 0) {
    badges.push({ key: 'layers', label: `${layers} 层`, tone: 'neutral' })
  }

  const precip = data.today?.precipitation_probability_max
  const wind = data.today?.wind_speed_max ?? data.current?.wind_speed
  const uv = data.today?.uv_index_max

  if (typeof precip === 'number' && precip >= 30) {
    badges.push({ key: 'precip', label: `降水 ${Math.round(precip)}%`, tone: 'info' })
  } else if (typeof wind === 'number' && wind > 25) {
    badges.push({ key: 'wind', label: `大风 ${Math.round(wind)}km/h`, tone: 'info' })
  } else if (typeof uv === 'number' && uv >= 6) {
    badges.push({ key: 'uv', label: `UV ${Math.round(uv)}`, tone: 'warning' })
  }

  return badges.slice(0, 2)
}

/** Split `advice.skeleton` ("打底 + 毛衣 + 大衣") into clean formula step pills. */
export function splitSkeletonSteps(skeleton?: string | null): string[] {
  if (!skeleton) return []
  return skeleton
    .split(/\s*\+\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/** Human-friendly cache freshness copy for the expanded footer bar. */
export function formatWeatherFreshness(
  cacheAgeSeconds?: number,
  isCached?: boolean,
  isStale?: boolean,
): string {
  if (isStale) return '缓存天气（待刷新）'
  if (!isCached || !cacheAgeSeconds || cacheAgeSeconds < 60) return '刚刚更新'
  const mins = Math.round(cacheAgeSeconds / 60)
  if (mins < 60) return `${mins} 分钟前更新`
  const hours = Math.round(mins / 60)
  return `${hours} 小时前更新`
}
