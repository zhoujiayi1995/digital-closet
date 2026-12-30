import type { MarqueeEntry } from '../components/ui/primitives'
import type { WeatherCurrentData } from '../components/weather/weatherMeta'
import { roundTemp } from './temperature'

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const

/** Format an ISO calendar date (`YYYY-MM-DD`) as `M月D日 周X` without timezone drift. */
export function formatMarqueeDate(isoDate?: string | null): string {
  if (!isoDate) return ''
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim())
  if (!match) return ''
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const dt = new Date(Date.UTC(year, month - 1, day))
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return ''
  }
  return `${month}月${day}日 ${WEEKDAYS[dt.getUTCDay()]}`
}

export interface HomeMarqueeInput {
  today: string
  hasCity: boolean
  cityName?: string | null
  weather?: WeatherCurrentData | null
  isLoading?: boolean
  isError?: boolean
}

function isValidNumber(value: unknown): value is number {
  return typeof value === 'number' && !Number.isNaN(value) && Number.isFinite(value)
}

/**
 * Build pure weather & dressing reminder segments for the Home marquee ticker.
 * Deliberately excludes wardrobe counts, generic English filler, and summary fields
 * already shown on the collapsed WeatherCard (city + range, band label, headline, weather_text).
 */
export function buildHomeMarqueeItems(input: HomeMarqueeInput): MarqueeEntry[] {
  const items: MarqueeEntry[] = []
  const dateLabel = formatMarqueeDate(input.today)
  if (dateLabel) {
    items.push({ tag: '今日', text: dateLabel })
  }

  const w = input.weather
  if (!input.hasCity && !w) {
    items.push({ tag: '穿衣提醒', text: '设置常驻城市，解锁每日层搭公式与天气注意' })
    return items
  }
  if (!w && input.isLoading) {
    items.push({ tag: '同步中', text: `${input.cityName || '当前城市'} 天气与穿衣提醒加载中…` })
    return items
  }
  if (!w && input.isError) {
    items.push({ tag: '提醒', text: '实时天气暂未同步，可点击天气卡重试' })
    return items
  }
  if (!w) {
    items.push({ tag: '穿衣提醒', text: '天气与穿衣建议准备中…' })
    return items
  }

  const skeleton = w.advice?.skeleton?.trim()
  if (skeleton) {
    const layers = w.advice?.layers
    items.push({
      tag: isValidNumber(layers) && layers >= 2 ? `${Math.round(layers)}层公式` : '穿衣公式',
      text: skeleton,
    })
  }

  const currentApparent = w.current?.apparent_temperature
  if (isValidNumber(currentApparent)) {
    items.push({ tag: '此刻体感', text: `${roundTemp(currentApparent)}°C` })
  }

  const alerts: MarqueeEntry[] = []
  const minApparent = w.today?.apparent_temp_min
  const maxApparent = w.today?.apparent_temp_max
  if (isValidNumber(minApparent) && isValidNumber(maxApparent)) {
    const diurnal = maxApparent - minApparent
    if (diurnal >= 8) {
      alerts.push({ tag: '温差', text: `昼夜温差 ${Math.round(diurnal)}°C，注意早晚叠穿` })
    }
  }

  const iconKey = (w.current?.weather_icon || w.today?.weather_icon || '').toLowerCase()
  const precip = w.today?.precipitation_probability_max
  const notes = w.advice?.notes || []

  if (iconKey.includes('snow')) {
    alerts.push({ tag: '防滑', text: '今日有雪，建议防滑保暖鞋履' })
  } else if (isValidNumber(precip) && precip >= 30) {
    alerts.push({ tag: '带伞', text: `降水概率 ${Math.round(precip)}%，出行记得带伞` })
  } else if (notes.some((n) => n.includes('带伞') || n.includes('降水'))) {
    alerts.push({ tag: '带伞', text: '今日有降水，出行记得带伞' })
  }

  if (w.advice?.avoid_suede) {
    alerts.push({ tag: '材质', text: '雨雪潮湿，建议避开麂皮鞋履与包袋' })
  }

  const wind = w.today?.wind_speed_max ?? w.current?.wind_speed
  if (isValidNumber(wind) && wind > 25) {
    alerts.push({ tag: '防风', text: `风速 ${Math.round(wind)}km/h，选防风外层更保暖` })
  }

  const humidity = w.current?.relative_humidity
  const decisionTemp =
    isValidNumber(maxApparent) && isValidNumber(minApparent)
      ? 0.6 * maxApparent + 0.4 * minApparent
      : isValidNumber(currentApparent)
        ? currentApparent
        : undefined
  if (isValidNumber(humidity) && humidity > 80 && isValidNumber(decisionTemp) && decisionTemp < 12) {
    alerts.push({ tag: '湿冷', text: `湿度 ${Math.round(humidity)}%，体感比气温更冷` })
  }

  const uv = w.today?.uv_index_max
  if (isValidNumber(uv) && uv >= 8) {
    alerts.push({ tag: '防晒', text: `紫外线极强 UV ${Math.round(uv)}，注意帽子墨镜防晒` })
  } else if (isValidNumber(uv) && uv >= 6) {
    alerts.push({ tag: '防晒', text: `紫外线较强 UV ${Math.round(uv)}，外出注意防晒` })
  }

  items.push(...alerts)

  if (alerts.length < 2) {
    const desc = w.advice?.description?.trim()
    if (desc) {
      items.push({ tag: '贴士', text: desc })
    }
    if (items.length < 4) {
      const readings = [
        isValidNumber(humidity) ? `湿度 ${Math.round(humidity)}%` : '',
        isValidNumber(wind) ? `风速 ${Math.round(wind)}km/h` : '',
      ].filter(Boolean)
      if (readings.length) {
        items.push({ tag: '实况', text: readings.join(' · ') })
      }
    }
  }

  return items
}
