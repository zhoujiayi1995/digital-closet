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
  FALLBACK_RENDER_SCENE_PRESETS,
  filterVisibleRenders,
  readRenderModePref,
  readUsePortraitPref,
  resolveAdjacentRenderId,
  resolveInitialRenderMode,
  resolveInitialUsePortrait,
  resolveNextPreviewIdAfterDelete,
  resolvePreviewRender,
  resolveRenderScenePresets,
  writeRenderModePref,
  writeUsePortraitPref,
} = await vite.ssrLoadModule('/src/lib/renderScenes.ts')
const { shouldSuppressJobToast } = await vite.ssrLoadModule('/src/components/ui/AiJobDock.tsx')
const { useAiJobStore } = await vite.ssrLoadModule('/src/stores/aiJobStore.ts')

after(async () => {
  await vite.close()
})

test('fallback render scene presets cover both modes cleanly with unique keys', () => {
  for (const mode of ['flatlay', 'model']) {
    const list = FALLBACK_RENDER_SCENE_PRESETS[mode]
    assert.equal(list.length, 6)
    const keys = new Set(list.map((item) => item.key))
    assert.equal(keys.size, list.length)
    for (const item of list) {
      assert.ok(item.key.length > 0)
      assert.ok(item.label_zh.length > 0)
      assert.ok(item.short_desc_zh.length > 0)
    }
  }

  const flatlayKeys = new Set(FALLBACK_RENDER_SCENE_PRESETS.flatlay.map((p) => p.key))
  for (const modelPreset of FALLBACK_RENDER_SCENE_PRESETS.model) {
    assert.equal(flatlayKeys.has(modelPreset.key), false)
  }
})

test('resolveRenderScenePresets prefers API dictionary presets and safely falls back', () => {
  assert.deepEqual(resolveRenderScenePresets(undefined, 'flatlay'), FALLBACK_RENDER_SCENE_PRESETS.flatlay)
  assert.deepEqual(resolveRenderScenePresets({ render_scene_presets: {} }, 'model'), FALLBACK_RENDER_SCENE_PRESETS.model)

  const customApi = [
    { key: 'city_architectural', label_zh: '城市建筑', short_desc_zh: '测试', category: 'location', tone: 'mid' },
  ]
  assert.deepEqual(
    resolveRenderScenePresets({ render_scene_presets: { model: customApi } }, 'model'),
    customApi,
  )
  assert.deepEqual(
    resolveRenderScenePresets({ render_scene_presets: { model: customApi } }, 'flatlay'),
    FALLBACK_RENDER_SCENE_PRESETS.flatlay,
  )
})

test('usePortrait preference persists per user and falls back to latest model render', () => {
  const store = new Map()
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  }

  assert.equal(readUsePortraitPref('user-a'), null)
  assert.equal(resolveInitialUsePortrait(null, [{ mode: 'flatlay', used_portrait: false }]), false)
  assert.equal(resolveInitialUsePortrait(null, [{ mode: 'model', used_portrait: true }]), true)

  writeUsePortraitPref('user-a', true)
  assert.equal(readUsePortraitPref('user-a'), true)
  assert.equal(readUsePortraitPref('user-b'), null)
  assert.equal(resolveInitialUsePortrait(readUsePortraitPref('user-a'), [{ mode: 'model', used_portrait: false }]), true)

  writeUsePortraitPref('user-a', false)
  assert.equal(readUsePortraitPref('user-a'), false)
  assert.equal(resolveInitialUsePortrait(readUsePortraitPref('user-a'), [{ mode: 'model', used_portrait: true }]), false)
})

