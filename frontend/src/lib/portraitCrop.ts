export const PORTRAIT_ASPECT = 3 / 4
export const PORTRAIT_MIN_SOURCE_DIM = 160
export const PORTRAIT_MIN_CROP_SHORT_EDGE = 240
export const PORTRAIT_MAX_ZOOM_CAP = 4
export const PORTRAIT_MIN_OUTPUT_HEIGHT = 240
export const PORTRAIT_MAX_OUTPUT_HEIGHT = 1600
export const PORTRAIT_MAX_UPLOAD_BYTES = 20 * 1024 * 1024

export type CropRotation = 0 | 90 | 180 | 270

export interface PortraitCropState {
  /** Normalized horizontal center [0, 1] in the rotated source image. */
  cx: number
  /** Normalized vertical center [0, 1] in the rotated source image. */
  cy: number
  /** Cover-relative zoom factor (>= 1). */
  zoom: number
  /** Clockwise rotation in 90-degree increments. */
  rotation: CropRotation
}

export interface Dimensions {
  width: number
  height: number
}

export interface CropFractions {
  effW: number
  effH: number
  cropW: number
  cropH: number
  fracW: number
  fracH: number
  maxZoom: number
}

export interface PreviewTransform {
  rawWidth: number
  rawHeight: number
  tx: number
  ty: number
  rotation: CropRotation
  scale: number
}

export interface SourceCropRect {
  x: number
  y: number
  width: number
  height: number
}

const DEFAULT_INITIAL_CY = 0.42

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  if (min > max) return (min + max) / 2
  return Math.min(max, Math.max(min, value))
}

export function normalizeRotation(deg: number): CropRotation {
  const normalized = ((Math.round(deg / 90) * 90) % 360 + 360) % 360
  if (normalized === 90 || normalized === 180 || normalized === 270) return normalized
  return 0
}

export function getEffectiveDimensions(
  naturalWidth: number,
  naturalHeight: number,
  rotation: CropRotation,
): Dimensions {
  const safeW = Math.max(1, naturalWidth)
  const safeH = Math.max(1, naturalHeight)
  if (rotation === 90 || rotation === 270) {
    return { width: safeH, height: safeW }
  }
  return { width: safeW, height: safeH }
}

/**
 * Returns the source pixel box covered by the 3:4 crop frame at zoom = 1
 * (the largest 3:4 rectangle that fits inside the rotated source image).
 */
export function getBaseCoverCropSize(
  naturalWidth: number,
  naturalHeight: number,
  rotation: CropRotation,
): Dimensions {
  const { width: effW, height: effH } = getEffectiveDimensions(naturalWidth, naturalHeight, rotation)
  if (effW / effH > PORTRAIT_ASPECT) {
    return { width: effH * PORTRAIT_ASPECT, height: effH }
  }
  return { width: effW, height: effW / PORTRAIT_ASPECT }
}

export function getMaxPortraitZoom(
  naturalWidth: number,
  naturalHeight: number,
  rotation: CropRotation,
): number {
  const base = getBaseCoverCropSize(naturalWidth, naturalHeight, rotation)
  const maxByResolution = base.width / PORTRAIT_MIN_CROP_SHORT_EDGE
  return Math.max(1, Math.min(PORTRAIT_MAX_ZOOM_CAP, maxByResolution))
}

export function getCropFractions(
  state: PortraitCropState,
  naturalWidth: number,
  naturalHeight: number,
): CropFractions {
  const rotation = normalizeRotation(state.rotation)
  const { width: effW, height: effH } = getEffectiveDimensions(naturalWidth, naturalHeight, rotation)
  const base = getBaseCoverCropSize(naturalWidth, naturalHeight, rotation)
  const maxZoom = getMaxPortraitZoom(naturalWidth, naturalHeight, rotation)
  const zoom = clamp(state.zoom, 1, maxZoom)
  const cropW = base.width / zoom
  const cropH = base.height / zoom
  const fracW = clamp(cropW / effW, 0, 1)
  const fracH = clamp(cropH / effH, 0, 1)
  return { effW, effH, cropW, cropH, fracW, fracH, maxZoom }
}

