import { create } from 'zustand'

export type ThemeMode = 'light' | 'dark' | 'system'

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'light' || value === 'dark' || value === 'system'
}

export function resolveEffectiveTheme(mode: ThemeMode): 'dark' | 'light' {
  if (mode === 'light') return 'light'
  if (mode === 'dark') return 'dark'
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  return 'dark'
}

function readMode(): ThemeMode {
  try {
    const stored = localStorage.getItem('theme-mode')
    return isThemeMode(stored) ? stored : 'system'
  } catch {
    return 'system'
  }
}

function writeMode(mode: ThemeMode) {
  try {
    localStorage.setItem('theme-mode', mode)
  } catch {
    /* ignore */
  }
}

function applyTheme(mode: ThemeMode) {
  if (typeof document === 'undefined') return
  const theme = resolveEffectiveTheme(mode)
  document.documentElement.setAttribute('data-theme', theme)
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#0C0D10' : '#F6F5F0')
  const scheme = document.querySelector('meta[name="color-scheme"]')
  if (scheme) scheme.setAttribute('content', theme === 'dark' ? 'dark' : 'only light')
}

export interface ThemeSyncQueueHooks {
  onSynced?: (mode: ThemeMode) => void | Promise<void>
  onError?: (err: unknown, mode: ThemeMode) => void
}

export interface ThemeSyncQueue {
  enqueue: (mode: ThemeMode, isValid?: () => boolean) => Promise<void>
  reset: () => void
}

export function createThemeSyncQueue(
  persist: (mode: ThemeMode) => Promise<unknown>,
  hooks?: ThemeSyncQueueHooks,
): ThemeSyncQueue {
  let pending: { mode: ThemeMode; isValid?: () => boolean } | null = null
  let inFlight = false
  let generation = 0
  let activePromise: Promise<void> | null = null

  async function drain(gen: number) {
    try {
      while (pending !== null && gen === generation) {
        const current = pending
        pending = null
        if (current.isValid && !current.isValid()) return
        try {
          await persist(current.mode)
          if (gen !== generation || (current.isValid && !current.isValid())) return
          if (pending === null) {
            await hooks?.onSynced?.(current.mode)
          }
        } catch (err) {
          if (gen !== generation || (current.isValid && !current.isValid())) return
          if (pending === null) {
            hooks?.onError?.(err, current.mode)
          }
        }
      }
    } finally {
      if (gen === generation) {
        inFlight = false
        activePromise = null
      }
    }
  }

  return {
    enqueue(mode, isValid) {
      pending = { mode, isValid }
      if (inFlight && activePromise) return activePromise
      inFlight = true
      const gen = generation
      activePromise = drain(gen)
      return activePromise
    },
    reset() {
      generation++
      pending = null
      inFlight = false
      activePromise = null
    },
  }
}

interface ThemeState {
  effectiveTheme: 'dark' | 'light'
  mode: ThemeMode
  syncError: string
  setMode: (mode: ThemeMode) => void
  setSyncError: (message: string) => void
}

export const useThemeStore = create<ThemeState>((set) => ({
  effectiveTheme: resolveEffectiveTheme(readMode()),
  mode: typeof window === 'undefined' ? 'system' : readMode(),
  syncError: '',
  setMode: (mode) => {
    writeMode(mode)
    applyTheme(mode)
    set({ mode, effectiveTheme: resolveEffectiveTheme(mode), syncError: '' })
  },
  setSyncError: (syncError) => set({ syncError }),
}))

export function initTheme() {
  const mode = readMode()
  applyTheme(mode)
  document.documentElement.removeAttribute('data-ambient-motion')
  try {
    localStorage.removeItem('ambient-motion')
  } catch {
    /* ignore */
  }
  try {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (useThemeStore.getState().mode !== 'system') return
      applyTheme('system')
      useThemeStore.setState({ effectiveTheme: resolveEffectiveTheme('system') })
    })
  } catch {
    /* ignore */
  }
}