test('AI render sheet aligns with CityPickerModal BottomSheet, keeps equal mode switcher, and supports cover/delete UI', () => {
  const src = readFileSync(resolve(process.cwd(), 'src/pages/Canvas/CanvasPage.tsx'), 'utf-8')
  const primitivesSrc = readFileSync(resolve(process.cwd(), 'src/components/ui/primitives.tsx'), 'utf-8')
  const groupIdx = src.indexOf('aria-label="效果图模式"')
  assert.notEqual(groupIdx, -1, 'expected mode switcher group in CanvasPage.tsx')
  const controls = src.slice(groupIdx, src.indexOf('className="btn-violet w-full"', groupIdx))
  assert.equal(controls.includes("mode === 'flatlay' ? 'chip-violet-on' : ''"), true)
  assert.equal(controls.includes("mode === 'model' ? 'chip-violet-on' : ''"), true)
  assert.equal(controls.includes("!activePreset ? 'chip-violet-on' : ''"), true)
  assert.equal(controls.includes("selected ? 'chip-violet-on' : ''"), true)
  assert.equal(controls.match(/className="settings-switch"\s+data-tone="violet"/g)?.length, 2)
  assert.equal(src.includes('scene_hint'), false)
  assert.equal(src.includes('<BottomSheet'), true)
  assert.equal(src.includes('ariaLabelledBy="ai-render-sheet-title"'), true)
  assert.equal(src.includes('<div className="label">AI LOOKBOOK</div>'), false)
  assert.equal(src.includes('flex-auto min-h-0 overflow-y-auto overscroll-contain'), true)
  assert.equal(src.includes('基于画布中的真实单品生成高保真杂志大片'), false)
  assert.equal(src.includes('filterVisibleRenders'), true)
  assert.equal(src.includes("r.status === 'failed'"), false)
  assert.equal(src.includes('outfitsApi.deleteAiRender'), true)
  assert.equal(src.includes('当前封面'), true)
  assert.match(src, /<ConfirmDialog\s+open=\{open && confirmDeleteId !== null[\s\S]*删除后将恢复拼贴封面/)
  assert.equal(src.includes('btn-ghost flex-1 min-h-[42px]'), true)
  assert.equal(src.includes('data-tone="lime"'), true)
  assert.equal(src.includes('使用我的个人肖像'), true)
  assert.equal(src.includes('去「我的」上传 →'), true)
  assert.equal(src.includes('AI 上身将参考个人档案'), false)
  assert.equal(src.includes('已停用肖像'), false)
  assert.equal(src.includes('含个人肖像'), false)
  assert.equal(src.includes('取消勾选则使用通用模特'), false)
  assert.equal(src.includes('本人上身'), false)
  assert.equal(src.includes('border-accent-violet'), true)
  assert.equal(src.includes('data-tone="violet"'), true)
  assert.equal(src.includes('aria-label="已生成效果图切换"'), true)
  assert.equal(src.includes('已生成记录 ('), false)
  assert.equal(src.includes('点缩略图预览并切换封面'), false)
  assert.equal(src.includes('color-mix(in_srgb,var(--accent-violet)_55%'), false)
  assert.equal(primitivesSrc.includes('relative isolate ${surfaceClass}'), true)
})

test('resolvePreviewRender prefers featured cover by default and honors explicit selection', () => {
  const renders = [
    { id: 'r3', status: 'succeeded', is_featured: false },
    { id: 'r2', status: 'succeeded', is_featured: true },
    { id: 'r1', status: 'succeeded', is_featured: false },
  ]
  assert.equal(resolvePreviewRender(renders, null, false)?.id, 'r2')
  assert.equal(resolvePreviewRender(renders, 'r1', false)?.id, 'r1')
  assert.equal(resolvePreviewRender(renders, null, true), undefined)
  assert.equal(resolvePreviewRender(renders, 'r3', true)?.id, 'r3')

  const noFeatured = [
    { id: 'q1', status: 'processing', is_featured: false },
    { id: 'r3', status: 'succeeded', is_featured: false },
    { id: 'r2', status: 'succeeded', is_featured: false },
  ]
  assert.equal(resolvePreviewRender(noFeatured, null, false)?.id, 'r3')
  assert.equal(resolvePreviewRender(noFeatured, 'q1', true), undefined)
})

test('resolveNextPreviewIdAfterDelete picks adjacent remaining render or null when empty', () => {
  const renders = [
    { id: 'r3', status: 'succeeded', is_featured: false },
    { id: 'r2', status: 'succeeded', is_featured: true },
    { id: 'r1', status: 'succeeded', is_featured: false },
  ]
  assert.equal(resolveNextPreviewIdAfterDelete(renders, 'r2'), 'r1')
  assert.equal(resolveNextPreviewIdAfterDelete(renders, 'r3'), 'r2')
  assert.equal(resolveNextPreviewIdAfterDelete(renders, 'r1'), 'r2')
  assert.equal(resolveNextPreviewIdAfterDelete([{ id: 'only', status: 'succeeded', is_featured: true }], 'only'), null)
  assert.equal(resolveNextPreviewIdAfterDelete(renders, 'unknown'), 'r2')
})

test('resolveAdjacentRenderId navigates safely with boundary clamping and fallbacks', () => {
  const renders = [{ id: 'r3' }, { id: 'r2' }, { id: 'r1' }]
  assert.equal(resolveAdjacentRenderId([], 'r1', -1), null)
  assert.equal(resolveAdjacentRenderId([{ id: 'only' }], 'only', 1), null)
  assert.equal(resolveAdjacentRenderId(renders, 'r3', -1), null)
  assert.equal(resolveAdjacentRenderId(renders, 'r3', 1), 'r2')
  assert.equal(resolveAdjacentRenderId(renders, 'r2', -1), 'r3')
  assert.equal(resolveAdjacentRenderId(renders, 'r2', 1), 'r1')
  assert.equal(resolveAdjacentRenderId(renders, 'r1', 1), null)
  assert.equal(resolveAdjacentRenderId(renders, 'r1', -1), 'r2')
  assert.equal(resolveAdjacentRenderId(renders, 'unknown', 1), 'r3')
  assert.equal(resolveAdjacentRenderId(renders, null, -1), 'r3')
})

test('filterVisibleRenders drops failed records while keeping active and succeeded ones', () => {
  const input = [
    { id: '1', mode: 'model', status: 'processing', used_portrait: true },
    { id: '2', mode: 'model', status: 'failed', used_portrait: true },
    { id: '3', mode: 'flatlay', status: 'queued', used_portrait: false },
    { id: '4', mode: 'model', status: 'succeeded', used_portrait: false },
  ]
  assert.deepEqual(
    filterVisibleRenders(input).map((r) => r.id),
    ['1', '3', '4'],
  )
  assert.equal(
    resolveInitialUsePortrait(null, [
      { mode: 'model', status: 'failed', used_portrait: true },
      { mode: 'model', status: 'succeeded', used_portrait: false },
    ]),
    false,
  )
})

test('AI render sheet auto-closes after enqueue, avoids submit-time preview flicker, and uses concise label', () => {
  const src = readFileSync(resolve(process.cwd(), 'src/pages/Canvas/CanvasPage.tsx'), 'utf-8')
  const triggerIdx = src.indexOf('async function triggerRender()')
  assert.notEqual(triggerIdx, -1, 'expected triggerRender in CanvasPage.tsx')
  const triggerBody = src.slice(triggerIdx, triggerIdx + 1500)
  assert.equal(triggerBody.includes("void qc.invalidateQueries({ queryKey: ['outfit-renders', outfitId] })"), true)
  assert.equal(triggerBody.includes('onClose()'), true)
  assert.equal(src.includes('const showLiveStage =\n    hasActiveRender &&'), true)
  assert.equal(src.includes("'AI渲染中'"), true)
  assert.equal(src.includes('AI 后台渲染中（可关闭弹窗）'), false)
  assert.equal(src.includes('当前渲染模式'), false)
  assert.equal(src.includes('第三方生图服务'), false)
  assert.equal(src.includes('按穿搭自动选景'), false)
  assert.equal(src.includes('readRenderModePref'), true)
  assert.equal(src.includes('writeRenderModePref'), true)
})

test('render mode preference persists per user and falls back to latest visible render', () => {
  const store = new Map()
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  }

  assert.equal(readRenderModePref('user-a'), null)
  assert.equal(resolveInitialRenderMode(null, []), 'flatlay')
  assert.equal(
    resolveInitialRenderMode(null, [
      { mode: 'model', status: 'failed' },
      { mode: 'flatlay', status: 'succeeded' },
    ]),
    'flatlay',
  )
  assert.equal(resolveInitialRenderMode(null, [{ mode: 'model', status: 'succeeded' }]), 'model')

  writeRenderModePref('user-a', 'model')
  assert.equal(readRenderModePref('user-a'), 'model')
  assert.equal(readRenderModePref('user-b'), null)
  assert.equal(resolveInitialRenderMode(readRenderModePref('user-a'), [{ mode: 'flatlay', status: 'succeeded' }]), 'model')

  writeRenderModePref('user-a', 'flatlay')
  assert.equal(readRenderModePref('user-a'), 'flatlay')
  assert.equal(resolveInitialRenderMode(readRenderModePref('user-a'), [{ mode: 'model', status: 'succeeded' }]), 'flatlay')
})

