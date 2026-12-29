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

const { isDefaultOutfitName, fallbackDefaultOutfitName } = await vite.ssrLoadModule('/src/lib/outfitName.ts')
const { shouldResetScroll } = await vite.ssrLoadModule('/src/components/layout/PageScrollReset.ts')

after(async () => {
  await vite.close()
})

const canvasSrc = readFileSync(resolve(process.cwd(), 'src/pages/Canvas/CanvasPage.tsx'), 'utf-8')
const renderStart = canvasSrc.indexOf('\n  return (\n    <div')
const renderEnd = canvasSrc.indexOf('interface OutfitRenderEntry')
const renderSrc = canvasSrc.slice(renderStart, renderEnd)

test('new pages and copied canvases start below the status bar without losing list or history positions', () => {
  const list = { pathname: '/outfits', search: '' }
  const canvas = { pathname: '/canvas', search: '?outfit=1' }
  assert.equal(shouldResetScroll(list, canvas, 'PUSH'), true)
  assert.equal(shouldResetScroll(canvas, { ...canvas, search: '?outfit=2' }, 'REPLACE'), true)
  assert.equal(shouldResetScroll(canvas, { ...canvas, search: '?outfit=1&ai_render=1' }, 'PUSH'), false)
  assert.equal(shouldResetScroll(canvas, list, 'POP'), false)
  assert.equal(shouldResetScroll(list, { ...list, search: '?occasion=casual' }, 'PUSH'), false)
  assert.equal(shouldResetScroll(list, { pathname: '/wardrobe', search: '' }, 'PUSH'), true)
})

test('outfit name input is promoted above canvas stage with dynamic default placeholder and no mode badge', () => {
  const titleIdx = renderSrc.indexOf('aria-label="搭配名称"')
  const stageIdx = renderSrc.indexOf('<Stage')
  assert.notEqual(titleIdx, -1, 'expected outfit name input in CanvasPage.tsx')
  assert.notEqual(stageIdx, -1, 'expected Konva Stage in CanvasPage.tsx')
  assert.ok(titleIdx < stageIdx, 'expected outfit name input to appear before the canvas stage')
  assert.ok(renderSrc.includes('placeholder={namePlaceholder}'), 'outfit name should use dynamic default placeholder')
  assert.equal(renderSrc.includes("store.outfitId ? 'EDIT' : 'CANVAS'"), false, 'top bar should not render EDIT/CANVAS badge')
})

test('undo and redo controls are mounted on the canvas stage rather than in the top bar', () => {
  const headerEnd = renderSrc.indexOf('</header>')
  const stageStart = renderSrc.indexOf('ref={stageWrapRef}')
  const historyIdx = renderSrc.indexOf('aria-label="画布撤销与重做"')
  const layerBarIdx = renderSrc.indexOf('{/* 选中单品图层操作条 */}')

  assert.notEqual(headerEnd, -1)
  assert.notEqual(stageStart, -1)
  assert.notEqual(historyIdx, -1)
  assert.notEqual(layerBarIdx, -1)

  const headerSlice = renderSrc.slice(0, headerEnd)
  assert.equal(headerSlice.includes('aria-label="撤销"'), false, 'top bar should not contain undo button')
  assert.equal(headerSlice.includes('aria-label="重做"'), false, 'top bar should not contain redo button')
  assert.ok(historyIdx > stageStart && historyIdx < layerBarIdx, 'undo/redo capsule should sit inside the canvas stage')
})

test('backdrop picker is isolated and canvas uses main-page streetwear sticker-card styling', () => {
  assert.equal(canvasSrc.includes('背景设置'), false, 'legacy catch-all "背景设置" label should be removed')
  assert.equal(canvasSrc.includes('metaOpen'), false, 'legacy catch-all metaOpen state should be removed')
  assert.equal(renderSrc.includes('border-line-strong/'), false, 'avoid broken Tailwind v3 hex var alpha borders')
  assert.equal(renderSrc.includes('border-danger/'), false, 'avoid broken Tailwind v3 hex var alpha danger borders')
  assert.equal(renderSrc.includes('点选单品可缩放'), false, 'unselected canvas helper text should be removed')
  assert.equal(renderSrc.includes('支持多件叠搭'), false, 'empty canvas helper text should be removed')

  const backdropStart = renderSrc.indexOf('key="canvas-backdrop-picker"')
  const backdropEnd = renderSrc.indexOf('</AnimatePresence>', backdropStart)
  const backdropSection = renderSrc.slice(backdropStart, backdropEnd)
  assert.ok(backdropSection.includes('画布背景风格'))
  assert.equal(backdropSection.includes('aria-label="搭配名称"'), false)
  assert.equal(backdropSection.includes('occasionsDict'), false)
  assert.equal(backdropSection.includes('复制这套搭配'), false)
  assert.equal(backdropSection.includes('删除搭配'), false)

  assert.ok(renderSrc.includes('data-tone="lime"'), 'add garment button should carry the signature lime tone')
  assert.ok(renderSrc.includes('aria-label="适用场合" className="sticker-card'), 'occasions should use streetwear sticker-card')
})

test('occasion tags sit outside backdrop picker and management actions sit below them', () => {
  const backdropEnd = renderSrc.indexOf('</AnimatePresence>', renderSrc.indexOf('key="canvas-backdrop-picker"'))
  const occasionsIdx = renderSrc.indexOf('aria-label="适用场合"')
  const duplicateIdx = renderSrc.indexOf('复制这套搭配')
  const deleteIdx = renderSrc.indexOf('删除搭配')

  assert.ok(occasionsIdx > backdropEnd)
  assert.ok(duplicateIdx > occasionsIdx)
  assert.ok(deleteIdx > occasionsIdx)
})

test('default outfit name helpers recognize new and legacy defaults without flagging custom titles', () => {
  assert.equal(isDefaultOutfitName(''), true)
  assert.equal(isDefaultOutfitName('灵感搭配1 12-28'), true)
  assert.equal(isDefaultOutfitName('灵感搭配12 01-05'), true)
  assert.equal(isDefaultOutfitName('灵感搭配 12-28 14:15'), true)
  assert.equal(isDefaultOutfitName('灵感组合 12-28'), true)
  assert.equal(isDefaultOutfitName('未命名搭配 12-28'), true)
  assert.equal(isDefaultOutfitName('周五通勤全黑'), false)
  assert.equal(isDefaultOutfitName('灵感搭配我的最爱'), false)

  assert.equal(fallbackDefaultOutfitName('2026-12-28'), '灵感搭配1 12-28')
  assert.equal(fallbackDefaultOutfitName('invalid'), '灵感搭配1')
})
