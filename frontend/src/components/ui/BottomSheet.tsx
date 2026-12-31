import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { animate, motion, useMotionValue, useReducedMotion, useTransform, type PanInfo } from 'framer-motion'
import { useViewportMode } from '../../hooks/useViewportMode'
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
const DRAWER_OFFSCREEN_X = 496

export type BottomSheetSizing = 'auto' | 'snap'
export type BottomSheetDesktopMode = 'modal' | 'drawer-right' | 'sheet'
export type SheetPresentation = 'sheet' | 'modal' | 'drawer-right'

export interface SheetDragProps {
  onPanStart: () => void
  onPan: (event: PointerEvent, info: PanInfo) => void
  onPanEnd: (event: PointerEvent, info: PanInfo) => void
  onClickCapture: (event: MouseEvent) => void
}

const NOOP_DRAG: SheetDragProps = {
  onPanStart: () => {},
  onPan: () => {},
  onPanEnd: () => {},
  onClickCapture: () => {},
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
  /** Presentation used on tablet/desktop (≥ 768px). Defaults to centered modal. */
  desktopMode?: BottomSheetDesktopMode
  /** Tailwind max-width override for centered desktop modal (e.g. 'md:max-w-[680px]'). */
  desktopMaxWidthClass?: string
  /** Keep content mounted after first open (e.g. advisor chat preserving drafts/streams). */
  keepMounted?: boolean
  /** Tailwind z-index utility class for the sheet backdrop container. */
  zClassName?: string
  /** Initial resting height when opening (only applies to sizing="snap"). */
  initialSnap?: SheetSnap
  /** Close on Escape when this sheet is the topmost active sheet. */
  closeOnEscape?: boolean
  /** Close when clicking the backdrop scrim. */
  closeOnBackdrop?: boolean
  /** Close when swiping the mobile sheet past the dismiss threshold. */
  closeOnDrag?: boolean
  /** Called when a user tries to dismiss via Escape, backdrop, or swipe while blocked. */
  onDismissBlocked?: () => void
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
  desktopMode = 'modal',
  desktopMaxWidthClass = 'md:max-w-[540px]',
  keepMounted,
  zClassName = 'z-50',
  initialSnap = 'half',
  closeOnEscape = true,
  closeOnBackdrop = true,
  closeOnDrag = true,
  onDismissBlocked,
  tone = 'default',
  hideHandle = false,
  onExited,
  children,
}: SheetBodyProps) {
  const { isWide } = useViewportMode()
  const presentation: SheetPresentation = !isWide || desktopMode === 'sheet' ? 'sheet' : desktopMode
  const isSheet = presentation === 'sheet'
  const isDrawer = presentation === 'drawer-right'
  const isModal = presentation === 'modal'

  const reduceMotion = useReducedMotion()
  const viewport = useVisibleViewport(open && isSheet)
  const metrics = useMemo(() => sheetMetrics(viewport.height), [viewport.height])
  const autoMaxHeight = useMemo(() => autoSheetMaxHeight(viewport.height), [viewport.height])
  const [snap, setSnap] = useState<SheetSnap>(initialSnap)
  const [shown, setShown] = useState(open)
  if (open && !shown) setShown(true)

  const height = useMotionValue(metrics[initialSnap])
  const y = useMotionValue((sizing === 'auto' ? autoMaxHeight : metrics[initialSnap]) + OFFSCREEN_GAP)
  const x = useMotionValue(DRAWER_OFFSCREEN_X)
  const modalScale = useMotionValue(0.96)
  const modalOpacity = useMotionValue(0)
  const wideScrim = useMotionValue(0)

  const sheetRef = useRef<HTMLDivElement>(null)
  const sheetScrimOpacity = useTransform(y, (v) => {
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
  const closeOnEscapeRef = useRef(closeOnEscape)
  closeOnEscapeRef.current = closeOnEscape
  const closeOnBackdropRef = useRef(closeOnBackdrop)
  closeOnBackdropRef.current = closeOnBackdrop
  const closeOnDragRef = useRef(closeOnDrag)
  closeOnDragRef.current = closeOnDrag
  const onDismissBlockedRef = useRef(onDismissBlocked)
  onDismissBlockedRef.current = onDismissBlocked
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

  // Normalize motion values when switching presentation across breakpoints while open.
  useEffect(() => {
    if (!open) return
    if (isSheet) {
      x.set(0)
      modalScale.set(1)
      modalOpacity.set(1)
      wideScrim.set(1)
      height.set(metrics[snap])
      y.set(0)
    } else if (isDrawer) {
      y.set(0)
      modalScale.set(1)
      modalOpacity.set(1)
    } else {
      x.set(0)
      y.set(0)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presentation])

  // Snap-sized mobile sheet animation
  useEffect(() => {
    if (!isSheet || sizing !== 'snap') return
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
  }, [isSheet, sizing, open, snap, metrics, reduceMotion])

  // Content-sized mobile sheet animation
  useLayoutEffect(() => {
    if (!isSheet || sizing !== 'auto') return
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
  }, [isSheet, sizing, open, reduceMotion])

  // Right-side overlay drawer animation (tablet/desktop AdvisorSheet)
  useEffect(() => {
    if (!isDrawer) return
    const offX = (sheetRef.current?.offsetWidth || 460) + 32
    if (open) {
      if (reduceMotion) {
        x.set(0)
        wideScrim.set(1)
        return
      }
      if (x.get() > offX || !shown) x.set(offX)
      const c1 = animate(x, 0, SPRING_SHEET)
      const c2 = animate(wideScrim, 1, { duration: 0.2, ease: [0.16, 1, 0.3, 1] })
      return () => {
        c1.stop()
        c2.stop()
      }
    }
    if (!shown) {
      x.set(offX)
      wideScrim.set(0)
      return
    }
    if (reduceMotion) {
      x.set(offX)
      wideScrim.set(0)
      finishClose()
      return
    }
    const c2 = animate(wideScrim, 0, { duration: 0.16, ease: [0.16, 1, 0.3, 1] })
    const c1 = animate(x, offX, {
      ...SPRING_SHEET,
      onComplete: () => {
        if (openRef.current) return
        finishClose()
      },
    })
    return () => {
      c1.stop()
      c2.stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDrawer, open, reduceMotion])

  // Centered modal animation (tablet/desktop dialogs & sheets)
  useEffect(() => {
    if (!isModal) return
    if (open) {
      if (reduceMotion) {
        modalScale.set(1)
        modalOpacity.set(1)
        wideScrim.set(1)
        return
      }
      const c1 = animate(modalScale, 1, { duration: 0.18, ease: [0.16, 1, 0.3, 1] })
      const c2 = animate(modalOpacity, 1, { duration: 0.16, ease: [0.16, 1, 0.3, 1] })
      const c3 = animate(wideScrim, 1, { duration: 0.16, ease: [0.16, 1, 0.3, 1] })
      return () => {
        c1.stop()
        c2.stop()
        c3.stop()
      }
    }
    if (!shown) {
      modalScale.set(0.96)
      modalOpacity.set(0)
      wideScrim.set(0)
      return
    }
    if (reduceMotion) {
      modalScale.set(0.96)
      modalOpacity.set(0)
      wideScrim.set(0)
      finishClose()
      return
    }
    const c3 = animate(wideScrim, 0, { duration: 0.14, ease: [0.16, 1, 0.3, 1] })
    const c1 = animate(modalScale, 0.96, { duration: 0.14, ease: [0.16, 1, 0.3, 1] })
    const c2 = animate(modalOpacity, 0, {
      duration: 0.14,
      ease: [0.16, 1, 0.3, 1],
      onComplete: () => {
        if (openRef.current) return
        finishClose()
      },
    })
    return () => {
      c1.stop()
      c2.stop()
      c3.stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isModal, open, reduceMotion])

  useEffect(() => {
    const sheet = sheetRef.current
    if (!sheet) return
    if (!open) {
      sheet.inert = true
      return
    }
    return sheetLayers.acquire(sheet, {
      onEscape: () => {
        if (closeOnEscapeRef.current) onCloseRef.current()
        else onDismissBlockedRef.current?.()
      },
    })
  }, [open])

  const drag: SheetDragProps = {
    onPanStart: () => {
      if (!isSheet) return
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
      if (!isSheet) return
      if (sizing === 'auto') {
        y.set(dragAutoSheet(dragStart.current + info.offset.y))
        return
      }
      const next = dragSheet(dragStart.current - info.offset.y, metrics)
      height.set(next.height)
      y.set(next.y)
    },
    onPanEnd: (_event, info) => {
      if (!isSheet) return
      // The click that follows a drag must not press the header button under the finger.
      window.setTimeout(() => {
        panning.current = false
      }, 0)
      if (sizing === 'auto') {
        const actualHeight = sheetRef.current?.offsetHeight || autoMaxHeight
        if (settleAutoSheet(y.get(), info.velocity.y, actualHeight) === 'closed') {
          if (closeOnDragRef.current) {
            onCloseRef.current()
            return
          }
          onDismissBlockedRef.current?.()
        }
        if (reduceMotion) y.set(0)
        else animate(y, 0, SPRING_SHEET)
        return
      }
      const target = settleSheet(height.get() - y.get(), info.velocity.y, metrics)
      if (target === 'closed') {
        if (closeOnDragRef.current) {
          onCloseRef.current()
          return
        }
        onDismissBlockedRef.current?.()
        restSnap(snap)
        return
      }
      setSnap(target)
      restSnap(target)
    },
    onClickCapture: (event) => {
      if (isSheet && panning.current) event.stopPropagation()
    },
  }

  const wrapperClass = isDrawer
    ? 'absolute inset-y-0 left-0 flex items-stretch justify-end pointer-events-none'
    : isModal
      ? 'absolute inset-0 flex items-center justify-center p-6 pointer-events-none'
      : 'absolute left-0 flex items-end justify-center pointer-events-none'

  const wrapperStyle = isSheet
    ? {
        top: viewport.offsetTop
          ? `calc(max(8px, env(safe-area-inset-top, 0px)) + ${viewport.offsetTop}px)`
          : 'max(8px, env(safe-area-inset-top, 0px))',
        right: 'var(--sheet-scrollbar-comp, 0px)',
        bottom: viewport.keyboardInset,
      }
    : {
        right: 'var(--sheet-scrollbar-comp, 0px)',
      }

  const panelClass = isDrawer
    ? 'sheet-surface pointer-events-auto w-full md:w-[420px] lg:w-[460px] h-full bg-base text-fg border-l-2 border-line-hard flex flex-col overflow-hidden outline-none'
    : isModal
      ? `sheet-surface pointer-events-auto w-full ${desktopMaxWidthClass} max-h-[min(86dvh,820px)] bg-base text-fg border-2 border-line-hard rounded-[22px] flex flex-col overflow-hidden outline-none`
      : 'sheet-surface pointer-events-auto w-full max-w-[430px] bg-base text-fg border-t-2 sm:border-x-2 border-line-hard rounded-t-[22px] flex flex-col overflow-hidden outline-none'

  const panelStyle = isDrawer
    ? { x }
    : isModal
      ? { scale: modalScale, opacity: modalOpacity }
      : sizing === 'auto'
        ? { maxHeight: `min(100%, ${autoMaxHeight}px)`, y }
        : { height, maxHeight: '100%', y }

  return (
    <div
      className={`fixed inset-0 ${zClassName}`}
      style={{ visibility: shown ? 'visible' : 'hidden', pointerEvents: open ? 'auto' : 'none' }}
    >
      <motion.div
        aria-hidden="true"
        className={`absolute inset-0 touch-none ${isDrawer ? 'bg-black/35' : 'bg-black/40'}`}
        style={{ opacity: isSheet ? sheetScrimOpacity : wideScrim }}
        onClick={() => {
          if (closeOnBackdropRef.current) onCloseRef.current()
          else onDismissBlockedRef.current?.()
        }}
      />
      <div className={wrapperClass} style={wrapperStyle}>
        <motion.div
          ref={sheetRef}
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          data-presentation={presentation}
          data-tone={tone !== 'default' ? tone : undefined}
          tabIndex={-1}
          style={panelStyle}
          className={panelClass}
        >
          {isSheet && !hideHandle && (
            <motion.div
              {...drag}
              className="shrink-0 h-5 bg-elevated flex items-center justify-center touch-none cursor-grab active:cursor-grabbing"
            >
              <span className="w-10 h-1 rounded-full bg-line-strong" aria-hidden="true" />
            </motion.div>
          )}
          {children({
            drag: isSheet ? drag : NOOP_DRAG,
            expanded: isSheet ? sizing === 'snap' && snap === 'full' : true,
            setExpanded: (next) => {
              if (isSheet && sizing === 'snap') setSnap(next ? 'full' : 'half')
            },
          })}
        </motion.div>
      </div>
    </div>
  )
}