test('outfit render toasts stay visible on canvas when render sheet is closed and clear on reset', () => {
  const toast = { jobType: 'outfit_ai_render', targetId: 'outfit-1' }
  assert.equal(shouldSuppressJobToast(toast, '/canvas', '?outfit=outfit-1', null), false)
  assert.equal(shouldSuppressJobToast(toast, '/canvas', '?outfit=outfit-1', 'outfit-1'), true)
  assert.equal(shouldSuppressJobToast(toast, '/canvas', '?outfit=outfit-1', 'outfit-2'), false)
  assert.equal(shouldSuppressJobToast(toast, '/canvas', '?outfit=outfit-2', 'outfit-1'), false)
  assert.equal(shouldSuppressJobToast(toast, '/outfits', '', 'outfit-1'), false)

  assert.equal(
    shouldSuppressJobToast({ jobType: 'segmentation', targetId: 'item-1' }, '/wardrobe', '', null),
    true,
  )
  assert.equal(
    shouldSuppressJobToast({ jobType: 'segmentation', targetId: 'item-1' }, '/outfits', '', null),
    false,
  )

  useAiJobStore.getState().setActiveRenderSheetOutfitId('outfit-1')
  assert.equal(useAiJobStore.getState().activeRenderSheetOutfitId, 'outfit-1')
  useAiJobStore.getState().clearAll()
  assert.equal(useAiJobStore.getState().activeRenderSheetOutfitId, null)
})

