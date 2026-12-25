import { create } from 'zustand'

interface UploadState {
  active: boolean
  total: number
  done: number
  cloud: boolean
  failed: File[]
  quotaBlocked: File[]
  message: string
  aiPromptDismissed: boolean
  aiEnabledInGuide: boolean
  patch: (next: Partial<Omit<UploadState, 'patch' | 'reset'>>) => void
  reset: () => void
}

const IDLE = {
  active: false,
  total: 0,
  done: 0,
  cloud: false,
  failed: [] as File[],
  quotaBlocked: [] as File[],
  message: '',
  aiPromptDismissed: false,
  aiEnabledInGuide: false,
}

/** Lives outside the page so a long upload keeps its progress and failures across navigation. */
export const useUploadStore = create<UploadState>((set) => ({
  ...IDLE,
  patch: (next) => set(next),
  reset: () => set(IDLE),
}))
