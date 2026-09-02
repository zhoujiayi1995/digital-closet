import { create } from 'zustand'

type ThemeMode = 'light' | 'dark' | 'system'

function readMode(): ThemeMode {
  try {
    return (localStorage.getItem('theme-mode') as ThemeMode) || 'system'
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
  const dark =
    mode === 'dark' ||
    (mode === 'system' && typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
  writeMode(mode)
}

interface ThemeState {
  mode: ThemeMode
  setMode: (mode: ThemeMode) => void
}

export const useThemeStore = create<ThemeState>((set) => ({
  mode: typeof window === 'undefined' ? 'system' : readMode(),
  setMode: (mode) => {
    applyTheme(mode)
    set({ mode })
  },
}))

export function initTheme() {
  const mode = readMode()
  applyTheme(mode)
  try {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (readMode() === 'system') applyTheme('system')
    })
  } catch {
    /* ignore */
  }
}
