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
  const theme = resolveEffectiveTheme(mode)
  document.documentElement.setAttribute('data-theme', theme)
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#0C0D10' : '#F6F5F0')
}

interface ThemeState {
  mode: ThemeMode
  setMode: (mode: ThemeMode) => void
}

export const useThemeStore = create<ThemeState>((set) => ({
  mode: typeof window === 'undefined' ? 'system' : readMode(),
  setMode: (mode) => {
    writeMode(mode)
    applyTheme(mode)
    set({ mode })
  },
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
      if (useThemeStore.getState().mode === 'system') applyTheme('system')
    })
  } catch {
    /* ignore */
  }
}