test('MePage puts concise render quality toggle inside advanced options and moves daily prompt note into popover', () => {
  const src = readFileSync(resolve(process.cwd(), 'src/pages/Settings/MePage.tsx'), 'utf-8')
  const popoverStart = src.indexOf('label="云端 AI 说明"')
  const popoverEnd = src.indexOf('</InfoPopover>', popoverStart)
  assert.notEqual(popoverStart, -1)
  assert.notEqual(popoverEnd, -1)
  const popoverBody = src.slice(popoverStart, popoverEnd)

  assert.equal(popoverBody.includes('每日自动准备顾问推荐提问'), true)
  assert.equal(src.includes('gpt-image-'), false)
  assert.equal(src.includes('render_standard_model'), false)
  assert.equal(src.includes('render_high_model'), false)
  assert.equal(src.includes('速度快 · 不易超时'), false)

  const advancedIdx = src.indexOf('今日额度与高级选项')
  const renderToggleIdx = src.indexOf('aria-label="AI 渲染图"')
  const dailyToggleIdx = src.indexOf('后台生成每日提问')
  assert.ok(advancedIdx !== -1 && renderToggleIdx > advancedIdx, 'AI render quality toggle should live inside advanced options')
  assert.ok(dailyToggleIdx > advancedIdx)
  assert.equal(src.slice(dailyToggleIdx, dailyToggleIdx + 900).includes('每日自动准备顾问推荐提问'), false)
})
