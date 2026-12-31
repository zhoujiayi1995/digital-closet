import { averageHex } from './colorSample'
import { UPLOAD_SLOT_LIST } from './slots'

const NAME_MAX = 50

/** Palette mirrors backend color names used by auto item titles. Pattern colors are omitted. */
const WARDROBE_COLORS: { name: string; hex: string }[] = [
  { name: '白色', hex: '#FFFFFF' },
  { name: '米白', hex: '#F5F1E8' },
  { name: '浅灰', hex: '#D4D4D4' },
  { name: '中灰', hex: '#909090' },
  { name: '深灰', hex: '#4A4A4A' },
  { name: '黑色', hex: '#1A1A1A' },
  { name: '米色', hex: '#E8DCC8' },
  { name: '卡其', hex: '#C3B091' },
  { name: '驼色', hex: '#B08D57' },
  { name: '棕色', hex: '#7A5230' },
  { name: '深棕', hex: '#4A3223' },
  { name: '正红', hex: '#C8102E' },
  { name: '酒红', hex: '#722F37' },
  { name: '珊瑚色', hex: '#F08080' },
  { name: '粉色', hex: '#F4C2C2' },
  { name: '浅粉', hex: '#FADADD' },
  { name: '玫红', hex: '#C2185B' },
  { name: '橙色', hex: '#E8703A' },
  { name: '姜黄', hex: '#C99A2E' },
  { name: '黄色', hex: '#F2D024' },
  { name: '浅黄', hex: '#F7EBA0' },
  { name: '芥末黄', hex: '#A5852B' },
  { name: '绿色', hex: '#4A7C3F' },
  { name: '浅绿', hex: '#A8C69F' },
  { name: '薄荷绿', hex: '#B8E0D2' },
  { name: '军绿', hex: '#6B7245' },
  { name: '墨绿', hex: '#2E4A38' },
  { name: '浅蓝', hex: '#B8D4E8' },
  { name: '天蓝', hex: '#6FA8DC' },
  { name: '蓝色', hex: '#2E5C8A' },
  { name: '牛仔蓝', hex: '#4A6D8C' },
  { name: '藏青', hex: '#1F2A44' },
  { name: '宝蓝', hex: '#1F45A0' },
  { name: '紫色', hex: '#6B4C8A' },
  { name: '浅紫', hex: '#C5B3D9' },
  { name: '深紫', hex: '#3E2A56' },
  { name: '金色', hex: '#C9A227' },
  { name: '银色', hex: '#C0C0C0' },
]

function srgbToLinear(channel: number): number {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const rl = srgbToLinear(r)
  const gl = srgbToLinear(g)
  const bl = srgbToLinear(b)
  const x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047
  const y = rl * 0.2126729 + gl * 0.7151522 + bl * 0.072175
  const z = (rl * 0.0193339 + gl * 0.119192 + bl * 0.9503041) / 1.08883
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  const fx = f(x)
  const fy = f(y)
  const fz = f(z)
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}

function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace('#', '')
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)]
}

const COLOR_LABS = WARDROBE_COLORS.map((color) => ({
  name: color.name,
  lab: rgbToLab(...hexToRgb(color.hex)),
}))

export function nearestWardrobeColorName(r: number, g: number, b: number): string {
  const sample = rgbToLab(r, g, b)
  let bestName = '中灰'
  let bestDistance = Number.POSITIVE_INFINITY
  for (const color of COLOR_LABS) {
    const distance =
      (sample[0] - color.lab[0]) ** 2 + (sample[1] - color.lab[1]) ** 2 + (sample[2] - color.lab[2]) ** 2
    if (distance < bestDistance) {
      bestDistance = distance
      bestName = color.name
    }
  }
  return bestName
}

export function defaultUploadItemName({
  colorName,
  categoryId,
}: {
  colorName?: string | null
  categoryId?: number | null
}): string {
  const categoryLabel =
    UPLOAD_SLOT_LIST.find((slot) => slot.categoryId === categoryId)?.label || '单品'
  const color = (colorName || '').trim()
  return `${color}${categoryLabel}`.slice(0, NAME_MAX)
}

export function resolveUploadItemName({
  customName,
  colorName,
  categoryId,
}: {
  customName?: string | null
  colorName?: string | null
  categoryId?: number | null
}): string {
  const custom = (customName || '').trim()
  if (custom) return custom.slice(0, NAME_MAX)
  return defaultUploadItemName({ colorName, categoryId })
}

export function normalizeUploadItemName(value: string | null | undefined): string | null {
  const trimmed = (value || '').trim().slice(0, NAME_MAX)
  return trimmed || null
}

/** Sample the photo center so a light backdrop is less likely to decide the default name. */
export async function sampleUploadColorName(file: File): Promise<string | null> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null
  try {
    const bitmap = await createImageBitmap(file)
    const canvas = document.createElement('canvas')
    const size = 48
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) {
      bitmap.close()
      return null
    }
    const cropW = Math.max(1, bitmap.width * 0.56)
    const cropH = Math.max(1, bitmap.height * 0.56)
    const sx = (bitmap.width - cropW) / 2
    const sy = (bitmap.height - cropH) / 2
    ctx.drawImage(bitmap, sx, sy, cropW, cropH, 0, 0, size, size)
    bitmap.close()
    const hex = averageHex(ctx.getImageData(0, 0, size, size).data)
    if (!hex) return null
    const [r, g, b] = hexToRgb(hex)
    return nearestWardrobeColorName(r, g, b)
  } catch {
    return null
  }
}
