import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})

const {
  MAX_CANVAS_LAYERS,
  countResultingCanvasLayers,
  layersToInitialPickerItems,
  reconcileCanvasLayers,
  resolveCanvasPickerSubmitState,
} = await vite.ssrLoadModule('/src/lib/canvasPicker.ts')

after(async () => {
  await vite.close()
})

function makeLayer(overrides = {}) {
  return {
    clientId: 'item-1-base',
    item_id: 'item-1',
    name: '白卫衣',
    slot: 'top',
    naturalWidth: 800,
    naturalHeight: 1000,
    image: '/m/item-1.webp',
    z_index: 1,
    pos_x: 310,
    pos_y: 415,
    width: 390,
    height: 488,
    rotation: 12,
    flip_h: true,
    ...overrides,
  }
}

test('layersToInitialPickerItems deduplicates layers and skips missing entries', () => {
  const layers = [
    makeLayer({ clientId: 'a-1', item_id: 'a', name: '白卫衣', slot: 'top', image: '/m/a.webp' }),
    makeLayer({ clientId: 'a-2', item_id: 'a', name: '白卫衣', slot: 'top', image: '/m/a.webp' }),
    makeLayer({ clientId: 'gone', item_id: 'deleted', name: '已删', missing: true }),
    makeLayer({ clientId: 'b-1', item_id: 'b', name: '牛仔裤', slot: 'bottom', image: '/m/b.webp' }),
  ]

  const initial = layersToInitialPickerItems(layers)
  assert.deepEqual(
    initial.map((i) => ({ id: i.id, name: i.name, slot: i.slot, thumb_url: i.thumb_url })),
    [
      { id: 'a', name: '白卫衣', slot: 'top', thumb_url: '/m/a.webp' },
      { id: 'b', name: '牛仔裤', slot: 'bottom', thumb_url: '/m/b.webp' },
    ],
  )
})

test('reconcileCanvasLayers preserves existing transforms, removes deselected items, and places new items cleanly', () => {
  const existingTop = makeLayer({
    clientId: 'top-1-existing',
    item_id: 'top-1',
    name: '浅灰套头卫衣',
    slot: 'top',
    pos_x: 325,
    pos_y: 390,
    width: 410,
    height: 500,
    rotation: -8,
    flip_h: true,
    z_index: 1,
  })
  const existingBottom = makeLayer({
    clientId: 'bottom-1-existing',
    item_id: 'bottom-1',
    name: '工装裤',
    slot: 'bottom',
    pos_x: 540,
    pos_y: 880,
    width: 360,
    height: 540,
    rotation: 0,
    flip_h: false,
    z_index: 2,
  })

  const newOuter = {
    id: 'outer-1',
    name: '黑色皮夹克',
    category: { id: 311, name_zh: '夹克', slot: 'outer' },
    image_dimensions: { w: 900, h: 1200 },
    image_urls: { thumb: '/t/outer-1.webp', medium: '/m/outer-1.webp' },
  }

  // Keep top-1, remove bottom-1, add outer-1
  const res = reconcileCanvasLayers(
    [existingTop, existingBottom],
    [{ id: 'top-1', name: '浅灰套头卫衣', slot: 'top' }, newOuter],
    1700000000000,
    existingBottom.clientId,
  )

  assert.equal(res.layers.length, 2)
  assert.deepEqual(res.layers[0], { ...existingTop, z_index: 1 })
  assert.equal(res.layers[1].item_id, 'outer-1')
  assert.equal(res.layers[1].image, '/m/outer-1.webp')
  assert.equal(res.layers[1].slot, 'outer')
  assert.equal(res.layers[1].z_index, 2)
  assert.equal(res.selectedId, res.layers[1].clientId)
})

