import { SLOT_PLACEMENT } from './image'
import { CANVAS_HEIGHT, CANVAS_WIDTH, fitAspectBox } from './outfitLayout'
import { hasWearItemSetChanged, type WearPickerItemLike } from './wearPicker'
import type { CanvasLayer } from '../stores/canvasStore'

export const MAX_CANVAS_LAYERS = 20

export interface CanvasPickerItemLike extends WearPickerItemLike {
  image_dimensions?: { w?: number; h?: number }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

/**
 * Deduplicate current non-missing canvas layers into initial picker items
 * while preserving layer order and fallback thumbnails for archived items.
 */
export function layersToInitialPickerItems(layers: readonly CanvasLayer[]): CanvasPickerItemLike[] {
  const seen = new Set<string>()
  const out: CanvasPickerItemLike[] = []
  for (const layer of layers) {
    if (layer.missing || !layer.item_id || seen.has(layer.item_id)) continue
    seen.add(layer.item_id)
    out.push({
      id: layer.item_id,
      name: layer.name,
      slot: layer.slot,
      thumb_url: layer.image,
      image_dimensions:
        layer.naturalWidth && layer.naturalHeight
          ? { w: layer.naturalWidth, h: layer.naturalHeight }
          : undefined,
    })
  }
  return out
}

/**
 * Compute how many canvas layers would result from applying `selectedIds`
 * to `currentLayers` (preserving any existing duplicate layers for kept items).
 */
export function countResultingCanvasLayers(
  currentLayers: readonly CanvasLayer[],
  selectedIds: readonly string[],
): number {
  const selectedSet = new Set(selectedIds)
  const keptItemIds = new Set<string>()
  let keptLayerCount = 0
  for (const layer of currentLayers) {
    if (layer.missing) continue
    if (selectedSet.has(layer.item_id)) {
      keptLayerCount += 1
      keptItemIds.add(layer.item_id)
    }
  }
  let addedCount = 0
  for (const id of selectedSet) {
    if (!keptItemIds.has(id)) addedCount += 1
  }
  return keptLayerCount + addedCount
}

/**
 * Reconcile canvas layers with the confirmed picker selection:
 * - Kept items retain their exact positions, sizes, rotations, flips, and relative z-order.
 * - Removed items have all matching layers dropped.
 * - Newly added items are placed with slot placement + aspect fit + overlap jitter.
 */
export function reconcileCanvasLayers(
  currentLayers: readonly CanvasLayer[],
  selectedItems: readonly CanvasPickerItemLike[],
  now = Date.now(),
  currentSelectedId: string | null = null,
): { layers: CanvasLayer[]; selectedId: string | null } {
  const selectedSet = new Set(selectedItems.map((it) => it.id))
  const kept: CanvasLayer[] = []
  const keptItemIds = new Set<string>()

  for (const layer of currentLayers) {
    if (layer.missing) continue
    if (selectedSet.has(layer.item_id)) {
      kept.push(layer)
      keptItemIds.add(layer.item_id)
    }
  }

  const nextLayers: CanvasLayer[] = [...kept]
  const addedLayers: CanvasLayer[] = []
  const seenAdded = new Set<string>()

  for (const item of selectedItems) {
    if (!item.id || keptItemIds.has(item.id) || seenAdded.has(item.id)) continue
    seenAdded.add(item.id)
    const slotKey = item.category?.slot || item.slot || 'top'
    const base = SLOT_PLACEMENT[slotKey] || SLOT_PLACEMENT.top
    const [fitW, fitH] = fitAspectBox(base.w, base.h, item.image_dimensions?.w, item.image_dimensions?.h, slotKey)
    let step = 0
    let posX = clamp(base.x, 140, CANVAS_WIDTH - 140)
    let posY = clamp(base.y, 140, CANVAS_HEIGHT - 140)
    while (
      step < 12 &&
      nextLayers.some((l) => Math.abs(l.pos_x - posX) < 28 && Math.abs(l.pos_y - posY) < 28)
    ) {
      step += 1
      posX = clamp(base.x + step * 36, 140, CANVAS_WIDTH - 140)
      posY = clamp(base.y + step * 36, 140, CANVAS_HEIGHT - 140)
    }
    const created: CanvasLayer = {
      clientId: `${item.id}-${now}-${addedLayers.length}`,
      item_id: item.id,
      name: item.name,
      slot: slotKey,
      naturalWidth: item.image_dimensions?.w,
      naturalHeight: item.image_dimensions?.h,
      image: item.image_urls?.medium || item.image_urls?.thumb || item.thumb_url || undefined,
      z_index: nextLayers.length + 1,
      pos_x: posX,
      pos_y: posY,
      width: fitW,
      height: fitH,
      rotation: 0,
      flip_h: false,
    }
    nextLayers.push(created)
    addedLayers.push(created)
  }

  const reindexed = nextLayers.map((l, idx) => ({ ...l, z_index: idx + 1 }))
  let nextSelectedId: string | null = null
  if (addedLayers.length === 1) {
    nextSelectedId = addedLayers[0].clientId
  } else if (currentSelectedId && reindexed.some((l) => l.clientId === currentSelectedId)) {
    nextSelectedId = currentSelectedId
  }

  return { layers: reindexed, selectedId: nextSelectedId }
}

export function resolveCanvasPickerSubmitState(
  initialIds: readonly string[],
  currentIds: readonly string[],
): { canSubmit: boolean; label: string; changed: boolean } {
  const changed = hasWearItemSetChanged(initialIds, currentIds)
  if (initialIds.length === 0) {
    if (currentIds.length === 0) {
      return { canSubmit: false, label: '请至少选 1 件', changed: false }
    }
    return { canSubmit: true, label: `添加到画布（${currentIds.length} 件）`, changed: true }
  }
  if (!changed) {
    return { canSubmit: false, label: '未做修改', changed: false }
  }
  if (currentIds.length === 0) {
    return { canSubmit: true, label: '清空画布', changed: true }
  }
  return { canSubmit: true, label: `更新画布（${currentIds.length} 件）`, changed: true }
}
