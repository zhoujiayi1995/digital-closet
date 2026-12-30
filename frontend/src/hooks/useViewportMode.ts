import { useEffect, useState } from 'react'

export const TABLET_MIN_WIDTH = 768
export const DESKTOP_MIN_WIDTH = 1024

export type ViewportMode = 'mobile' | 'tablet' | 'desktop'

export function resolveViewportMode(width: number): ViewportMode {
  if (width >= DESKTOP_MIN_WIDTH) return 'desktop'
  if (width >= TABLET_MIN_WIDTH) return 'tablet'
  return 'mobile'
}

function readCurrentMode(): ViewportMode {
  if (typeof window === 'undefined') return 'mobile'
  return resolveViewportMode(window.innerWidth)
}

export interface ViewportInfo {
  mode: ViewportMode
  isMobile: boolean
  isTablet: boolean
  isDesktop: boolean
  isWide: boolean
}

export function useViewportMode(): ViewportInfo {
  const [mode, setMode] = useState<ViewportMode>(readCurrentMode)

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const tabletMq = window.matchMedia(`(min-width: ${TABLET_MIN_WIDTH}px)`)
    const desktopMq = window.matchMedia(`(min-width: ${DESKTOP_MIN_WIDTH}px)`)

    const sync = () => {
      if (desktopMq.matches) setMode('desktop')
      else if (tabletMq.matches) setMode('tablet')
      else setMode('mobile')
    }

    sync()

    const subscribe = (mq: MediaQueryList, handler: () => void) => {
      if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', handler)
        return () => mq.removeEventListener('change', handler)
      }
      mq.addListener(handler)
      return () => mq.removeListener(handler)
    }

    const unsubTablet = subscribe(tabletMq, sync)
    const unsubDesktop = subscribe(desktopMq, sync)
    return () => {
      unsubTablet()
      unsubDesktop()
    }
  }, [])

  return {
    mode,
    isMobile: mode === 'mobile',
    isTablet: mode === 'tablet',
    isDesktop: mode === 'desktop',
    isWide: mode !== 'mobile',
  }
}
