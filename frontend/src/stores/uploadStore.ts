import { create } from 'zustand'
import type { UploadEntry } from '../lib/uploadBatches'

interface UploadState {
  active: boolean
  total: number
  done: number
  cloud: boolean
  failed: UploadEntry[]
  quotaBlocked: UploadEntry[]
  duplicates: UploadEntry[]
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
  failed: [] as UploadEntry[],
  quotaBlocked: [] as UploadEntry[],
  duplicates: [] as UploadEntry[],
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
