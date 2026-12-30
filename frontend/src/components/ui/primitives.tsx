import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { AnimatePresence, motion } from 'framer-motion'
import { SPRING_SNAPPY } from '../../lib/motion'
import { resolveGraffitiVariant, type GraffitiPlateDensity } from '../../lib/graffitiPlate'
import { GarmentGraffitiBackdrop } from './GarmentGraffitiBackdrop'

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

export function SectionHead({
  en,
  zh,
  extra,
  size = 'display',
}: {
  en?: string
  zh: string
  extra?: React.ReactNode
  size?: 'display' | 'h1'
}) {
  return (
    <header className="mb-5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 flex items-baseline gap-2.5 flex-wrap">
          <h1 className={`display-title break-words ${size === 'display' ? 'text-display' : 'text-h1'}`}>{zh}</h1>
          {en && <span className="label text-fg-tertiary">{en}</span>}
        </div>
        {extra && <div className="shrink-0">{extra}</div>}
      </div>
    </header>
  )
}

function BlockHeader({ en, zh, extra }: { en?: string; zh?: string; extra?: React.ReactNode }) {
  if (!en && !zh && !extra) return null
  return (
    <header className="mb-3.5 flex items-center justify-between gap-3">
      <div className="min-w-0 flex items-baseline gap-2 flex-wrap">
        {zh && <h2 className="display-title text-h2">{zh}</h2>}
        {en && <span className="label">{en}</span>}
      </div>
      {extra && <div className="shrink-0">{extra}</div>}
    </header>
  )
}

export function Section({
  en,
  zh,
  extra,
  children,
  className = '',
}: {
  en?: string
  zh?: string
  extra?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <section className={className}>
      <BlockHeader en={en} zh={zh} extra={extra} />
      {children}
    </section>
  )
}

export function Panel({
  en,
  zh,
  extra,
  children,
  className = '',
}: {
  en?: string
  zh?: string
  extra?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <section className={`panel ${className}`}>
      <BlockHeader en={en} zh={zh} extra={extra} />
      {children}
    </section>
  )
}

export function EmptyState({
  title,
  body,
  action,
  onAction,
  quiet = false,
}: {
  title: string
  body: string
  action: string
  onAction: () => void
  /** Set when the page already shows a primary button elsewhere. */
  quiet?: boolean
}) {
  return (
    <div className="sticker-card px-6 py-10 text-center">
      <div className="inline-block sticker-badge sticker-badge-acid -rotate-2 mb-4">EMPTY</div>
      <h2 className="display-title text-h2 mb-2">{title}</h2>
      <p className="text-fg-secondary text-body-sm mb-6">{body}</p>
      <button type="button" className={quiet ? 'btn-ghost' : 'btn-primary'} onClick={onAction}>
        {action}
      </button>
    </div>
  )
}

export function ItemThumb({
  src,
  alt,
  className = '',
  flat = false,
  borderless = false,
  fit = 'contain',
  graffitiSeed,
  graffitiDensity = 'card',
  priority = false,
}: {
  src?: string
  alt: string
  className?: string
  flat?: boolean
  borderless?: boolean
  fit?: 'contain' | 'cover'
  graffitiSeed?: string
  graffitiDensity?: GraffitiPlateDensity
  priority?: boolean
}) {
  const imgRef = useRef<HTMLImageElement | null>(null)
  const [loaded, setLoaded] = useState(false)
  const frameClass = borderless
    ? ''
    : flat
      ? 'border border-line-hard rounded-sm'
      : 'border-2 border-line-hard rounded-lg'
  const isCover = fit === 'cover'
  const graffitiVariant = !isCover && graffitiSeed ? resolveGraffitiVariant(graffitiSeed) : null
  const surfaceClass = isCover
    ? 'bg-sunken'
    : graffitiVariant !== null
      ? 'garment-plate-graffiti'
      : 'garment-plate'
  const imgClass = isCover ? 'object-cover object-top' : 'object-contain garment-cutout-img'

  useIsomorphicLayoutEffect(() => {
    if (!src) {
      setLoaded(false)
      return
    }
    const el = imgRef.current
    if (el && el.complete && el.naturalWidth > 0) {
      setLoaded(true)
    } else {
      setLoaded(false)
    }
  }, [src])

  return (
    <div
      className={`relative isolate ${surfaceClass} overflow-hidden ${frameClass} ${className}`}
      data-graffiti-variant={graffitiVariant ?? undefined}
      data-graffiti-density={graffitiVariant !== null ? graffitiDensity : undefined}
    >
      {graffitiVariant !== null && (
        <GarmentGraffitiBackdrop variant={graffitiVariant} density={graffitiDensity} />
      )}
      {src ? (
        <>
          <img
            ref={imgRef}
            src={src}
            alt={alt}
            loading={priority ? 'eager' : 'lazy'}
            decoding="async"
            onLoad={() => setLoaded(true)}
            onError={() => setLoaded(true)}
            className={`relative z-[1] w-full h-full ${imgClass} img-fade ${loaded ? 'is-loaded' : ''}`}
          />
          {!loaded && (
            <div
              aria-hidden="true"
              className="absolute inset-0 z-[2] pointer-events-none home-shimmer"
            />
          )}
        </>
      ) : (
        <div className="relative z-[1] w-full h-full min-h-[64px]" />
      )}
    </div>
  )
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} />
}

