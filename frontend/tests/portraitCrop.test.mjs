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

const crop = await vite.ssrLoadModule('/src/lib/portraitCrop.ts')

after(async () => {
  await vite.close()
})

test('landscape photo with subject on the left pans cleanly to the left edge without blank gaps', () => {
  const natW = 1600
  const natH = 900
  const frameW = 240
  const frameH = 320

  const initial = crop.createInitialCropState(natW, natH)
  assert.equal(initial.cx, 0.5)
  assert.equal(initial.cy, 0.5)
  assert.equal(initial.zoom, 1)
  assert.equal(crop.isDefaultCropState(initial, natW, natH), true)

  const initialRect = crop.computeSourceCropRect(initial, natW, natH)
  assert.ok(Math.abs(initialRect.width - 675) < 1e-6)
  assert.ok(Math.abs(initialRect.height - 900) < 1e-6)
  assert.ok(Math.abs(initialRect.x - 462.5) < 1e-6)
  assert.ok(Math.abs(initialRect.y - 0) < 1e-6)

  // Dragging image to the right (+dx) reveals the left side of the photo inside the 3:4 crop frame.
  const pannedFarLeft = crop.panCropState(initial, 9999, 0, frameW, frameH, natW, natH)
  assert.equal(crop.isDefaultCropState(pannedFarLeft, natW, natH), false)

  const leftRect = crop.computeSourceCropRect(pannedFarLeft, natW, natH)
  assert.ok(Math.abs(leftRect.x - 0) < 1e-6, `expected crop to stop flush at x=0, got ${leftRect.x}`)
  assert.ok(Math.abs(leftRect.width - 675) < 1e-6)
  assert.ok(Math.abs(leftRect.height - 900) < 1e-6)

  // Preview transform must place the image's left edge flush with the crop frame's left edge.
  const preview = crop.computePreviewTransform(pannedFarLeft, frameW, frameH, natW, natH)
  const imageLeftRelativeToFrameCenter = preview.tx - preview.rawWidth / 2
  assert.ok(Math.abs(imageLeftRelativeToFrameCenter - -frameW / 2) < 1e-6)
})

test('tall 9:16 portrait photo initializes with headroom near top and stays strictly inside bounds', () => {
  const natW = 1080
  const natH = 1920
  const initial = crop.createInitialCropState(natW, natH)

  assert.equal(initial.cx, 0.5)
  assert.ok(initial.cy < 0.5 && initial.cy >= 0.375)

  const rect = crop.computeSourceCropRect(initial, natW, natH)
  assert.ok(Math.abs(rect.width - 1080) < 1e-6)
  assert.ok(Math.abs(rect.height - 1440) < 1e-6)
  assert.ok(rect.y >= 0 && rect.y + rect.height <= natH + 1e-6)

  // Panning downward brings the very top of the image flush to y=0.
  const toTop = crop.panCropState(initial, 0, 500, 240, 320, natW, natH)
  const topRect = crop.computeSourceCropRect(toTop, natW, natH)
  assert.ok(Math.abs(topRect.y - 0) < 1e-6)
})

test('focal-point zoom keeps the image point under cursor/pinch anchored without jumping', () => {
  const natW = 2400
  const natH = 1800
  const frameW = 240
  const frameH = 320
  const start = crop.clampCropState({ cx: 0.42, cy: 0.5, zoom: 1.4, rotation: 0 }, natW, natH)

  const anchorX = -36
  const anchorY = 48
  const beforeFrac = crop.getCropFractions(start, natW, natH)
  const beforeImgX = start.cx + (anchorX / frameW) * beforeFrac.fracW
  const beforeImgY = start.cy + (anchorY / frameH) * beforeFrac.fracH

  const zoomed = crop.zoomCropStateAtPoint(start, 2.3, anchorX, anchorY, frameW, frameH, natW, natH)
  const afterFrac = crop.getCropFractions(zoomed, natW, natH)
  const afterImgX = zoomed.cx + (anchorX / frameW) * afterFrac.fracW
  const afterImgY = zoomed.cy + (anchorY / frameH) * afterFrac.fracH

  assert.ok(Math.abs(afterImgX - beforeImgX) < 1e-6)
  assert.ok(Math.abs(afterImgY - beforeImgY) < 1e-6)
  assert.ok(Math.abs(zoomed.zoom - 2.3) < 1e-6)
})

