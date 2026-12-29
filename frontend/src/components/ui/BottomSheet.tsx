import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { animate, motion, useMotionValue, useReducedMotion, useTransform, type PanInfo } from 'framer-motion'
import { useVisibleViewport } from '../../hooks/useVisibleViewport'
import { SPRING_SHEET } from '../../lib/motion'
import { sheetLayers } from '../../lib/sheetLayer'
import {
  autoSheetMaxHeight,
  dragAutoSheet,
  dragSheet,
  settleAutoSheet,
  settleSheet,
  sheetMetrics,
  type SheetSnap,
} from '../../lib/sheetSnap'

/** Clears the top border and hard shadow once the sheet is off screen. */
const OFFSCREEN_GAP = 16

export type BottomSheetSizing = 'auto' | 'snap'

export interface SheetDragProps {
  onPanStart: () => void
  onPan: (event: PointerEvent, info: PanInfo) => void
  onPanEnd: (event: PointerEvent, info: PanInfo) => void
  onClickCapture: (event: MouseEvent) => void
}

export interface BottomSheetRenderProps {
  drag: SheetDragProps
  expanded: boolean
  setExpanded: (expanded: boolean) => void
}

export interface BottomSheetProps {
  open: boolean
  onClose: () => void
  ariaLabel?: string
  ariaLabelledBy?: string
  /**
   * 'auto' sizes the sheet to its content up to ~86% of viewport height (downward drag to close).
   * 'snap' uses half/full snap heights with drag-to-expand (used by AdvisorSheet).
   */
  sizing?: BottomSheetSizing
  /** Keep content mounted after first open (e.g. advisor chat preserving drafts/streams). */
  keepMounted?: boolean
  /** Tailwind z-index utility class for the sheet backdrop container. */
  zClassName?: string
  /** Initial resting height when opening (only applies to sizing="snap"). */
  initialSnap?: SheetSnap
  /** Close on Escape when this sheet is the topmost active sheet. */
  closeOnEscape?: boolean
  /** Visual surface accent for the sheet frame. */
  tone?: 'default' | 'violet'
  /** Hide the built-in top grab bar when the child header integrates its own handle. */
  hideHandle?: boolean
  children: (controls: BottomSheetRenderProps) => ReactNode
}

export function BottomSheet({
  open,
  keepMounted = false,
  ...rest
}: BottomSheetProps) {
  const [everOpened, setEverOpened] = useState(open)
  const [mounted, setMounted] = useState(open)

  if (open && !everOpened) setEverOpened(true)
  if (open && !mounted) setMounted(true)

  const shouldRender = keepMounted ? everOpened : mounted
  if (!shouldRender) return null

  return createPortal(
    <SheetBody
      open={open}
      keepMounted={keepMounted}
      onExited={() => setMounted(false)}
      {...rest}
    />,
    document.body,
  )
}

interface SheetBodyProps extends Omit<BottomSheetProps, 'keepMounted'> {
  keepMounted: boolean
  onExited: () => void
}

