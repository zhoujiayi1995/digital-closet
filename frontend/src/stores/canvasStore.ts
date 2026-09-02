import { create } from 'zustand'

export interface CanvasLayer {
  clientId: string
  item_id: string
  name: string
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

interface CanvasState {
  outfitId?: string
  name: string
  background: string
  layers: CanvasLayer[]
  selectedId: string | null
  dirty: boolean
  history: CanvasLayer[][]
  future: CanvasLayer[][]
  setMeta: (p: Partial<Pick<CanvasState, 'outfitId' | 'name' | 'background'>>) => void
  setLayers: (layers: CanvasLayer[], pushHistory?: boolean) => void
  updateLayer: (clientId: string, patch: Partial<CanvasLayer>) => void
  addLayer: (layer: CanvasLayer) => void
  removeLayer: (clientId: string) => void
  select: (id: string | null) => void
  undo: () => void
  redo: () => void
  reset: () => void
}

const empty: Pick<CanvasState, 'outfitId' | 'name' | 'background' | 'layers' | 'selectedId' | 'dirty' | 'history' | 'future'> = {
  outfitId: undefined,
  name: '',
  background: 'kinari',
  layers: [],
  selectedId: null,
  dirty: false,
  history: [],
  future: [],
}

export const useCanvasStore = create<CanvasState>((set, get) => ({
  ...empty,
  setMeta: (p) => set({ ...p, dirty: true }),
  setLayers: (layers, push = true) => {
    const prev = get().layers
    set({
      layers,
      dirty: true,
      history: push ? [...get().history.slice(-19), prev] : get().history,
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
  addLayer: (layer) => {
    const prev = get().layers
    set({ layers: [...prev, layer], dirty: true, history: [...get().history.slice(-19), prev], future: [] })
  },
  removeLayer: (clientId) => {
    const prev = get().layers
    set({
      layers: prev.filter((l) => l.clientId !== clientId),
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
  reset: () => set(empty),
}))
