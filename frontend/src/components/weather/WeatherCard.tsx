import { useId, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronDown, Droplets, Loader2, RefreshCw, Sun, Thermometer, Wind } from 'lucide-react'
import { roundTemp } from '../../lib/temperature'
import { HazardTicks, SprayCross } from '../layout/GraffitiArt'
import { Skeleton } from '../ui/primitives'
import { WeatherEmblem, type WeatherGlyph } from './WeatherIcon'
import { BandSticker } from './BandSticker'
import { WeatherSurface } from './WeatherSurface'
import {
  buildWeatherBadges,
  resolveWeatherTones,
  resolveWeatherVisual,
  splitSkeletonSteps,
  type WeatherBadgeItem,
  type WeatherCurrentData,
  type WeatherTones,
} from './weatherMeta'

export interface WeatherCardProps {
  data?: WeatherCurrentData | null
  cityName?: string | null
  hasCity: boolean
  isLoading: boolean
  isFetching?: boolean
  isError: boolean
  expandable?: boolean
  onRetry: () => void
  onOpenCityPicker?: () => void
}

const SETUP_TONES: WeatherTones = { primary: 'lime', secondary: 'pink' }
const LOADING_TONES: WeatherTones = { primary: 'cyan', secondary: 'lime' }
const ERROR_TONES: WeatherTones = { primary: 'pink', secondary: 'violet' }