export function SkeletonGrid({ count, className = '' }: { count: number; className?: string }) {
  return (
    <div className={className}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i}>
          <Skeleton className="aspect-[3/4] rounded-md" />
          <Skeleton className="h-3 w-3/4 mt-2" />
        </div>
      ))}
    </div>
  )
}

export function SegmentedTabs<T extends string>({
  value,
  onChange,
  options,
  layoutId: _layoutId,
}: {
  value: T
  onChange: (v: T) => void
  options: { key: T; label: string }[]
  layoutId?: string
}) {
  const listRef = useRef<HTMLDivElement>(null)
  const btnRefs = useRef<(HTMLButtonElement | null)[]>([])
  const [pill, setPill] = useState<{ left: number; width: number; animate: boolean } | null>(null)
  const prevValueRef = useRef<T>(value)
  const optionsSig = options.map((o) => `${o.key}:${o.label}`).join('|')

  useLayoutEffect(() => {
    btnRefs.current.length = options.length

    const measure = (animate: boolean) => {
      const idx = options.findIndex((o) => o.key === value)
      if (idx < 0) {
        setPill(null)
        return
      }
      const btn = btnRefs.current[idx]
      if (!btn || btn.offsetWidth === 0) return
      const left = btn.offsetLeft
      const width = btn.offsetWidth
      setPill((prev) => {
        if (prev && prev.left === left && prev.width === width) return prev
        return { left, width, animate: animate && prev !== null }
      })
    }

    const valueChanged = prevValueRef.current !== value
    prevValueRef.current = value
    measure(valueChanged)

    const el = listRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => measure(false))
    ro.observe(el)
    for (let i = 0; i < options.length; i++) {
      const btn = btnRefs.current[i]
      if (btn) ro.observe(btn)
    }
    return () => ro.disconnect()
  }, [value, optionsSig])

  return (
    <div
      ref={listRef}
      className="relative inline-flex p-1 rounded-xl bg-sunken border-2 border-line-hard gap-1"
      role="tablist"
    >
      {pill && (
        <motion.span
          initial={false}
          animate={{ x: pill.left, width: pill.width }}
          transition={pill.animate ? SPRING_SNAPPY : { duration: 0 }}
          className="pointer-events-none absolute left-0 inset-y-1 rounded-lg bg-accent border border-[#0b0c0f] shadow-[1px_1px_0_#000]"
          aria-hidden
        />
      )}
      {options.map((o, idx) => {
        const on = o.key === value
        return (
          <button
            key={o.key}
            ref={(el) => {
              btnRefs.current[idx] = el
            }}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(o.key)}
            className={`relative z-10 min-h-[36px] px-4 rounded-lg text-body-sm font-bold whitespace-nowrap transition-colors ${
              on ? 'text-[#0b0c0f]' : 'text-fg-secondary hover:text-fg'
            }`}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

export interface MarqueeEntry {
  tag?: string
  text: string
}

export type MarqueeItem = string | MarqueeEntry

export function MarqueeTicker({
  items,
  decorative = false,
  className = '',
  ariaLabel = '今日天气与穿衣提醒',
}: {
  items: MarqueeItem[]
  decorative?: boolean
  className?: string
  ariaLabel?: string
}) {
  const normalized: MarqueeEntry[] = items
    .map((item) =>
      typeof item === 'string'
        ? { text: item.trim() }
        : { tag: item.tag?.trim() || undefined, text: item.text.trim() },
    )
    .filter((entry) => entry.text.length > 0)

  const itemsKey = normalized.map((entry) => `${entry.tag || ''}\0${entry.text}`).join('\n')
  const viewportRef = useRef<HTMLDivElement>(null)
  const cycleRef = useRef<HTMLDivElement>(null)
  const [repeatCount, setRepeatCount] = useState(2)
  const [durationSec, setDurationSec] = useState(24)

  useEffect(() => {
    if (!itemsKey) return
    const measure = () => {
      const vw = viewportRef.current?.clientWidth ?? 0
      const cw = cycleRef.current?.getBoundingClientRect().width ?? 0
      if (vw <= 0 || cw <= 0) return
      const needed = Math.max(1, Math.min(8, Math.ceil((vw + 24) / cw)))
      const nextDuration = Math.max(12, Math.round(((cw * needed) / 42) * 10) / 10)
      setRepeatCount((prev) => (prev === needed ? prev : needed))
      setDurationSec((prev) => (prev === nextDuration ? prev : nextDuration))
    }

    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    if (viewportRef.current) ro.observe(viewportRef.current)
    if (cycleRef.current) ro.observe(cycleRef.current)
    return () => ro.disconnect()
  }, [itemsKey])

  if (!normalized.length) return null

  return (
    <div
      role={decorative ? undefined : 'region'}
      aria-label={decorative ? undefined : ariaLabel}
      aria-hidden={decorative || undefined}
      className={`marquee-bar ${className}`.trim()}
    >
      <div ref={viewportRef} className="marquee-viewport">
        {[0, 1].map((dup) => (
          <div
            key={dup}
            className="marquee-track"
            data-marquee-dup={dup === 1 ? 'true' : undefined}
            aria-hidden={dup === 1 || undefined}
            style={{ '--marquee-duration': `${durationSec}s` } as CSSProperties}
          >
            {Array.from({ length: repeatCount }).map((_, rep) => (
              <div
                key={rep}
                ref={dup === 0 && rep === 0 ? cycleRef : undefined}
                className="marquee-cycle"
                data-marquee-cycle-dup={rep > 0 ? 'true' : undefined}
                aria-hidden={rep > 0 || undefined}
              >
                {normalized.map((item, idx) => (
                  <span key={idx} className="marquee-item">
                    {item.tag && <span className="marquee-tag">{item.tag}</span>}
                    <span className="marquee-text">{item.text}</span>
                    <span className="marquee-sep" aria-hidden="true">✦</span>
                  </span>
                ))}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

const BAND_VAR: Record<string, string> = {
  frigid: 'var(--band-frigid)',
  cold: 'var(--band-cold)',
  cool: 'var(--band-cool)',
  mild: 'var(--band-mild)',
  warm: 'var(--band-warm)',
  hot: 'var(--band-hot)',
  sweltering: 'var(--band-sweltering)',
}

export function bandColor(key?: string) {
  return (key && BAND_VAR[key]) || 'var(--fg-tertiary)'
}

export function SortSelect({
  value,
  onChange,
  options,
  ariaLabel,
  align = 'left',
}: {
  value: string
  onChange: (value: string) => void
  options: { key: string; label: string }[]
  ariaLabel: string
  align?: 'left' | 'right'
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const active = options.find((o) => o.key === value) || options[0]

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div ref={wrapRef} className="relative inline-flex">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 h-[34px] px-3 rounded-md border-[1.5px] bg-elevated text-caption font-bold whitespace-nowrap transition-colors ${
          open ? 'border-accent-fg text-fg' : 'border-line-strong text-fg-secondary hover:text-fg'
        }`}
      >
        <span>{active?.label}</span>
        <ChevronDown
          size={13}
          strokeWidth={2.2}
          className={`shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          aria-hidden
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="listbox"
            aria-label={ariaLabel}
            initial={{ opacity: 0, y: -4, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.96 }}
            transition={SPRING_SNAPPY}
            className={`absolute top-full mt-1.5 ${
              align === 'right' ? 'right-0' : 'left-0'
            } z-40 min-w-[120px] p-1 rounded-lg bg-elevated border-2 border-line-hard shadow-hard-sm`}
          >
            {options.map((o) => {
              const selected = o.key === value
              return (
                <button
                  key={o.key}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    onChange(o.key)
                    setOpen(false)
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md text-caption font-bold text-left whitespace-nowrap transition-colors ${
                    selected ? 'bg-accent text-[#0b0c0f]' : 'text-fg-secondary hover:bg-sunken hover:text-fg'
                  }`}
                >
                  <span>{o.label}</span>
                  {selected && <Check size={12} strokeWidth={2.8} aria-hidden />}
                </button>
              )
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