test('90-degree clockwise rotation swaps dimensions, preserves visual center, and cycles after 4 turns', () => {
  const natW = 1600
  const natH = 1200
  const start = crop.clampCropState({ cx: 0.35, cy: 0.45, zoom: 2, rotation: 0 }, natW, natH)

  const r90 = crop.rotateCropStateCW(start, natW, natH)
  assert.equal(r90.rotation, 90)
  assert.deepEqual(crop.getEffectiveDimensions(natW, natH, r90.rotation), { width: 1200, height: 1600 })
  assert.ok(Math.abs(r90.cx - (1 - start.cy)) < 1e-6)
  assert.ok(Math.abs(r90.cy - start.cx) < 1e-6)

  const r180 = crop.rotateCropStateCW(r90, natW, natH)
  const r270 = crop.rotateCropStateCW(r180, natW, natH)
  const r360 = crop.rotateCropStateCW(r270, natW, natH)
  assert.equal(r360.rotation, 0)
  assert.ok(Math.abs(r360.cx - start.cx) < 1e-6)
  assert.ok(Math.abs(r360.cy - start.cy) < 1e-6)
})

test('max zoom and output dimensions respect 3:4 aspect ratio and backend 160px minimum', () => {
  // High-res photo caps zoom at 4x and output at 1200x1600.
  assert.equal(crop.getMaxPortraitZoom(3000, 4000, 0), 4)
  assert.deepEqual(
    crop.computeOutputDimensions(crop.createInitialCropState(3000, 4000), 3000, 4000),
    { width: 1200, height: 1600 },
  )

  // Medium photo does not needlessly upscale.
  assert.deepEqual(
    crop.computeOutputDimensions(crop.createInitialCropState(800, 800), 800, 800),
    { width: 600, height: 800 },
  )

  // Small 200x200 square photo locks max zoom at 1x and exports 180x240 (>= 160px backend threshold).
  assert.equal(crop.getMaxPortraitZoom(200, 200, 0), 1)
  const smallOut = crop.computeOutputDimensions(crop.createInitialCropState(200, 200), 200, 200)
  assert.deepEqual(smallOut, { width: 180, height: 240 })
  assert.ok(Math.min(smallOut.width, smallOut.height) >= crop.PORTRAIT_MIN_SOURCE_DIM)
  assert.equal(smallOut.width / smallOut.height, crop.PORTRAIT_ASPECT)

  // Filename normalization always outputs .jpg.
  assert.equal(crop.normalizeCroppedFilename('IMG_001.HEIC'), 'IMG_001.jpg')
  assert.equal(crop.normalizeCroppedFilename('selfie.webp'), 'selfie.jpg')
  assert.equal(crop.normalizeCroppedFilename(''), 'portrait.jpg')
})

test('crop frame size calculation stays exact 3:4 inside mobile stage bounds', () => {
  const frame = crop.computeCropFrameSize(390, 328, 22)
  assert.ok(frame.width > 0 && frame.height > 0)
  assert.ok(frame.width <= 390 - 44)
  assert.ok(frame.height <= 328 - 44)
  assert.ok(Math.abs(frame.width / frame.height - crop.PORTRAIT_ASPECT) < 0.01)
})

test('MePage wires PortraitCropSheet cleanly without native confirm or re-crop of existing portrait', () => {
  const meSrc = readFileSync(resolve(process.cwd(), 'src/pages/Settings/MePage.tsx'), 'utf-8')
  const sheetSrc = readFileSync(
    resolve(process.cwd(), 'src/components/settings/PortraitCropSheet.tsx'),
    'utf-8',
  )

  assert.ok(meSrc.includes('<PortraitCropSheet'), 'MePage should mount PortraitCropSheet')
  assert.equal(meSrc.includes('window.confirm'), false, 'MePage should not pop browser confirm after crop')
  assert.equal(meSrc.includes('重新裁切'), false, 'existing portrait preview should not expose re-crop')
  assert.equal(meSrc.includes("hasPortrait ? 'opacity-55' : ''"), false, 'gender preference should not dim after uploading portrait')

  assert.ok(sheetSrc.includes('aria-label="重新选择肖像照片"'), 'sheet should host non-inert reselect input')
  assert.equal(sheetSrc.includes('bg-danger/'), false, 'avoid broken Tailwind v3 hex var alpha utilities')
  assert.equal(sheetSrc.includes('border-danger/'), false, 'avoid broken Tailwind v3 hex var alpha utilities')
})