export function WeatherCard({
  data,
  cityName,
  hasCity,
  isLoading,
  isFetching = false,
  isError,
  expandable = false,
  onRetry,
  onOpenCityPicker,
}: WeatherCardProps) {
  const [expanded, setExpanded] = useState(false)
  const detailsId = useId()
  const displayCity = data?.location?.name || cityName || ''

  if (!hasCity && !isLoading && !data) {
    return (
      <StatusCard
        glyph="locate"
        tones={SETUP_TONES}
        title="开启实时温度穿衣参考"
        body="设置常驻城市，自动匹配穿衣温度带"
        action={
          onOpenCityPicker && (
            <button
              type="button"
              className="btn-primary min-h-[36px] px-3.5 text-caption shrink-0"
              onClick={onOpenCityPicker}
            >
              设城市
            </button>
          )
        }
      />
    )
  }

  if (isLoading || (isFetching && !data)) {
    return <LoadingCard city={displayCity} expandable={expandable} />
  }

  if (isError || !data) {
    return (
      <StatusCard
        glyph="alert"
        tones={ERROR_TONES}
        title={displayCity ? `${displayCity} · 天气加载失败` : '天气暂时无法加载'}
        body="天气服务暂时繁忙，可点右侧重试"
        action={
          <button type="button" className="btn-ghost min-h-[36px] px-3 text-caption shrink-0" onClick={onRetry}>
            <RefreshCw size={13} strokeWidth={2.4} aria-hidden="true" />
            重试
          </button>
        }
      />
    )
  }

  const band = data.today?.temperature_band || data.advice?.band
  const bandText = data.today?.temperature_band_text
  const tones = resolveWeatherTones(band)
  const glyph = resolveWeatherVisual(
    data.current?.weather_icon || data.today?.weather_icon,
    data.current?.is_day ?? true,
  )
  const weatherText = data.current?.weather_text || data.today?.weather_text || ''
  const minApparent = roundTemp(data.today?.apparent_temp_min)
  const maxApparent = roundTemp(data.today?.apparent_temp_max)
  const headline = data.advice?.headline || ''
  const badges = buildWeatherBadges(data)

  const summary = (
    <>
      <div className="flex items-center gap-2.5 min-w-0">
        <WeatherEmblem glyph={glyph} tones={tones} />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-caption font-bold text-fg-secondary">
            <span className="text-fg truncate">{displayCity || '当前城市'}</span>
            {weatherText && <span className="shrink-0">· {weatherText}</span>}
            {isFetching && <Loader2 size={11} className="animate-spin text-accent-fg shrink-0" aria-hidden="true" />}
          </div>
          <div className="flex items-center gap-2.5 mt-1 flex-wrap">
            <TempRange min={minApparent} max={maxApparent} />
            <BandSticker band={band} text={bandText} />
          </div>
        </div>
      </div>
      {(headline || badges[0] || expandable) && (
        <div className="flex items-center gap-2 shrink-0">
          {(headline || badges[0]) && (
            <div className="flex flex-col items-end gap-1.5">
              {headline && <SprayHeadline text={headline} />}
              {badges[0] && <WeatherTag badge={badges[0]} />}
            </div>
          )}
          {expandable && (
            <ChevronDown
              size={15}
              strokeWidth={2.6}
              className={`text-fg-secondary transition-transform duration-200 shrink-0 ${expanded ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          )}
        </div>
      )}
    </>
  )

  if (!expandable) {
    return (
      <WeatherSurface tones={tones} className="p-3 flex items-center justify-between gap-3">
        {summary}
      </WeatherSurface>
    )
  }

  const skeletonSteps = splitSkeletonSteps(data.advice?.skeleton)
  const notes = data.advice?.notes || []

  return (
    <WeatherSurface tones={tones}>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-controls={detailsId}
        className="w-full p-3 flex items-center justify-between gap-3 text-left rounded-[inherit]"
      >
        {summary}
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            id={detailsId}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="overflow-hidden"
          >
            <div className="px-3 pb-3 pt-1 space-y-3">
              <dl className="weather-ticket">
                {buildMetrics(data).map(({ icon: Icon, label, value }) => (
                  <div key={label} className="weather-ticket-cell">
                    <dt className="flex items-center justify-center gap-0.5 text-[10px] leading-[14px] text-fg-secondary whitespace-nowrap">
                      <Icon size={10} strokeWidth={2.4} aria-hidden="true" />
                      {label}
                    </dt>
                    <dd className="mt-0.5 font-mono text-body-sm font-bold text-fg tabular whitespace-nowrap">{value}</dd>
                  </div>
                ))}
              </dl>

              {(data.advice?.description || notes.length > 0) && (
                <div className="space-y-1.5 text-caption">
                  {data.advice?.description && (
                    <p className="text-fg leading-relaxed">{data.advice.description}</p>
                  )}
                  {notes.map((note) => (
                    <p key={note} className="text-fg-secondary flex items-start gap-1.5 leading-snug">
                      <SprayCross tone={tones.secondary} className="w-3.5 h-3.5 mt-px shrink-0" />
                      <span>{note}</span>
                    </p>
                  ))}
                </div>
              )}

              {skeletonSteps.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-[11px] font-bold text-fg-secondary">
                    参考公式
                    <HazardTicks tone={tones.primary} className="w-8" />
                  </div>
                  <div className="flex items-center gap-x-1.5 gap-y-2.5 flex-wrap">
                    {skeletonSteps.map((step, idx) => (
                      <span key={`${step}-${idx}`} className="inline-flex items-center gap-1.5">
                        <span className="weather-step">{step}</span>
                        {idx < skeletonSteps.length - 1 && (
                          <span className="weather-ink-b font-mono text-body font-bold leading-none" aria-hidden="true">
                            +
                          </span>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </WeatherSurface>
  )
}

function buildMetrics(data: WeatherCurrentData) {
  const humidity = data.current?.relative_humidity
  const windSpeed = data.today?.wind_speed_max ?? data.current?.wind_speed
  const precipProb = data.today?.precipitation_probability_max
  const uvIndex = data.today?.uv_index_max

  // The last slot shows whichever reading matters most today: rain, then UV, then raw air temperature.
  const fourth =
    typeof precipProb === 'number' && precipProb > 0
      ? { icon: Droplets, label: '降水', value: `${Math.round(precipProb)}%` }
      : typeof uvIndex === 'number'
        ? { icon: Sun, label: '紫外线', value: `UV ${Math.round(uvIndex)}` }
        : {
            icon: Thermometer,
            label: '气温',
            value: `${roundTemp(data.today?.temp_min)}~${roundTemp(data.today?.temp_max)}°`,
          }

  return [
    { icon: Thermometer, label: '当前体感', value: `${roundTemp(data.current?.apparent_temperature)}°` },
    { icon: Droplets, label: '湿度', value: typeof humidity === 'number' ? `${Math.round(humidity)}%` : '--' },
    { icon: Wind, label: '风速', value: typeof windSpeed === 'number' ? `${Math.round(windSpeed)}km/h` : '--' },
    fourth,
  ]
}

function TempRange({ min, max }: { min: string; max: string }) {
  return (
    <span className="weather-temp text-[22px]">
      {min}
      <span className="weather-temp-sep">~</span>
      {max}°
    </span>
  )
}

function WeatherTag({ badge }: { badge: WeatherBadgeItem }) {
  return (
    <span className="weather-tag" data-tone={badge.tone}>
      {badge.label}
    </span>
  )
}

function SprayHeadline({ text }: { text: string }) {
  return (
    <span className="weather-headline">
      {text}
      <svg viewBox="0 0 100 8" preserveAspectRatio="none" fill="none" aria-hidden="true" focusable="false">
        <path d="M 2 5 Q 30 1.5 58 4 T 98 3" vectorEffect="non-scaling-stroke" />
      </svg>
    </span>
  )
}

function StatusCard({
  glyph,
  tones,
  title,
  body,
  action,
}: {
  glyph: WeatherGlyph
  tones: WeatherTones
  title: string
  body: string
  action: ReactNode
}) {
  return (
    <WeatherSurface tones={tones} className="p-3 flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <WeatherEmblem glyph={glyph} tones={tones} />
        <div className="min-w-0">
          <div className="text-body-sm font-extrabold leading-tight">{title}</div>
          <div className="text-caption text-fg-secondary mt-0.5">{body}</div>
        </div>
      </div>
      {action}
    </WeatherSurface>
  )
}

/** Mirrors the loaded layout (both columns) so the page does not jump when data arrives. */
function LoadingCard({ city, expandable }: { city: string; expandable: boolean }) {
  const message = city ? `${city} · 正在同步天气…` : '正在获取今日天气…'

  return (
    <WeatherSurface
      tones={LOADING_TONES}
      className="weather-shimmer p-3"
      role="status"
      aria-live="polite"
      aria-label="正在加载今日天气"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <WeatherEmblem glyph="partly_cloudy_day" tones={LOADING_TONES} className="opacity-50" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0 text-caption font-bold text-fg-secondary">
              <Loader2 size={12} strokeWidth={2.4} className="animate-spin text-accent-fg shrink-0" aria-hidden="true" />
              <span className="truncate">{message}</span>
            </div>
            <div className="flex items-center gap-2 mt-1.5" aria-hidden="true">
              <Skeleton className="h-[24px] w-[76px] rounded-sm" />
              <span className="inline-block h-[24px] w-[42px] rounded-[5px] -rotate-4 border-[1.5px] border-line skeleton" />
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0" aria-hidden="true">
          <div className="flex flex-col items-end gap-1.5">
            <Skeleton className="h-[23px] w-[72px] rounded-sm" />
            <Skeleton className="h-[18px] w-[48px] rounded-[5px]" />
          </div>
          {expandable && (
            <ChevronDown size={15} strokeWidth={2.6} className="text-fg-tertiary opacity-40 shrink-0" />
          )}
        </div>
      </div>
    </WeatherSurface>
  )
}