test('reconcileCanvasLayers offsets multiple newly added items in the same slot without overlap', () => {
  const tops = [1, 2, 3, 4].map((n) => ({
    id: `top-${n}`,
    name: `上衣 ${n}`,
    category: { id: 111, name_zh: 'T恤', slot: 'top' },
    image_dimensions: { w: 800, h: 1000 },
    image_urls: { medium: `/m/top-${n}.webp` },
  }))

  const res = reconcileCanvasLayers([], tops, 1700000000000)
  assert.equal(res.layers.length, 4)
  assert.equal(res.selectedId, null)

  const coords = new Set(res.layers.map((l) => `${l.pos_x},${l.pos_y}`))
  assert.equal(coords.size, 4, 'every same-slot item should receive a distinct position')
  const clientIds = new Set(res.layers.map((l) => l.clientId))
  assert.equal(clientIds.size, 4, 'every added layer should receive a unique clientId')
})

test('countResultingCanvasLayers accounts for existing duplicate layers when enforcing MAX_CANVAS_LAYERS', () => {
  const existing = [
    makeLayer({ clientId: 'a-1', item_id: 'a' }),
    makeLayer({ clientId: 'a-2', item_id: 'a' }),
    makeLayer({ clientId: 'b-1', item_id: 'b' }),
  ]

  // Keeping a (2 layers) and b (1 layer), adding c (1 layer) => 4 layers total
  assert.equal(countResultingCanvasLayers(existing, ['a', 'b', 'c']), 4)
  // Removing a (drops both duplicate layers), keeping b, adding c => 2 layers total
  assert.equal(countResultingCanvasLayers(existing, ['b', 'c']), 2)
  assert.equal(MAX_CANVAS_LAYERS, 20)
})

test('resolveCanvasPickerSubmitState covers empty, unchanged, clear, add, and update states', () => {
  assert.deepEqual(resolveCanvasPickerSubmitState([], []), {
    canSubmit: false,
    label: '请至少选 1 件',
    changed: false,
  })
  assert.deepEqual(resolveCanvasPickerSubmitState([], ['a', 'b']), {
    canSubmit: true,
    label: '添加到画布（2 件）',
    changed: true,
  })
  assert.deepEqual(resolveCanvasPickerSubmitState(['a', 'b'], ['b', 'a']), {
    canSubmit: false,
    label: '未做修改',
    changed: false,
  })
  assert.deepEqual(resolveCanvasPickerSubmitState(['a', 'b'], []), {
    canSubmit: true,
    label: '清空画布',
    changed: true,
  })
  assert.deepEqual(resolveCanvasPickerSubmitState(['a', 'b'], ['a', 'c', 'd']), {
    canSubmit: true,
    label: '更新画布（3 件）',
    changed: true,
  })
})

test('CanvasPage uses shared CanvasItemPickerSheet (WearItemPicker + BottomSheet) instead of legacy ItemPickerPanel', () => {
  const canvasSrc = readFileSync(resolve(process.cwd(), 'src/pages/Canvas/CanvasPage.tsx'), 'utf-8')
  const sheetSrc = readFileSync(resolve(process.cwd(), 'src/components/outfit/CanvasItemPickerSheet.tsx'), 'utf-8')
  const wearSheetSrc = readFileSync(resolve(process.cwd(), 'src/components/wear/WearLogEditorSheet.tsx'), 'utf-8')

  assert.equal(canvasSrc.includes('ItemPickerPanel'), false)
  assert.equal(canvasSrc.includes('CanvasItemPickerSheet'), true)
  assert.equal(sheetSrc.includes('BottomSheet'), true)
  assert.equal(sheetSrc.includes('sizing="snap"'), true)
  assert.equal(sheetSrc.includes('initialSnap="full"'), true)
  assert.equal(sheetSrc.includes('ItemPickerSheetFrame'), true)
  assert.equal(sheetSrc.includes('WearItemPicker'), true)
  assert.equal(sheetSrc.includes('useSuitableItemIds'), true)
  assert.equal(wearSheetSrc.includes('ItemPickerSheetFrame'), true)
})
