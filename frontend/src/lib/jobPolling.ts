// The server allows 15 minutes in the queue and 5 minutes for processing.
export const POLL_LIMIT_MS = 22 * 60_000
const windows = new WeakMap<object, { key: string; start: number }>()

export function pollInterval(query: object, key: string, base: number, now = Date.now()) {
  if (!key) {
    windows.delete(query)
    return false
  }
  const window = windows.get(query)
  if (!window || window.key !== key) {
    windows.set(query, { key, start: now })
    return base
  }
  const elapsed = now - window.start
  if (elapsed >= POLL_LIMIT_MS) return false
  return Math.min(15_000, base * 2 ** Math.floor(elapsed / 30_000))
}
