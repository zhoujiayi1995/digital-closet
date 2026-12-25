import { useEffect, useState } from 'react'
import { Loader2, Sparkles } from 'lucide-react'
import { motion } from 'framer-motion'
import { SPRING_SNAPPY } from '../../lib/motion'

export function useElapsedSeconds(active: boolean, sinceIso?: string | null) {
  const [seconds, setSeconds] = useState(0)

  useEffect(() => {
    if (!active) {
      setSeconds(0)
      return
    }
    const baseMs = sinceIso ? Date.parse(sinceIso) : Date.now()
    const startMs = Number.isFinite(baseMs) ? baseMs : Date.now()

    const update = () => {
      setSeconds(Math.max(0, Math.floor((Date.now() - startMs) / 1000)))
    }
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [active, sinceIso])

  return seconds
}

export function AiSpinner({
  size = 15,
  className = '',
}: {
  size?: number
  className?: string
}) {
  return <Loader2 size={size} strokeWidth={2.4} className={`animate-spin shrink-0 ${className}`} aria-hidden />
}

export function AiEqualizer({ tone = 'acid' }: { tone?: 'acid' | 'violet' }) {
  const bg = tone === 'violet' ? 'bg-accent-violet' : 'bg-accent'
  return (
    <span className="inline-flex items-end gap-[2.5px] h-3.5 shrink-0" aria-hidden>
      <span className={`ai-eq-bar h-3.5 ${bg}`} style={{ animationDelay: '0ms' }} />
      <span className={`ai-eq-bar h-3.5 ${bg}`} style={{ animationDelay: '180ms' }} />
      <span className={`ai-eq-bar h-3.5 ${bg}`} style={{ animationDelay: '360ms' }} />
    </span>
  )
}

export function AiImageScanOverlay({
  label,
  sublabel,
  progress,
  compact = false,
  tone = 'acid',
}: {
  label: string
  sublabel?: string
  progress?: number
  compact?: boolean
  tone?: 'acid' | 'violet'
}) {
  const pct = typeof progress === 'number' && progress > 0 ? Math.min(98, Math.max(8, progress)) : null
  const badgeClass = tone === 'violet' ? 'sticker-badge-violet' : 'sticker-badge-acid'
  const barBg = tone === 'violet' ? 'bg-accent-violet' : 'bg-accent'

  return (
    <div
      role="status"
      aria-live="polite"
      className="absolute inset-0 z-10 overflow-hidden bg-[#0b0c0f]/58 backdrop-blur-[1.5px] flex flex-col items-center justify-center p-2.5 text-center select-none"
    >
      {/* Sweeping neon laser scanline */}
      <div className="ai-scan-beam" aria-hidden />

      {/* Viewfinder corner marks */}
      {!compact && (
        <>
          <span className="absolute top-2.5 left-2.5 w-3.5 h-3.5 border-t-2 border-l-2 border-accent" aria-hidden />
          <span className="absolute top-2.5 right-2.5 w-3.5 h-3.5 border-t-2 border-r-2 border-accent" aria-hidden />
          <span className="absolute bottom-2.5 left-2.5 w-3.5 h-3.5 border-b-2 border-l-2 border-accent" aria-hidden />
          <span className="absolute bottom-2.5 right-2.5 w-3.5 h-3.5 border-b-2 border-r-2 border-accent" aria-hidden />
        </>
      )}

      <div className="relative z-10 flex flex-col items-center gap-1.5 max-w-full">
        <span className={`sticker-badge ${badgeClass} ${compact ? 'text-[10px] px-2 py-0.5' : ''}`}>
          <AiSpinner size={compact ? 11 : 13} />
          <span className="truncate">{label}</span>
        </span>
        {sublabel && !compact && (
          <span className="px-2 py-0.5 rounded bg-[#0b0c0f]/80 text-[#f6f7f2] font-mono text-[10px] font-bold">
            {sublabel}
          </span>
        )}
      </div>

      {/* Bottom slim progress track */}
      <div className="absolute inset-x-2.5 bottom-2.5 h-1.5 rounded-full bg-white/20 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-500 ai-progress-indeterminate ${barBg}`}
          style={{ width: `${pct ?? 42}%` }}
        />
      </div>
    </div>
  )
}

export function AiStageBanner({
  title,
  subtitle,
  progress,
  elapsedSec,
  tone = 'acid',
  badge,
}: {
  title: string
  subtitle?: string
  progress?: number
  elapsedSec?: number
  tone?: 'acid' | 'violet'
  badge?: string
}) {
  const borderCls = tone === 'violet' ? 'border-accent-violet' : 'border-accent'
  const fillCls = tone === 'violet' ? 'bg-accent-violet' : 'bg-accent'
  const pct = typeof progress === 'number' && progress > 0 ? Math.min(98, Math.max(8, progress)) : null

  return (
    <motion.div
      role="status"
      aria-live="polite"
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={SPRING_SNAPPY}
      className={`rounded-xl bg-elevated border-2 ${borderCls} shadow-hard-sm p-3 space-y-2`}
    >
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <AiEqualizer tone={tone} />
          <div className="min-w-0">
            <div className="text-caption font-extrabold text-fg truncate">{title}</div>
            {subtitle && <div className="text-[11px] text-fg-secondary truncate mt-0.5">{subtitle}</div>}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {badge && (
            <span className={`sticker-badge ${tone === 'violet' ? 'sticker-badge-violet' : 'sticker-badge-acid'}`}>
              {badge}
            </span>
          )}
          {typeof elapsedSec === 'number' && elapsedSec > 0 && (
            <span className="font-mono text-[11px] font-bold text-fg-tertiary tabular">{elapsedSec}s</span>
          )}
        </div>
      </div>

      <div className="h-1.5 rounded-full bg-sunken overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-500 ai-progress-indeterminate ${fillCls}`}
          style={{ width: `${pct ?? 35}%` }}
        />
      </div>
    </motion.div>
  )
}

const STYLING_STEPS = [
  { minProgress: 0, label: '整理衣橱单品与天气温差' },
  { minProgress: 25, label: 'AI 顾问正在组合配色与层次' },
  { minProgress: 58, label: '校验部位完整度与风格偏好' },
  { minProgress: 85, label: '撰写推荐理由并写入方案' },
]

export function AiStylingLoadingStage({
  progress,
  status,
  queuePosition,
  startedAt,
}: {
  progress?: number
  status?: string
  queuePosition?: number
  startedAt?: string | null
}) {
  const elapsed = useElapsedSeconds(true, startedAt)
  const effectiveProgress = Math.max(progress || 0, Math.min(82, 12 + elapsed * 4))

  let activeStepIdx = 0
  for (let i = STYLING_STEPS.length - 1; i >= 0; i--) {
    if (effectiveProgress >= STYLING_STEPS[i].minProgress) {
      activeStepIdx = i
      break
    }
  }

  const stageTitle =
    status === 'queued' && (queuePosition || 0) > 0
      ? `前方还有 ${queuePosition} 个任务，正在排队中...`
      : STYLING_STEPS[activeStepIdx].label

  return (
    <div className="space-y-4" role="status" aria-live="polite">
      <div className="sticker-card border-accent-violet p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-accent-violet text-accent-violet-ink border-2 border-[#0b0c0f] shadow-[2px_2px_0_#000] flex items-center justify-center shrink-0">
              <AiSpinner size={16} />
            </span>
            <div className="min-w-0">
              <div className="text-body-sm font-extrabold text-fg truncate">{stageTitle}</div>
              <div className="text-[11px] text-fg-tertiary mt-0.5">
                后台异步生成中，切去其他页面也不会中断
              </div>
            </div>
          </div>
          <span className="sticker-badge sticker-badge-violet tabular shrink-0">
            {elapsed > 0 ? `${elapsed}s` : 'AI'}
          </span>
        </div>

        {/* Progress track */}
        <div className="h-2 rounded-full bg-sunken border border-line-strong overflow-hidden">
          <div
            className="h-full rounded-full bg-accent-violet ai-progress-indeterminate transition-all duration-500"
            style={{ width: `${Math.max(12, Math.min(96, effectiveProgress))}%` }}
          />
        </div>

        {/* Step dots */}
        <div className="grid grid-cols-4 gap-1.5 pt-0.5">
          {STYLING_STEPS.map((st, idx) => {
            const done = idx < activeStepIdx
            const current = idx === activeStepIdx
            return (
              <div key={st.label} className="space-y-1">
                <div
                  className={`h-1 rounded-full transition-colors ${
                    done ? 'bg-accent' : current ? 'bg-accent-violet animate-pulse' : 'bg-sunken'
                  }`}
                />
                <div
                  className={`text-[10px] font-bold truncate ${
                    current ? 'text-fg' : done ? 'text-accent-fg' : 'text-fg-tertiary'
                  }`}
                >
                  {['召回', '搭配', '校验', '收尾'][idx]}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* 3 shimmering outfit skeleton cards */}
      {[0, 1, 2].map((idx) => (
        <div key={idx} className="sticker-card p-4 space-y-3 ai-shimmer">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2 flex-1">
              <div className="h-5 w-32 rounded-md bg-sunken" />
              <div className="h-3.5 w-full rounded bg-sunken" />
              <div className="h-3.5 w-3/4 rounded bg-sunken" />
            </div>
            <div className="flex gap-1.5 shrink-0">
              <div className="w-8 h-8 rounded-md bg-sunken" />
              <div className="w-8 h-8 rounded-md bg-sunken" />
            </div>
          </div>

          <div className="flex gap-2.5 overflow-hidden">
            {[0, 1, 2, 3].map((slotIdx) => (
              <div key={slotIdx} className="w-[76px] shrink-0 space-y-1.5">
                <div className="aspect-[3/4] rounded-sm bg-sunken border border-line" />
                <div className="h-2.5 w-14 rounded bg-sunken" />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-2 pt-1">
            <div className="h-10 rounded-md bg-sunken" />
            <div className="h-10 rounded-md bg-sunken" />
            <div className="h-10 rounded-md bg-sunken" />
          </div>
        </div>
      ))}
    </div>
  )
}

export function AiRenderPreviewStage({
  mode,
  usedPortrait = false,
  progress,
  status,
  queuePosition,
  startedAt,
}: {
  mode: 'flatlay' | 'model'
  usedPortrait?: boolean
  progress?: number
  status?: string
  queuePosition?: number
  startedAt?: string | null
}) {
  const elapsed = useElapsedSeconds(true, startedAt)
  const effectiveProgress = Math.max(progress || 0, Math.min(88, 10 + Math.floor(elapsed * 2.2)))

  let stageLabel =
    mode === 'model'
      ? usedPortrait
        ? 'AI 正在结合你的肖像与身形生成上身大片'
        : 'AI 正在生成模特上身大片'
      : 'AI 正在棚拍杂志平铺图'
  if (status === 'queued' && (queuePosition || 0) > 0) {
    stageLabel = `生图排队中（前方 ${queuePosition} 个任务）`
  } else if (effectiveProgress < 25) {
    stageLabel = usedPortrait && mode === 'model' ? '整理个人肖像与搭配参考单品...' : '整理画布中的参考单品图片...'
  } else if (effectiveProgress >= 80) {
    stageLabel = '生成高清预览与画册封面...'
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="relative aspect-[3/4] w-full rounded-xl overflow-hidden border-2 border-accent-violet bg-sunken shadow-hard flex flex-col items-center justify-center p-5 text-center"
    >
      {/* Subtle grid + scan beam */}
      <div className="absolute inset-0 bg-grid-mat opacity-40" aria-hidden />
      <div className="ai-scan-beam" aria-hidden />

      {/* Studio viewfinder corners */}
      <span className="absolute top-3 left-3 w-4 h-4 border-t-2 border-l-2 border-accent" aria-hidden />
      <span className="absolute top-3 right-3 w-4 h-4 border-t-2 border-r-2 border-accent" aria-hidden />
      <span className="absolute bottom-3 left-3 w-4 h-4 border-b-2 border-l-2 border-accent" aria-hidden />
      <span className="absolute bottom-3 right-3 w-4 h-4 border-b-2 border-r-2 border-accent" aria-hidden />

      <div className="relative z-10 flex flex-col items-center gap-3 max-w-[260px]">
        <div className="flex items-center gap-1.5">
          <span className="sticker-badge sticker-badge-violet">
            <Sparkles size={11} strokeWidth={2.3} />
            {mode === 'model' ? 'MODEL STUDIO' : 'FLATLAY STUDIO'}
          </span>
          {elapsed > 0 && (
            <span className="sticker-badge sticker-badge-dark tabular">{elapsed}s</span>
          )}
        </div>

        <div className="w-12 h-12 rounded-2xl bg-elevated border-2 border-line-hard shadow-hard-sm flex items-center justify-center text-accent-violet">
          <AiSpinner size={24} />
        </div>

        <div className="space-y-1">
          <div className="text-body-sm font-extrabold text-fg">{stageLabel}</div>
          <p className="text-[11px] text-fg-secondary">
            约需 15~40 秒 · 关闭弹窗后仍会在后台继续渲染
          </p>
        </div>

        <div className="w-full h-2 rounded-full bg-elevated border border-line-strong overflow-hidden">
          <div
            className="h-full rounded-full bg-accent-violet ai-progress-indeterminate transition-all duration-500"
            style={{ width: `${Math.max(12, Math.min(95, effectiveProgress))}%` }}
          />
        </div>
      </div>
    </div>
  )
}
