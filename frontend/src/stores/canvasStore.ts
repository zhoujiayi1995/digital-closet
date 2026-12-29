import { create } from 'zustand'
import { hasWearItemSetChanged } from '../lib/wearPicker'
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  readCanvasBackdropPref,
  readSessionUserId,
  resolveInitialCanvasBackdrop,
  syncBackdropToTheme,
  type BackdropTone,
} from '../lib/outfitLayout'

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
  preferredBackground: string | null
  backgroundCustomized: boolean
  occasions: string[]
  seasons: string[]
  layers: CanvasLayer[]
  selectedId: string | null
  baseline: CanvasContent
  history: CanvasLayer[][]
  future: CanvasLayer[][]
  setMeta: (p: MetaPatch, markDirty?: boolean) => void
  rememberPreferredBackground: (background: string) => void
  applyPreferredBackground: (background: string, tone?: BackdropTone) => void
  syncBackgroundTone: (tone: BackdropTone) => void
  setLayers: (layers: CanvasLayer[], pushHistory?: boolean) => void
  updateLayer: (clientId: string, patch: Partial<CanvasLayer>) => void
  moveLayer: (clientId: string, dir: 'up' | 'down' | 'top' | 'bottom') => void
  addLayer: (layer: CanvasLayer) => void
  removeLayer: (clientId: string) => void
  select: (id: string | null) => void
  undo: () => void
  redo: () => void
  reset: (preferredBackground?: string | null) => void
  resetForSession: () => void
}

type CanvasContent = Pick<CanvasState, 'layers' | 'name' | 'occasions' | 'seasons' | 'background'>

function renderItemIds(layers: CanvasLayer[]) {
  return layers.filter((layer) => !layer.missing && layer.item_id).map((layer) => layer.item_id)
}

export function canRenderOutfit(state: CanvasState, outfitId: string) {
  if (!outfitId || state.outfitId !== outfitId) return false
  // AI uses the saved garment images. Layout and metadata still matter when leaving the canvas.
  const current = renderItemIds(state.layers)
  return current.length > 0 && !hasWearItemSetChanged(renderItemIds(state.baseline.layers), current)
}

export function canvasContent(state: CanvasContent) {
  return {
    name: state.name.trim() || undefined,
    canvas_background: state.background,
    occasions: [...state.occasions].sort(),
    seasons: [...state.seasons].sort(),
    layers: state.layers.filter((l) => !l.missing).map((l, i) => ({
      item_id: l.item_id,
      z_index: i + 1,
      pos_x: Math.max(0, Math.min(CANVAS_WIDTH, Math.round(l.pos_x))),
      pos_y: Math.max(0, Math.min(CANVAS_HEIGHT, Math.round(l.pos_y))),
      width: Math.round(l.width),
      height: Math.round(l.height),
      rotation: Math.round(l.rotation),
      flip_h: l.flip_h,
    })),
  }
}

export function hasCanvasChanges(state: CanvasState) {
  return JSON.stringify(canvasContent(state)) !== JSON.stringify(canvasContent(state.baseline))
}

function createEmptyState(preferredBackground?: string | null): Pick<
  CanvasState,
  | 'outfitId'
  | 'name'
  | 'background'
  | 'preferredBackground'
  | 'backgroundCustomized'
  | 'occasions'
  | 'seasons'
  | 'layers'
  | 'selectedId'
  | 'baseline'
  | 'history'
  | 'future'
> {
  const localPref = readCanvasBackdropPref(readSessionUserId())
  const effectivePref = preferredBackground ?? localPref ?? null
  const baseline: CanvasContent = {
    name: '', background: resolveInitialCanvasBackdrop(effectivePref), layers: [], occasions: [], seasons: [],
  }
  return {
    ...baseline,
    baseline,
    outfitId: undefined,
    preferredBackground: effectivePref,
    backgroundCustomized: false,
    selectedId: null,
    history: [],
    future: [],
  }
}

function reindex(layers: CanvasLayer[]): CanvasLayer[] {
  return layers.map((l, idx) => ({ ...l, z_index: idx + 1 }))
}

export const useCanvasStore = create<CanvasState>((set, get) => ({
  ...createEmptyState(),
  setMeta: (p, markDirty = true) =>
    set((state) => ({
      ...p,
      backgroundCustomized: p.background !== undefined ? true : state.backgroundCustomized,
      baseline: markDirty ? state.baseline : { ...state.baseline, ...p },
    })),
  rememberPreferredBackground: (background) => set({ preferredBackground: background }),
  applyPreferredBackground: (background, tone) =>
    set((state) => {
      if (state.outfitId || state.backgroundCustomized) return state
      const nextPref = syncBackdropToTheme(background, tone)
      return state.background === nextPref && state.preferredBackground === nextPref
        ? state
        : { background: nextPref, preferredBackground: nextPref, baseline: { ...state.baseline, background: nextPref } }
    }),
  syncBackgroundTone: (tone) =>
    set((state) => {
      const synced = syncBackdropToTheme(state.background, tone)
      const syncedPref = state.preferredBackground ? syncBackdropToTheme(state.preferredBackground, tone) : null
      return state.background === synced && state.preferredBackground === syncedPref
        ? state
        : {
            background: synced, preferredBackground: syncedPref,
            baseline: { ...state.baseline, background: syncBackdropToTheme(state.baseline.background, tone) },
          }
    }),
  setLayers: (layers, push = true) => {
    const prev = get().layers
    const normalized = reindex(layers)
    set({
      layers: normalized,
      ...(!push && {
        baseline: {
          layers: normalized, name: get().name, background: get().background,
          seasons: get().seasons, occasions: get().occasions,
        },
      }),
      history: push ? [...get().history.slice(-19), prev] : [],
      future: [],
    })
  },
  updateLayer: (clientId, patch) => {
    const prev = get().layers
    set({
      layers: prev.map((l) => (l.clientId === clientId ? { ...l, ...patch } : l)),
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
      history: [...get().history.slice(-19), prev],
      future: [],
    })
  },
  removeLayer: (clientId) => {
    const prev = get().layers
    set({
      layers: reindex(prev.filter((l) => l.clientId !== clientId)),
      selectedId: get().selectedId === clientId ? null : get().selectedId,
      history: [...get().history.slice(-19), prev],
      future: [],
    })
  },
  select: (id) => set({ selectedId: id }),
  undo: () => {
    const { history, layers, future } = get()
    if (!history.length) return
    const prev = history[history.length - 1]
    set({ layers: prev, history: history.slice(0, -1), future: [layers, ...future] })
  },
  redo: () => {
    const { history, layers, future } = get()
    if (!future.length) return
    const next = future[0]
    set({ layers: next, future: future.slice(1), history: [...history, layers] })
  },
  reset: (preferredBackground) => {
    const nextPref = preferredBackground ?? get().preferredBackground ?? readCanvasBackdropPref(readSessionUserId())
    set(createEmptyState(nextPref))
  },
  resetForSession: () => set(createEmptyState(null)),
}))
