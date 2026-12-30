import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  addMonths,
  addYears,
  eachDayOfInterval,
  endOfMonth,
  format,
  isAfter,
  isSameDay,
  isValid,
  parse,
  startOfDay,
  startOfMonth,
} from 'date-fns'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { useViewportMode } from '../../hooks/useViewportMode'
import { SPRING_SNAPPY } from '../../lib/motion'

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']
const FMT = 'yyyy-MM-dd'

export function datePickerPosition(
  field: Pick<DOMRect, 'top' | 'bottom' | 'right'>,
  panel: { width: number; height: number },
  viewport: { width: number; height: number; paddingTop: number; paddingBottom: number },
) {
  const gap = 8
  const above = field.top - gap - viewport.paddingTop
  const below = viewport.height - viewport.paddingBottom - field.bottom - gap
  const left = Math.max(12, Math.min(field.right - panel.width, viewport.width - panel.width - 12))
  return below < panel.height && above > below
    ? { left, bottom: viewport.height - field.top + gap, maxHeight: above }
    : { left, top: field.bottom + gap, maxHeight: below }
}

function parseValue(v?: string | null): Date | null {
  if (!v) return null
  const d = parse(v, FMT, new Date())
  return isValid(d) ? d : null
}

interface DatePickerProps {
  value: string
  onChange: (value: string) => void
  /** 最大可选日期 yyyy-MM-dd（默认不限制） */
  max?: string
  placeholder?: string
  ariaLabel?: string
  className?: string
}

