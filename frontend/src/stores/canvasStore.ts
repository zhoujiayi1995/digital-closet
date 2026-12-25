import { create } from 'zustand'
import { getDefaultBackdropForTheme } from '../lib/outfitLayout'

export interface CanvasLayer {
  clientId: string
  item_id: string
  name: string
  slot?: string
  naturalWidth?: number
  naturalHeight?: number
  image?: string
  missing?: boolean
  z_index: number
  pos_x: number
  pos_y: number
  width: number
  height: number
  rotation: number
  flip_h: boolean
}

type MetaPatch = Partial<Pick<CanvasState, 'outfitId' | 'name' | 'background' | 'occasions' | 'seasons'>>

interface CanvasState {
  outfitId?: string
  name: string
  background: string
  occasions: string[]
  seasons: string[]
  layers: CanvasLayer[]
  selectedId: string | null
  dirty: boolean
  history: CanvasLayer[][]
  future: CanvasLayer[][]
  setMeta: (p: MetaPatch, markDirty?: boolean) => void
  setLayers: (layers: CanvasLayer[], pushHistory?: boolean) => void
  updateLayer: (clientId: string, patch: Partial<CanvasLayer>) => void
  moveLayer: (clientId: string, dir: 'up' | 'down' | 'top' | 'bottom') => void
  addLayer: (layer: CanvasLayer) => void
  removeLayer: (clientId: string) => void
  select: (id: string | null) => void
  undo: () => void
  redo: () => void
  reset: () => void
}

export function canRenderOutfit(state: Pick<CanvasState, 'dirty' | 'outfitId'>, outfitId: string) {
  return state.outfitId === outfitId && !state.dirty
}

function createEmptyState(): Pick<
  CanvasState,
  'outfitId' | 'name' | 'background' | 'occasions' | 'seasons' | 'layers' | 'selectedId' | 'dirty' | 'history' | 'future'
> {
  return {
    outfitId: undefined,
    name: '',
    background: getDefaultBackdropForTheme(),
    occasions: [],
    seasons: [],
    layers: [],
    selectedId: null,
    dirty: false,
    history: [],
    future: [],
  }
}

function reindex(layers: CanvasLayer[]): CanvasLayer[] {
  return layers.map((l, idx) => ({ ...l, z_index: idx + 1 }))
}

export const useCanvasStore = create<CanvasState>((set, get) => ({
  ...createEmptyState(),
  setMeta: (p, markDirty = true) => set((state) => ({ ...p, dirty: markDirty ? true : state.dirty })),
  setLayers: (layers, push = true) => {
    const prev = get().layers
    const normalized = reindex(layers)
    set({
      layers: normalized,
      dirty: push ? true : false,
      history: push ? [...get().history.slice(-19), prev] : [],
      future: [],
    })
  },
  updateLayer: (clientId, patch) => {
    const prev = get().layers
    set({
      layers: prev.map((l) => (l.clientId === clientId ? { ...l, ...patch } : l)),
      dirty: true,
      history: [...get().history.slice(-19), prev],
      future: [],
    })
  },
  moveLayer: (clientId, dir) => {
    const prev = get().layers
    const idx = prev.findIndex((l) => l.clientId === clientId)
    if (idx < 0) return
    let target = idx
    if (dir === 'up') target = Math.min(prev.length - 1, idx + 1)
    else if (dir === 'down') target = Math.max(0, idx - 1)
    else if (dir === 'top') target = prev.length - 1
    else if (dir === 'bottom') target = 0
    if (target === idx) return
    const next = [...prev]
    const [moved] = next.splice(idx, 1)
    next.splice(target, 0, moved)
    set({
      layers: reindex(next),
      dirty: true,
      history: [...get().history.slice(-19), prev],
      future: [],
    })
  },
  addLayer: (layer) => {
    const prev = get().layers
    const next = reindex([...prev, layer])
    set({
      layers: next,
      selectedId: layer.clientId,
      dirty: true,
      history: [...get().history.slice(-19), prev],
      future: [],
    })
  },
  removeLayer: (clientId) => {
    const prev = get().layers
    set({
      layers: reindex(prev.filter((l) => l.clientId !== clientId)),
      selectedId: get().selectedId === clientId ? null : get().selectedId,
      dirty: true,
      history: [...get().history.slice(-19), prev],
      future: [],
    })
  },
  select: (id) => set({ selectedId: id }),
  undo: () => {
    const { history, layers, future } = get()
    if (!history.length) return
    const prev = history[history.length - 1]
    set({ layers: prev, history: history.slice(0, -1), future: [layers, ...future], dirty: true })
  },
  redo: () => {
    const { history, layers, future } = get()
    if (!future.length) return
    const next = future[0]
    set({ layers: next, future: future.slice(1), history: [...history, layers], dirty: true })
  },
  reset: () => set(createEmptyState()),
}))