function SheetBody({
  open,
  onClose,
  ariaLabel,
  ariaLabelledBy,
  sizing = 'auto',
  keepMounted,
  zClassName = 'z-50',
  initialSnap = 'half',
  closeOnEscape = true,
  tone = 'default',
  hideHandle = false,
  onExited,
  children,
}: SheetBodyProps) {
  const reduceMotion = useReducedMotion()
  const viewport = useVisibleViewport(open)
  const metrics = useMemo(() => sheetMetrics(viewport.height), [viewport.height])
  const autoMaxHeight = useMemo(() => autoSheetMaxHeight(viewport.height), [viewport.height])
  const [snap, setSnap] = useState<SheetSnap>(initialSnap)
  const [shown, setShown] = useState(open)
  if (open && !shown) setShown(true)

  const height = useMotionValue(metrics[initialSnap])
  const y = useMotionValue((sizing === 'auto' ? autoMaxHeight : metrics[initialSnap]) + OFFSCREEN_GAP)
  const sheetRef = useRef<HTMLDivElement>(null)
  const scrimOpacity = useTransform(y, (v) => {
    const h =
      sizing === 'auto'
        ? Math.max(1, sheetRef.current?.offsetHeight || autoMaxHeight)
        : Math.max(1, Math.min(height.get(), sheetRef.current?.offsetHeight || height.get()))
    return Math.min(1, Math.max(0, 1 - v / h))
  })

  const openRef = useRef(open)
  openRef.current = open
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const onExitedRef = useRef(onExited)
  onExitedRef.current = onExited
  const dragStart = useRef(0)
  const panning = useRef(false)

  function restSnap(at: SheetSnap) {
    if (reduceMotion) {
      height.set(metrics[at])
      y.set(0)
      return
    }
    animate(height, metrics[at], SPRING_SHEET)
    animate(y, 0, SPRING_SHEET)
  }

  function finishClose() {
    setShown(false)
    setSnap(initialSnap)
    if (!keepMounted) onExitedRef.current()
  }

  // Snap-sized sheet animation (AdvisorSheet)
  useEffect(() => {
    if (sizing !== 'snap') return
    if (open) {
      restSnap(snap)
      return
    }
    if (!shown) {
      height.set(metrics[initialSnap])
      y.set(metrics[initialSnap] + OFFSCREEN_GAP)
      return
    }
    if (reduceMotion) {
      y.set(height.get() + OFFSCREEN_GAP)
      finishClose()
      return
    }
    const controls = animate(y, height.get() + OFFSCREEN_GAP, {
      ...SPRING_SHEET,
      onComplete: () => {
        if (openRef.current) return
        finishClose()
      },
    })
    return () => controls.stop()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sizing, open, snap, metrics, reduceMotion])

  // Content-sized sheet animation: measures actual laid-out height before first paint so slide-in starts right at the bottom edge.
  useLayoutEffect(() => {
    if (sizing !== 'auto') return
    const actualHeight = sheetRef.current?.offsetHeight || autoMaxHeight
    const offscreenY = actualHeight + OFFSCREEN_GAP
    if (open) {
      if (reduceMotion) {
        y.set(0)
        return
      }
      if (y.get() > offscreenY) y.set(offscreenY)
      const controls = animate(y, 0, SPRING_SHEET)
      return () => controls.stop()
    }
    if (!shown) {
      y.set(offscreenY)
      return
    }
    if (reduceMotion) {
      y.set(offscreenY)
      finishClose()
      return
    }
    const controls = animate(y, offscreenY, {
      ...SPRING_SHEET,
      onComplete: () => {
        if (openRef.current) return
        finishClose()
      },
    })
    return () => controls.stop()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sizing, open, reduceMotion])

  useEffect(() => {
    const sheet = sheetRef.current
    if (!sheet) return
    if (!open) {
      sheet.inert = true
      return
    }
    return sheetLayers.acquire(sheet, {
      onEscape: closeOnEscape ? () => onCloseRef.current() : undefined,
    })
  }, [open, closeOnEscape])

  const drag: SheetDragProps = {
    onPanStart: () => {
      panning.current = true
      height.stop()
      y.stop()
      if (sizing === 'auto') {
        dragStart.current = y.get()
        return
      }
      const rendered = sheetRef.current?.offsetHeight || height.get()
      const effectiveHeight = Math.min(height.get(), rendered)
      height.set(effectiveHeight)
      dragStart.current = effectiveHeight - y.get()
    },
    onPan: (_event, info) => {
      if (sizing === 'auto') {
        y.set(dragAutoSheet(dragStart.current + info.offset.y))
        return
      }
      const next = dragSheet(dragStart.current - info.offset.y, metrics)
      height.set(next.height)
      y.set(next.y)
    },
    onPanEnd: (_event, info) => {
      // The click that follows a drag must not press the header button under the finger.
      window.setTimeout(() => {
        panning.current = false
      }, 0)
      if (sizing === 'auto') {
        const actualHeight = sheetRef.current?.offsetHeight || autoMaxHeight
        if (settleAutoSheet(y.get(), info.velocity.y, actualHeight) === 'closed') {
          onCloseRef.current()
          return
        }
        if (reduceMotion) y.set(0)
        else animate(y, 0, SPRING_SHEET)
        return
      }
      const target = settleSheet(height.get() - y.get(), info.velocity.y, metrics)
      if (target === 'closed') {
        onCloseRef.current()
        return
      }
      setSnap(target)
      restSnap(target)
    },
    onClickCapture: (event) => {
      if (panning.current) event.stopPropagation()
    },
  }

  return (
    <div
      className={`fixed inset-0 ${zClassName}`}
      style={{ visibility: shown ? 'visible' : 'hidden', pointerEvents: open ? 'auto' : 'none' }}
    >
      <motion.div
        aria-hidden="true"
        className="absolute inset-0 bg-black/40 touch-none"
        style={{ opacity: scrimOpacity }}
        onClick={() => onCloseRef.current()}
      />
      <div
        className="absolute left-0 flex items-end justify-center pointer-events-none"
        style={{
          top: viewport.offsetTop
            ? `calc(max(8px, env(safe-area-inset-top, 0px)) + ${viewport.offsetTop}px)`
            : 'max(8px, env(safe-area-inset-top, 0px))',
          right: 'var(--sheet-scrollbar-comp, 0px)',
          bottom: viewport.keyboardInset,
        }}
      >
        <motion.div
          ref={sheetRef}
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          data-tone={tone !== 'default' ? tone : undefined}
          tabIndex={-1}
          style={sizing === 'auto' ? { maxHeight: `min(100%, ${autoMaxHeight}px)`, y } : { height, maxHeight: '100%', y }}
          className="sheet-surface pointer-events-auto w-full max-w-[430px] bg-base text-fg border-t-2 sm:border-x-2 border-line-hard rounded-t-[22px] flex flex-col overflow-hidden outline-none"
        >
          {!hideHandle && (
            <motion.div
              {...drag}
              className="shrink-0 h-5 bg-elevated flex items-center justify-center touch-none cursor-grab active:cursor-grabbing"
            >
              <span className="w-10 h-1 rounded-full bg-line-strong" aria-hidden="true" />
            </motion.div>
          )}
          {children({
            drag,
            expanded: sizing === 'snap' && snap === 'full',
            setExpanded: (next) => {
              if (sizing === 'snap') setSnap(next ? 'full' : 'half')
            },
          })}
        </motion.div>
      </div>
    </div>
  )
}