export function clampCropState(
  state: PortraitCropState,
  naturalWidth: number,
  naturalHeight: number,
): PortraitCropState {
  const rotation = normalizeRotation(state.rotation)
  const { fracW, fracH, maxZoom } = getCropFractions(state, naturalWidth, naturalHeight)
  const zoom = clamp(state.zoom, 1, maxZoom)
  const minCx = fracW / 2
  const maxCx = 1 - fracW / 2
  const minCy = fracH / 2
  const maxCy = 1 - fracH / 2
  return {
    cx: clamp(state.cx, minCx, maxCx),
    cy: clamp(state.cy, minCy, maxCy),
    zoom,
    rotation,
  }
}

export function createInitialCropState(
  naturalWidth: number,
  naturalHeight: number,
  rotation: CropRotation = 0,
): PortraitCropState {
  return clampCropState(
    { cx: 0.5, cy: DEFAULT_INITIAL_CY, zoom: 1, rotation },
    naturalWidth,
    naturalHeight,
  )
}

export function isDefaultCropState(
  state: PortraitCropState,
  naturalWidth: number,
  naturalHeight: number,
): boolean {
  if (normalizeRotation(state.rotation) !== 0) return false
  const initial = createInitialCropState(naturalWidth, naturalHeight, 0)
  return (
    Math.abs(state.cx - initial.cx) < 1e-4 &&
    Math.abs(state.cy - initial.cy) < 1e-4 &&
    Math.abs(state.zoom - initial.zoom) < 1e-4
  )
}

export function panCropState(
  state: PortraitCropState,
  dx: number,
  dy: number,
  frameWidth: number,
  frameHeight: number,
  naturalWidth: number,
  naturalHeight: number,
): PortraitCropState {
  if (frameWidth <= 0 || frameHeight <= 0) {
    return clampCropState(state, naturalWidth, naturalHeight)
  }
  const clamped = clampCropState(state, naturalWidth, naturalHeight)
  const { fracW, fracH } = getCropFractions(clamped, naturalWidth, naturalHeight)
  return clampCropState(
    {
      ...clamped,
      cx: clamped.cx - (dx / frameWidth) * fracW,
      cy: clamped.cy - (dy / frameHeight) * fracH,
    },
    naturalWidth,
    naturalHeight,
  )
}

/**
 * Zooms smoothly around a point (anchorX, anchorY) measured in CSS pixels
 * relative to the center of the crop frame.
 */
export function zoomCropStateAtPoint(
  state: PortraitCropState,
  nextZoom: number,
  anchorX: number,
  anchorY: number,
  frameWidth: number,
  frameHeight: number,
  naturalWidth: number,
  naturalHeight: number,
): PortraitCropState {
  const clamped = clampCropState(state, naturalWidth, naturalHeight)
  const cur = getCropFractions(clamped, naturalWidth, naturalHeight)
  const targetZoom = clamp(nextZoom, 1, cur.maxZoom)
  if (frameWidth <= 0 || frameHeight <= 0) {
    return clampCropState({ ...clamped, zoom: targetZoom }, naturalWidth, naturalHeight)
  }
  const next = getCropFractions({ ...clamped, zoom: targetZoom }, naturalWidth, naturalHeight)
  const ax = anchorX / frameWidth
  const ay = anchorY / frameHeight
  const imgX = clamped.cx + ax * cur.fracW
  const imgY = clamped.cy + ay * cur.fracH
  return clampCropState(
    {
      ...clamped,
      zoom: targetZoom,
      cx: imgX - ax * next.fracW,
      cy: imgY - ay * next.fracH,
    },
    naturalWidth,
    naturalHeight,
  )
}

export function rotateCropStateCW(
  state: PortraitCropState,
  naturalWidth: number,
  naturalHeight: number,
): PortraitCropState {
  const clamped = clampCropState(state, naturalWidth, naturalHeight)
  const nextRotation = normalizeRotation(clamped.rotation + 90)
  return clampCropState(
    {
      cx: 1 - clamped.cy,
      cy: clamped.cx,
      zoom: clamped.zoom,
      rotation: nextRotation,
    },
    naturalWidth,
    naturalHeight,
  )
}