/** 自定义日期选择器：替代浏览器原生 <input type="date"> 的灰色弹层，统一街头风样式 */
export function DatePicker({
  value,
  onChange,
  max,
  placeholder = '选择日期',
  ariaLabel = '选择日期',
  className = '',
}: DatePickerProps) {
  const [open, setOpen] = useState(false)
  const { isWide } = useViewportMode()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<ReturnType<typeof datePickerPosition>>()
  const [mode, setMode] = useState<'days' | 'months'>('days')
  const selected = parseValue(value)
  const maxDate = parseValue(max)
  const today = startOfDay(new Date())
  const [view, setView] = useState<Date>(() => startOfMonth(selected ?? today))

  useLayoutEffect(() => {
    const trigger = triggerRef.current
    const panel = panelRef.current
    const overlay = panel?.parentElement
    if (!open || !isWide || !trigger || !panel || !overlay) return

    const update = () => {
      const field = trigger.getBoundingClientRect()
      if (field.bottom <= 0 || field.top >= overlay.clientHeight) {
        setOpen(false)
        return
      }
      const style = getComputedStyle(overlay)
      // Measure the full calendar even when a previous placement limited its height.
      const height = panel.scrollHeight + panel.offsetHeight - panel.clientHeight
      setPosition(datePickerPosition(field, { width: panel.offsetWidth, height }, {
        width: overlay.clientWidth,
        height: overlay.clientHeight,
        paddingTop: parseFloat(style.paddingTop),
        paddingBottom: parseFloat(style.paddingBottom),
      }))
    }

    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update)
    }
  }, [open, isWide, mode, view])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  function openPicker() {
    setView(startOfMonth(parseValue(value) ?? today))
    setMode('days')
    setOpen(true)
  }

  function pick(d: Date) {
    onChange(format(d, FMT))
    setOpen(false)
  }

  const isDisabled = (d: Date) => Boolean(maxDate && isAfter(d, maxDate))

  const cells = useMemo(() => {
    const first = startOfMonth(view)
    const days = eachDayOfInterval({ start: first, end: endOfMonth(view) })
    return [...Array<null>(first.getDay()).fill(null), ...days]
  }, [view])

  const nextDisabled = Boolean(maxDate && isAfter(startOfMonth(addMonths(view, 1)), maxDate))
  const nextYearDisabled = Boolean(maxDate && isAfter(startOfMonth(addYears(view, 1)), maxDate))
  const todayDisabled = isDisabled(today)

  const navBtn =
    'w-9 h-9 rounded-full flex items-center justify-center text-fg-secondary hover:text-fg hover:bg-sunken transition-colors disabled:opacity-25 disabled:pointer-events-none'

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={openPicker}
        className={`input flex items-center justify-between gap-2 text-left ${className}`}
      >
        <span className={selected ? '' : 'text-fg-tertiary'}>
          {selected ? format(selected, 'yyyy年M月d日') : placeholder}
        </span>
        <CalendarDays size={16} strokeWidth={2} className="text-fg-tertiary shrink-0" aria-hidden />
      </button>

      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              key="date-picker"
              className="fixed inset-0 z-[70] bg-black/60 md:bg-black/20 flex items-end justify-center p-3 pt-[max(12px,env(safe-area-inset-top))] pb-[max(12px,env(safe-area-inset-bottom))]"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setOpen(false)}
            >
              <motion.div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-label={ariaLabel}
                className="md:absolute w-full max-w-[400px] max-h-full overflow-y-auto no-scrollbar overscroll-contain overlay-surface rounded-[28px] p-4"
                style={isWide ? position : undefined}
                initial={{ y: isWide ? 0 : 40, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: isWide ? 0 : 40, opacity: 0 }}
                transition={SPRING_SNAPPY}
                onClick={(e) => e.stopPropagation()}
              >
                {/* 头部：月份切换 */}
                <div className="flex items-center justify-between mb-2">
                  <button
                    type="button"
                    onClick={() => setMode((m) => (m === 'days' ? 'months' : 'days'))}
                    aria-expanded={mode === 'months'}
                    className="inline-flex items-center gap-1 px-2.5 h-9 rounded-full font-extrabold text-body hover:bg-sunken transition-colors"
                  >
                    {mode === 'days' ? `${view.getFullYear()}年${view.getMonth() + 1}月` : `${view.getFullYear()}年`}
                    <ChevronDown
                      size={16}
                      strokeWidth={2.4}
                      className={`text-fg-tertiary transition-transform ${mode === 'months' ? 'rotate-180' : ''}`}
                    />
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label={mode === 'days' ? '上个月' : '上一年'}
                      className={navBtn}
                      onClick={() => setView((v) => (mode === 'days' ? addMonths(v, -1) : addYears(v, -1)))}
                    >
                      <ChevronLeft size={18} strokeWidth={2.2} />
                    </button>
                    <button
                      type="button"
                      aria-label={mode === 'days' ? '下个月' : '下一年'}
                      className={navBtn}
                      disabled={mode === 'days' ? nextDisabled : nextYearDisabled}
                      onClick={() => setView((v) => (mode === 'days' ? addMonths(v, 1) : addYears(v, 1)))}
                    >
                      <ChevronRight size={18} strokeWidth={2.2} />
                    </button>
                  </div>
                </div>

                {mode === 'days' ? (
                  <>
                    <div className="grid grid-cols-7 mb-1">
                      {WEEKDAYS.map((w) => (
                        <div key={w} className="h-8 flex items-center justify-center text-[12px] font-bold text-fg-tertiary">
                          {w}
                        </div>
                      ))}
                    </div>
                    <div className="grid grid-cols-7 gap-y-1">
                      {cells.map((d, i) => {
                        if (!d) return <div key={`e${i}`} />
                        const isSel = selected ? isSameDay(d, selected) : false
                        const isToday = isSameDay(d, today)
                        const disabled = isDisabled(d)
                        return (
                          <div key={d.toISOString()} className="flex items-center justify-center">
                            <button
                              type="button"
                              disabled={disabled}
                              aria-pressed={isSel}
                              aria-current={isToday ? 'date' : undefined}
                              onClick={() => pick(d)}
                              className={`w-10 h-10 rounded-full text-body-sm tabular font-semibold transition-colors disabled:opacity-25 disabled:pointer-events-none ${
                                isSel
                                  ? 'bg-accent text-[#0b0c0f] font-extrabold border-2 border-[#0b0c0f] shadow-[2px_2px_0_#000]'
                                  : isToday
                                    ? 'border-[1.5px] border-accent-fg text-accent-fg hover:bg-sunken'
                                    : 'hover:bg-sunken'
                              }`}
                            >
                              {d.getDate()}
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  </>
                ) : (
                  <div className="grid grid-cols-4 gap-2 py-1">
                    {Array.from({ length: 12 }, (_, m) => {
                      const monthStart = new Date(view.getFullYear(), m, 1)
                      const disabled = Boolean(maxDate && isAfter(monthStart, maxDate))
                      const isSel = selected
                        ? selected.getFullYear() === view.getFullYear() && selected.getMonth() === m
                        : false
                      return (
                        <button
                          key={m}
                          type="button"
                          disabled={disabled}
                          onClick={() => {
                            setView(monthStart)
                            setMode('days')
                          }}
                          className={`h-11 rounded-full text-body-sm font-bold transition-colors disabled:opacity-25 disabled:pointer-events-none ${
                            isSel
                              ? 'bg-accent text-[#0b0c0f] border-2 border-[#0b0c0f]'
                              : 'bg-sunken border border-line-strong hover:border-accent-fg'
                          }`}
                        >
                          {m + 1}月
                        </button>
                      )
                    })}
                  </div>
                )}

                {/* 底部操作 */}
                <div className="flex items-center justify-between mt-3 pt-3 border-t border-line">
                  <button
                    type="button"
                    className="px-3 h-9 rounded-full text-caption font-bold text-fg-tertiary hover:text-fg transition-colors"
                    onClick={() => {
                      onChange('')
                      setOpen(false)
                    }}
                  >
                    清除
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="px-3 h-9 rounded-full text-caption font-bold text-fg-secondary hover:text-fg transition-colors"
                      onClick={() => setOpen(false)}
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={todayDisabled}
                      className="btn-ghost min-h-[36px] px-4 rounded-full text-caption"
                      onClick={() => pick(today)}
                    >
                      今天
                    </button>
                  </div>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  )
}
