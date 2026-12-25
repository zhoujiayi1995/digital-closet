import { useId, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronDown, Droplets, Loader2, MapPin, RefreshCw, Sun, Thermometer, Wind } from 'lucide-react'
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
  variant?: 'default' | 'compact'
  defaultExpanded?: boolean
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
  variant = 'default',
  defaultExpanded = false,
  onRetry,
  onOpenCityPicker,
}: WeatherCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const detailsId = useId()
  const isCompact = variant === 'compact'
  const displayCity = data?.location?.name || cityName || ''

  if (!hasCity && !isLoading && !data) {
    return (
      <StatusCard
        glyph="locate"
        tones={SETUP_TONES}
        compact={isCompact}
        title="开启实时温度穿衣参考"
        body={isCompact ? '设置常驻城市后按今日体感推荐搭配' : '设置常驻城市，自动匹配穿衣温度带'}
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
    return <LoadingCard compact={isCompact} city={displayCity} />
  }

  if (isError || !data) {
    return (
      <StatusCard
        glyph="alert"
        tones={ERROR_TONES}
        compact={isCompact}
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
  const liveTemp = data.current?.temperature
  const headline = data.advice?.headline || ''
  const badges = buildWeatherBadges(data)

  if (isCompact) {
    return (
      <WeatherSurface tones={tones} className="p-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <WeatherEmblem glyph={glyph} tones={tones} size="sm" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-caption font-bold text-fg-secondary">
              <span className="text-fg truncate">{displayCity || '当前城市'}</span>
              {weatherText && <span className="shrink-0">· {weatherText}</span>}
              {isFetching && <Loader2 size={11} className="animate-spin text-accent-fg shrink-0" aria-hidden="true" />}
            </div>
            <div className="flex items-center gap-2.5 mt-1 flex-wrap">
              <TempRange min={minApparent} max={maxApparent} className="text-[22px]" />
              <BandSticker band={band} text={bandText} />
            </div>
          </div>
        </div>
        <div className="flex flex-col items-end gap-1.5 shrink-0">
          {headline && <SprayHeadline text={headline} />}
          {badges[0] && <WeatherTag badge={badges[0]} />}
        </div>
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
        className="w-full p-3.5 text-left rounded-[inherit]"
      >
        <div className="flex items-center justify-between gap-3 mb-2">
          <div className="flex items-center gap-1.5 min-w-0 text-caption font-bold text-fg-secondary">
            <MapPin size={13} strokeWidth={2.5} className="weather-ink-b shrink-0" aria-hidden="true" />
            <span className="text-fg truncate">{displayCity || '当前城市'}</span>
            {weatherText && <span className="shrink-0">· {weatherText}</span>}
            {typeof liveTemp === 'number' && (
              <span className="font-mono text-[11px] tabular shrink-0">· {Math.round(liveTemp)}°</span>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <BandSticker band={band} text={bandText} />
            <span className="weather-toggle">
              <ChevronDown
                size={16}
                strokeWidth={2.8}
                className={`transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3.5">
          <WeatherEmblem glyph={glyph} tones={tones} />

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <TempRange min={minApparent} max={maxApparent} className="text-[clamp(28px,8.8vw,34px)]" />
              <span className="text-[11px] font-bold text-fg-secondary">体感</span>
              {isFetching && (
                <Loader2 size={12} strokeWidth={2.4} className="animate-spin text-accent-fg" aria-hidden="true" />
              )}
            </div>

            <div className="flex items-center gap-x-2.5 gap-y-1.5 mt-2 flex-wrap">
              {headline && <SprayHeadline text={headline} />}
              {badges.map((badge) => (
                <WeatherTag key={badge.key} badge={badge} />
              ))}
            </div>
          </div>
        </div>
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
            <div className="px-3.5 pb-3.5 pt-1 space-y-3.5">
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

function TempRange({ min, max, className = '' }: { min: string; max: string; className?: string }) {
  return (
    <span className={`weather-temp ${className}`}>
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
  compact,
  title,
  body,
  action,
}: {
  glyph: WeatherGlyph
  tones: WeatherTones
  compact: boolean
  title: string
  body: string
  action: ReactNode
}) {
  return (
    <WeatherSurface tones={tones} className={`${compact ? 'p-3' : 'p-3.5'} flex items-center justify-between gap-3`}>
      <div className="flex items-center gap-3 min-w-0">
        <WeatherEmblem glyph={glyph} tones={tones} size="sm" />
        <div className="min-w-0">
          <div className="text-body-sm font-extrabold leading-tight">{title}</div>
          <div className="text-caption text-fg-secondary mt-0.5">{body}</div>
        </div>
      </div>
      {action}
    </WeatherSurface>
  )
}

/** Mirrors the loaded layout so the page does not jump when data arrives. */
function LoadingCard({ compact, city }: { compact: boolean; city: string }) {
  const message = city ? `${city} · 正在同步天气…` : '正在获取今日天气…'
  const status = (
    <div className="flex items-center gap-1.5 min-w-0 text-caption font-bold text-fg-secondary">
      <Loader2 size={13} strokeWidth={2.4} className="animate-spin text-accent-fg shrink-0" aria-hidden="true" />
      <span className="truncate">{message}</span>
    </div>
  )

  return (
    <WeatherSurface
      tones={LOADING_TONES}
      className={`weather-shimmer ${compact ? 'p-3' : 'p-3.5'}`}
      role="status"
      aria-live="polite"
      aria-label="正在加载今日天气"
    >
      {!compact && (
        <div className="flex items-center justify-between gap-3 mb-2 min-h-[28px]">
          {status}
          <Skeleton className="h-[24px] w-[52px] -rotate-3 shrink-0" />
        </div>
      )}
      <div className={`flex items-center ${compact ? 'gap-2.5' : 'gap-3.5'}`}>
        <WeatherEmblem
          glyph="partly_cloudy_day"
          tones={LOADING_TONES}
          size={compact ? 'sm' : 'md'}
          className="opacity-50"
        />
        <div className="min-w-0 flex-1">
          {compact && status}
          <Skeleton className={compact ? 'h-[28px] w-[112px] mt-1' : 'h-[34px] w-[148px]'} />
          {!compact && <Skeleton className="h-[23px] w-[104px] mt-2" />}
        </div>
      </div>
    </WeatherSurface>
  )
}