export function computeCropFrameSize(
  stageWidth: number,
  stageHeight: number,
  padding = 22,
): Dimensions {
  const availW = Math.max(0, stageWidth - padding * 2)
  const availH = Math.max(0, stageHeight - padding * 2)
  if (availW === 0 || availH === 0) return { width: 0, height: 0 }
  const height = Math.floor(Math.min(availH, availW / PORTRAIT_ASPECT))
  const width = Math.round(height * PORTRAIT_ASPECT)
  return { width, height }
}

export function computePreviewTransform(
  state: PortraitCropState,
  frameWidth: number,
  frameHeight: number,
  naturalWidth: number,
  naturalHeight: number,
): PreviewTransform {
  const clamped = clampCropState(state, naturalWidth, naturalHeight)
  const { fracW, fracH, effW } = getCropFractions(clamped, naturalWidth, naturalHeight)
  const dispW = fracW > 0 ? frameWidth / fracW : frameWidth
  const dispH = fracH > 0 ? frameHeight / fracH : frameHeight
  const scale = effW > 0 ? dispW / effW : 1
  return {
    rawWidth: Math.max(1, naturalWidth) * scale,
    rawHeight: Math.max(1, naturalHeight) * scale,
    tx: (0.5 - clamped.cx) * dispW,
    ty: (0.5 - clamped.cy) * dispH,
    rotation: clamped.rotation,
    scale,
  }
}

export function computeSourceCropRect(
  state: PortraitCropState,
  naturalWidth: number,
  naturalHeight: number,
): SourceCropRect {
  const clamped = clampCropState(state, naturalWidth, naturalHeight)
  const { effW, effH, cropW, cropH } = getCropFractions(clamped, naturalWidth, naturalHeight)
  return {
    x: clamped.cx * effW - cropW / 2,
    y: clamped.cy * effH - cropH / 2,
    width: cropW,
    height: cropH,
  }
}

export function computeOutputDimensions(
  state: PortraitCropState,
  naturalWidth: number,
  naturalHeight: number,
): Dimensions {
  const clamped = clampCropState(state, naturalWidth, naturalHeight)
  const { cropH } = getCropFractions(clamped, naturalWidth, naturalHeight)
  const boundedH = clamp(cropH, PORTRAIT_MIN_OUTPUT_HEIGHT, PORTRAIT_MAX_OUTPUT_HEIGHT)
  const height = Math.max(PORTRAIT_MIN_OUTPUT_HEIGHT, Math.round(boundedH / 4) * 4)
  const width = (height * 3) / 4
  return { width, height }
}

export function normalizeCroppedFilename(filename?: string): string {
  const base = (filename || 'portrait').replace(/\.[^/.]+$/, '').trim() || 'portrait'
  return `${base}.jpg`
}

export async function exportCroppedPortrait(
  source: HTMLImageElement,
  state: PortraitCropState,
  filename?: string,
  quality = 0.9,
): Promise<File> {
  const naturalW = source.naturalWidth
  const naturalH = source.naturalHeight
  if (!naturalW || !naturalH) {
    throw new Error('图片尚未加载完成，请重试')
  }

  const clamped = clampCropState(state, naturalW, naturalH)
  const { effW, effH, cropW } = getCropFractions(clamped, naturalW, naturalH)
  const { width: outW, height: outH } = computeOutputDimensions(clamped, naturalW, naturalH)
  const exportScale = outW / cropW

  const canvas = document.createElement('canvas')
  canvas.width = outW
  canvas.height = outH
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('当前浏览器不支持画布裁切，请重试')
  }

  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, outW, outH)

  ctx.save()
  ctx.translate(outW / 2, outH / 2)
  ctx.translate((0.5 - clamped.cx) * effW * exportScale, (0.5 - clamped.cy) * effH * exportScale)
  ctx.rotate((clamped.rotation * Math.PI) / 180)
  ctx.drawImage(
    source,
    (-naturalW * exportScale) / 2,
    (-naturalH * exportScale) / 2,
    naturalW * exportScale,
    naturalH * exportScale,
  )
  ctx.restore()

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
  if (!blob) {
    throw new Error('导出裁切图片失败，请重试')
  }

  return new File([blob], normalizeCroppedFilename(filename), { type: 'image/jpeg' })
}
