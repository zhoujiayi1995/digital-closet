export type SheetSnap = 'half' | 'full'

export interface SheetMetrics {
  half: number
  full: number
}

const HALF_RATIO = 0.62
const FULL_RATIO = 0.92
const AUTO_MAX_RATIO = 0.86
/** Below this the header and composer leave no room for messages. */
const MIN_HALF = 380
const FLING_VELOCITY = 500
const CLOSE_RATIO = 0.7
const MAX_AUTO_CLOSE_DISTANCE = 160

export function sheetMetrics(viewportHeight: number): SheetMetrics {
  const full = Math.round(viewportHeight * FULL_RATIO)
  return { full, half: Math.min(full, Math.max(Math.round(viewportHeight * HALF_RATIO), MIN_HALF)) }
}

/** Max height for content-sized sheets so the underlying page or advisor stays visible. */
export function autoSheetMaxHeight(viewportHeight: number): number {
  return Math.round(viewportHeight * AUTO_MAX_RATIO)
}

/** Splits the visible height while dragging: above half it resizes, below half it slides away. */
export function dragSheet(visible: number, { half, full }: SheetMetrics): { height: number; y: number } {
  if (visible >= half) return { height: Math.min(visible, full), y: 0 }
  return { height: half, y: half - Math.max(visible, 0) }
}

/** Clamps downward dragging on a content-sized sheet so it never lifts off the bottom edge. */
export function dragAutoSheet(offsetY: number): number {
  return Math.max(0, offsetY)
}

/** Picks where the sheet rests after a drag. Positive velocity points down. */
export function settleSheet(visible: number, velocityY: number, { half, full }: SheetMetrics): SheetSnap | 'closed' {
  if (velocityY <= -FLING_VELOCITY) return 'full'
  if (velocityY >= FLING_VELOCITY) return visible > half ? 'half' : 'closed'
  if (visible < half * CLOSE_RATIO) return 'closed'
  return visible > (half + full) / 2 ? 'full' : 'half'
}

/** Picks whether a content-sized sheet closes or snaps back after a downward drag. */
export function settleAutoSheet(offsetY: number, velocityY: number, height: number): 'open' | 'closed' {
  if (velocityY <= -FLING_VELOCITY) return 'open'
  if (velocityY >= FLING_VELOCITY) return 'closed'
  const closeDistance = Math.min(Math.max(0, height) * (1 - CLOSE_RATIO), MAX_AUTO_CLOSE_DISTANCE)
  return offsetY > closeDistance ? 'closed' : 'open'
}
