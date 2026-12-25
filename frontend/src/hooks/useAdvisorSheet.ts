import { useCallback, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import type { AdvisorIntent, AdvisorLocationState } from '../lib/advisorIntent'

/**
 * The sheet's open state lives in the history entry rather than in a store, so the
 * phone's back button closes it and returning from an item page brings it back.
 */
export function useAdvisorSheet() {
  const navigate = useNavigate()
  const location = useLocation()
  const closingKey = useRef<string | null>(null)
  const intent = (location.state as AdvisorLocationState | null)?.advisor ?? null
  const here = `${location.pathname}${location.search}${location.hash}`

  const openAdvisor = useCallback(
    (next: AdvisorIntent = {}) => navigate(here, { state: { advisor: next } }),
    [navigate, here],
  )

  /** Drops the handled request, so a reload or a later "back" does not apply it twice. */
  const clearIntent = useCallback(
    () => navigate(here, { replace: true, state: { advisor: {} } }),
    [navigate, here],
  )

  const closeAdvisor = useCallback(() => {
    // Going back is async; a second tap before it lands would leave the page itself.
    if (closingKey.current === location.key) return
    closingKey.current = location.key
    if (window.history.state?.idx > 0) navigate(-1)
    else navigate(here, { replace: true, state: null })
  }, [navigate, here, location.key])

  return { open: intent !== null, intent, openAdvisor, clearIntent, closeAdvisor }
}
