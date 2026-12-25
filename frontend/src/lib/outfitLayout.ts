export const CANVAS_WIDTH = 1080
export const CANVAS_HEIGHT = 1440

export type BackdropTone = 'dark' | 'light'
export type BackdropGroup = 'grid' | 'concrete' | 'neon' | 'metal' | 'matte'

export interface BackdropGroupMeta {
  group: BackdropGroup
  label: string
  code: string
  darkKey: string
  lightKey: string
}

export interface BackdropInfo {
  key: string
  group: BackdropGroup
  tone: BackdropTone
  label: string
  shortLabel: string
  fallbackHex: string
  url: string
  swatchBackground: string
  swatchBackgroundSize?: string
}

export const DEFAULT_DARK_BACKDROP = 'grid_dark'
export const DEFAULT_LIGHT_BACKDROP = 'grid_light'

export const BACKDROP_GROUPS: BackdropGroupMeta[] = [
  { group: 'grid', label: '切割垫', code: 'GRID', darkKey: 'grid_dark', lightKey: 'grid_light' },
  { group: 'concrete', label: '水泥棚', code: 'CONCRETE', darkKey: 'concrete_dark', lightKey: 'concrete_light' },
  { group: 'neon', label: '霓虹墙', code: 'NEON', darkKey: 'neon_dark', lightKey: 'neon_light' },
  { group: 'metal', label: '金属板', code: 'METAL', darkKey: 'metal_dark', lightKey: 'metal_light' },
  { group: 'matte', label: '极简棚', code: 'MATTE', darkKey: 'matte_dark', lightKey: 'matte_light' },
]

export const BACKDROPS: BackdropInfo[] = [
  {
    key: 'grid_dark',
    group: 'grid',
    tone: 'dark',
    label: '暗黑切割垫',
    shortLabel: '切割垫',
    fallbackHex: '#13161F',
    url: '/backdrops/grid_dark.webp',
    swatchBackground:
      'radial-gradient(circle at 22% 22%, rgba(200,255,46,0.9) 0 1.5px, transparent 2px), linear-gradient(to right, rgba(255,255,255,0.2) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.2) 1px, transparent 1px), linear-gradient(155deg, #1d2230 0%, #10131b 100%)',
    swatchBackgroundSize: '100% 100%, 7px 7px, 7px 7px, 100% 100%',
  },
  {
    key: 'grid_light',
    group: 'grid',
    tone: 'light',
    label: '潮白切割垫',
    shortLabel: '切割垫',
    fallbackHex: '#F2F1EC',
    url: '/backdrops/grid_light.webp',
    swatchBackground:
      'radial-gradient(circle at 22% 22%, rgba(124,186,0,0.95) 0 1.5px, transparent 2px), linear-gradient(to right, rgba(17,18,22,0.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(17,18,22,0.18) 1px, transparent 1px), linear-gradient(155deg, #faf9f5 0%, #e7e5dc 100%)',
    swatchBackgroundSize: '100% 100%, 7px 7px, 7px 7px, 100% 100%',
  },
  {
    key: 'concrete_dark',
    group: 'concrete',
    tone: 'dark',
    label: '暗黑水泥',
    shortLabel: '水泥棚',
    fallbackHex: '#1D2027',
    url: '/backdrops/concrete_dark.webp',
    swatchBackground:
      'radial-gradient(circle at 28% 24%, rgba(145,156,178,0.38) 0%, transparent 58%), radial-gradient(circle at 76% 78%, rgba(12,14,19,0.72) 0%, transparent 62%), url(/backdrops/concrete_dark.webp)',
    swatchBackgroundSize: '100% 100%, 100% 100%, cover',
  },
  {
    key: 'concrete_light',
    group: 'concrete',
    tone: 'light',
    label: '潮灰水泥',
    shortLabel: '水泥棚',
    fallbackHex: '#D6D9DF',
    url: '/backdrops/concrete_light.webp',
    swatchBackground:
      'radial-gradient(circle at 26% 24%, rgba(255,255,255,0.45) 0%, transparent 56%), radial-gradient(circle at 78% 82%, rgba(132,140,156,0.38) 0%, transparent 62%), url(/backdrops/concrete_light.webp)',
    swatchBackgroundSize: '100% 100%, 100% 100%, cover',
  },
  {
    key: 'neon_dark',
    group: 'neon',
    tone: 'dark',
    label: '霓虹暗墙',
    shortLabel: '霓虹墙',
    fallbackHex: '#141824',
    url: '/backdrops/neon_dark.webp',
    swatchBackground:
      'radial-gradient(circle at 14% 16%, rgba(200,255,46,0.88) 0%, transparent 52%), radial-gradient(circle at 86% 18%, rgba(0,240,255,0.8) 0%, transparent 52%), radial-gradient(circle at 16% 86%, rgba(168,85,247,0.85) 0%, transparent 54%), radial-gradient(circle at 86% 86%, rgba(255,42,133,0.82) 0%, transparent 54%)',
  },
  {
    key: 'neon_light',
    group: 'neon',
    tone: 'light',
    label: '荧光潮墙',
    shortLabel: '霓虹墙',
    fallbackHex: '#ECEAE2',
    url: '/backdrops/neon_light.webp',
    swatchBackground:
      'radial-gradient(circle at 14% 16%, rgba(176,242,18,0.92) 0%, transparent 54%), radial-gradient(circle at 86% 18%, rgba(0,198,232,0.74) 0%, transparent 54%), radial-gradient(circle at 16% 86%, rgba(147,51,234,0.58) 0%, transparent 54%), radial-gradient(circle at 86% 86%, rgba(255,42,133,0.62) 0%, transparent 54%)',
  },
  {
    key: 'metal_dark',
    group: 'metal',
    tone: 'dark',
    label: '枪灰拉丝',
    shortLabel: '金属板',
    fallbackHex: '#1B202A',
    url: '/backdrops/metal_dark.webp',
    swatchBackground:
      'linear-gradient(132deg, #12161e 0%, #242c3b 34%, #58657f 50%, #232a38 66%, #12151d 100%)',
  },
  {
    key: 'metal_light',
    group: 'metal',
    tone: 'light',
    label: '哑光银箔',
    shortLabel: '金属板',
    fallbackHex: '#D4D9E2',
    url: '/backdrops/metal_light.webp',
    swatchBackground:
      'linear-gradient(132deg, #b8c0ce 0%, #dce1ea 34%, #ffffff 50%, #d3d9e3 68%, #b3bccb 100%)',
  },
  {
    key: 'matte_dark',
    group: 'matte',
    tone: 'dark',
    label: '暗房哑光',
    shortLabel: '极简棚',
    fallbackHex: '#171920',
    url: '/backdrops/matte_dark.webp',
    swatchBackground: 'radial-gradient(circle at 42% 34%, #313747 0%, #171920 68%, #0d0f15 100%)',
  },
  {
    key: 'matte_light',
    group: 'matte',
    tone: 'light',
    label: '极简潮白',
    shortLabel: '极简棚',
    fallbackHex: '#F2F4F7',
    url: '/backdrops/matte_light.webp',
    swatchBackground: 'radial-gradient(circle at 38% 30%, #ffffff 0%, #eef1f5 66%, #d8dee8 100%)',
  },
]

export const BACKDROP_BY_KEY: Record<string, BackdropInfo> = Object.fromEntries(
  BACKDROPS.map((b) => [b.key, b]),
)

export const LEGACY_BACKDROP_MAP: Record<string, string> = {
  kinari: 'grid_light',
  ash: 'concrete_light',
  sand: 'metal_light',
  linen: 'neon_light',
  mist: 'metal_light',
  white: 'matte_light',
}

export function getActiveThemeTone(): BackdropTone {
  if (typeof document !== 'undefined') {
    return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'
  }
  return 'dark'
}

export function getDefaultBackdropForTheme(tone?: BackdropTone): string {
  const resolvedTone = tone ?? getActiveThemeTone()
  return resolvedTone === 'light' ? DEFAULT_LIGHT_BACKDROP : DEFAULT_DARK_BACKDROP
}

export function resolveBackdropKey(key?: string | null, fallbackTone?: BackdropTone): string {
  if (key && BACKDROP_BY_KEY[key]) return key
  if (key && LEGACY_BACKDROP_MAP[key]) return LEGACY_BACKDROP_MAP[key]
  return getDefaultBackdropForTheme(fallbackTone)
}

export function getBackdropInfo(key?: string | null, fallbackTone?: BackdropTone): BackdropInfo {
  const resolved = resolveBackdropKey(key, fallbackTone)
  return BACKDROP_BY_KEY[resolved] || BACKDROP_BY_KEY[DEFAULT_DARK_BACKDROP]
}

export function getBackdropForGroupAndTone(group: BackdropGroup, tone: BackdropTone): string {
  const candidate = `${group}_${tone}`
  return BACKDROP_BY_KEY[candidate] ? candidate : getDefaultBackdropForTheme(tone)
}

export function syncBackdropToTheme(key?: string | null, tone?: BackdropTone): string {
  const targetTone = tone ?? getActiveThemeTone()
  if (!key) return getDefaultBackdropForTheme(targetTone)
  const resolved = resolveBackdropKey(key, targetTone)
  const info = BACKDROP_BY_KEY[resolved]
  if (!info) return getDefaultBackdropForTheme(targetTone)
  return getBackdropForGroupAndTone(info.group, targetTone)
}

export function backdropUrl(key?: string | null): string {
  return getBackdropInfo(key).url
}

export interface LayoutItemInput {
  item_id: string
  slot?: string | null
  width?: number | null
  height?: number | null
  primary_color?: string | { key?: string | null } | null
  material?: string | null
  occasions?: string[] | null
  seasons?: string[] | null
  tags?: Array<string | { name?: string }> | null
}

export interface PlacedLayoutLayer {
  item_id: string
  pos_x: number
  pos_y: number
  width: number
  height: number
  rotation: number
  flip_h: boolean
  z_index: number
}

const SLOT_Z_BASE: Record<string, number> = {
  bottom: 10,
  onepiece: 20,
  top: 30,
  outer: 40,
  shoes: 50,
  bag: 60,
  accessory: 70,
  intimate: 25,
}

const DEFAULT_ASPECT_BY_SLOT: Record<string, number> = {
  top: 0.84,
  outer: 0.78,
  bottom: 0.64,
  onepiece: 0.58,
  shoes: 1.05,
  bag: 0.82,
  accessory: 0.8,
  intimate: 0.85,
}

const LIGHT_COLOR_KEYS = new Set(['white', 'off_white', 'cream', 'ivory', 'beige', 'light_gray'])
const DARK_COLOR_KEYS = new Set(['black', 'charcoal', 'navy', 'dark_gray', 'dark_brown', 'burgundy'])
const EARTH_COLOR_KEYS = new Set(['khaki', 'camel', 'brown', 'tan', 'olive', 'army_green', 'dark_green', 'coffee', 'rust', 'burgundy'])
const COOL_FRESH_KEYS = new Set(['blue', 'light_blue', 'sky_blue', 'mint', 'cyan', 'lavender', 'silver', 'white'])
const PATTERN_KEYS = new Set(['multicolor', 'stripe', 'plaid', 'floral', 'print'])
const NEUTRAL_KEYS = new Set(['black', 'white', 'off_white', 'gray', 'light_gray', 'dark_gray', 'charcoal', 'beige', 'khaki', 'navy'])

export function fitAspectBox(
  maxW: number,
  maxH: number,
  imgW?: number | null,
  imgH?: number | null,
  slot = 'top',
): [number, number] {
  const rawAspect = imgW && imgH && imgW > 0 && imgH > 0 ? imgW / imgH : (DEFAULT_ASPECT_BY_SLOT[slot] ?? 0.8)
  const aspect = Math.max(0.32, Math.min(2.4, rawAspect))
  let w: number
  let h: number
  if (maxW / maxH > aspect) {
    h = maxH
    w = h * aspect
  } else {
    w = maxW
    h = w / aspect
  }
  return [Math.round(w * 10) / 10, Math.round(h * 10) / 10]
}

export function selectBackdropForOutfit(
  items: LayoutItemInput[],
  occasions?: string[] | null,
  seasons?: string[] | null,
  preferredTone: BackdropTone = 'dark',
): string {
  const groupScores: Record<BackdropGroup, number> = {
    grid: 1.1,
    concrete: 0.9,
    neon: 0.7,
    metal: 0.6,
    matte: 0.5,
  }

  const occSet = new Set((occasions || []).map((o) => o.toLowerCase()))
  const seasonSet = new Set((seasons || []).map((s) => s.toLowerCase()))
  const matCounts: Record<string, number> = {}
  const tags = new Set<string>()
  const mainColors: string[] = []
  const allColors: string[] = []

  for (const it of items) {
    const slot = it.slot || 'top'
    for (const o of it.occasions || []) occSet.add(o.toLowerCase())
    for (const s of it.seasons || []) seasonSet.add(s.toLowerCase())
    if (it.material) {
      const m = it.material.toLowerCase()
      matCounts[m] = (matCounts[m] || 0) + 1
    }
    for (const t of it.tags || []) {
      const name = typeof t === 'string' ? t : t?.name
      if (name) tags.add(name)
    }
    const rawColor = typeof it.primary_color === 'string' ? it.primary_color : it.primary_color?.key
    if (rawColor) {
      const c = rawColor.toLowerCase()
      allColors.push(c)
      if (slot === 'top' || slot === 'outer' || slot === 'onepiece' || slot === 'bottom') {
        mainColors.push(c)
      }
    }
  }

  // 1. Style family affinity
  if (occSet.has('commute') || occSet.has('formal')) {
    groupScores.concrete += 1.5
    groupScores.matte += 0.9
  }
  if (occSet.has('party')) {
    groupScores.neon += 2.0
  }
  if (occSet.has('sport')) {
    groupScores.metal += 2.1
    groupScores.grid += 0.6
  }
  if (occSet.has('home') || occSet.has('date')) {
    groupScores.matte += 1.1
    groupScores.grid += 0.8
  }
  if (occSet.has('vacation')) {
    groupScores.grid += 1.0
    groupScores.neon += 0.7
  }

  if (tags.has('街头') || tags.has('潮酷') || tags.has('嘻哈')) {
    groupScores.neon += 2.2
    groupScores.grid += 0.6
  }
  if (tags.has('复古') || tags.has('工装') || tags.has('通勤') || tags.has('中性')) {
    groupScores.concrete += 1.8
  }
  if (tags.has('运动') || tags.has('户外') || tags.has('机能')) {
    groupScores.metal += 1.9
  }
  if (tags.has('简约') || tags.has('优雅')) {
    groupScores.matte += 1.5
    groupScores.grid += 0.6
  }

  if (matCounts.leather || matCounts.suede || matCounts.denim) {
    groupScores.concrete += 1.5
  }
  if (matCounts.nylon || matCounts.polyester) {
    groupScores.metal += 1.3
  }
  if (matCounts.wool || matCounts.cashmere || matCounts.knit || matCounts.silk) {
    groupScores.matte += 1.1
    groupScores.concrete += 0.5
  }

  if (seasonSet.has('summer') && !seasonSet.has('winter')) {
    groupScores.metal += 1.1
    groupScores.grid += 0.5
  }
  if (seasonSet.has('winter') || seasonSet.has('autumn')) {
    groupScores.concrete += 0.6
  }

  const earthHits = allColors.filter((c) => EARTH_COLOR_KEYS.has(c)).length
  if (earthHits >= 1) groupScores.concrete += 0.7 * Math.min(earthHits, 2)
  const coolHits = allColors.filter((c) => COOL_FRESH_KEYS.has(c)).length
  if (coolHits >= 2 && earthHits === 0) groupScores.metal += 0.9

  const patternHits = allColors.filter((c) => PATTERN_KEYS.has(c)).length
  const distinctChromatic = new Set(allColors.filter((c) => !NEUTRAL_KEYS.has(c))).size
  if (patternHits >= 1 || distinctChromatic >= 3) {
    groupScores.matte += 2.6
    groupScores.neon -= 1.0
  }

  let bestGroup: BackdropGroup = 'grid'
  let bestScore = -Infinity
  for (const [k, v] of Object.entries(groupScores) as [BackdropGroup, number][]) {
    if (v > bestScore) {
      bestGroup = k
      bestScore = v
    }
  }

  // 2. Follow UI theme tone (dark studio boards carry center lift + rim separation for dark garments)
  const tone: BackdropTone = preferredTone === 'light' ? 'light' : 'dark'
  return getBackdropForGroupAndTone(bestGroup, tone)
}

export function composeOutfitLayout(items: LayoutItemInput[]): PlacedLayoutLayer[] {
  if (!items.length) return []

  const buckets: Record<string, LayoutItemInput[]> = {
    outer: [],
    top: [],
    onepiece: [],
    bottom: [],
    shoes: [],
    bag: [],
    accessory: [],
  }

  for (const it of items) {
    const slot = it.slot && buckets[it.slot] ? it.slot : 'top'
    buckets[slot].push(it)
  }

  const { outer: outers, top: tops, onepiece: onepieces, bottom: bottoms, shoes, bag: bags, accessory: accessories } = buckets
  const hasOuter = outers.length > 0
  const hasTop = tops.length > 0
  const hasOnepiece = onepieces.length > 0
  const hasBottom = bottoms.length > 0
  const hasShoes = shoes.length > 0
  const hasBag = bags.length > 0
  const hasAcc = accessories.length > 0

  const hasRail = hasBag || hasAcc
  const mainX = hasRail ? 420 : 540
  const railX = 825

  const placed: PlacedLayoutLayer[] = []
  const addPiece = (
    item: LayoutItemInput,
    cx: number,
    cy: number,
    maxW: number,
    maxH: number,
    rotation: number,
    zOrder: number,
  ) => {
    const slot = item.slot || 'top'
    const [w, h] = fitAspectBox(maxW, maxH, item.width, item.height, slot)
    placed.push({
      item_id: item.item_id,
      pos_x: cx,
      pos_y: cy,
      width: w,
      height: h,
      rotation,
      flip_h: false,
      z_index: zOrder,
    })
  }

  const upperY = hasShoes ? 355 : 420
  const lowerY = hasShoes ? 825 : 950
  const shoesY = 1215

  if (hasOnepiece) {
    const opY = hasShoes ? 570 : 690
    const opH = hasShoes ? 840 : 980
    const opW = hasRail ? 460 : 540
    addPiece(onepieces[0], mainX + (hasOuter ? 35 : 0), opY, opW, opH, 0, SLOT_Z_BASE.onepiece)
    if (hasOuter) {
      addPiece(outers[0], mainX - 165, opY - 160, 380, 490, -3, SLOT_Z_BASE.outer)
    }
    tops.forEach((t, idx) => {
      addPiece(t, mainX + 155, opY - 170 + idx * 40, 320, 370, 2, SLOT_Z_BASE.top + idx)
    })
  } else {
    if (hasOuter && hasTop) {
      const outerX = mainX - (hasRail ? 145 : 155)
      const topX = mainX + (hasRail ? 115 : 130)
      const [outerW, outerH] = hasRail ? [390, 480] : [440, 540]
      const [topW, topH] = hasRail ? [365, 445] : [415, 500]
      addPiece(outers[0], outerX, upperY + 10, outerW, outerH, -2, SLOT_Z_BASE.outer)
      addPiece(tops[0], topX, upperY + 5, topW, topH, 1.5, SLOT_Z_BASE.top)
      tops.slice(1).forEach((extra, idx) => {
        const k = idx + 1
        addPiece(extra, topX + 45 * k, upperY + 55 * k, topW * 0.86, topH * 0.86, 3, SLOT_Z_BASE.top + k)
      })
    } else if (hasOuter) {
      addPiece(outers[0], mainX, upperY, hasRail ? 450 : 510, 520, -1, SLOT_Z_BASE.outer)
    } else if (hasTop) {
      const tW = hasRail ? 435 : 500
      const tH = hasShoes ? 485 : 540
      addPiece(tops[0], mainX - (tops.length > 1 ? 55 : 0), upperY, tW, tH, 0, SLOT_Z_BASE.top)
      tops.slice(1).forEach((extra, idx) => {
        const k = idx + 1
        addPiece(extra, mainX + 115, upperY + 25 * k, tW * 0.88, tH * 0.88, 2.5, SLOT_Z_BASE.top + k)
      })
    }

    if (hasBottom) {
      const bW = hasRail ? 420 : 480
      const bH = hasShoes ? 560 : 640
      addPiece(bottoms[0], mainX - (hasOuter && hasTop ? 10 : 0), lowerY, bW, bH, 0, SLOT_Z_BASE.bottom)
    }
  }

  if (hasShoes) {
    addPiece(shoes[0], mainX + 15, shoesY, 330, 240, -2.5, SLOT_Z_BASE.shoes)
  }

  if (hasBag && hasAcc) {
    const accCount = accessories.length
    const accMaxH = accCount === 1 ? 310 : Math.max(165, 420 / accCount)
    const accStartY = accCount === 1 ? 390 : 280
    const accStep = accCount === 1 ? 0 : Math.min(210, 410 / Math.max(1, accCount - 1))
    accessories.forEach((acc, idx) => {
      addPiece(acc, railX, accStartY + idx * accStep, 245, accMaxH, idx % 2 === 0 ? 4 : -3.5, SLOT_Z_BASE.accessory + idx)
    })
    addPiece(bags[0], railX, hasShoes ? 875 : 850, 285, 360, 2.5, SLOT_Z_BASE.bag)
  } else if (hasBag) {
    addPiece(bags[0], railX, hasShoes ? 700 : 680, 300, 390, 2.5, SLOT_Z_BASE.bag)
  } else if (hasAcc) {
    const accCount = accessories.length
    if (accCount === 1) {
      addPiece(accessories[0], railX - 10, hasShoes ? 600 : 620, 265, 360, 3.5, SLOT_Z_BASE.accessory)
    } else {
      const startY = 360
      const step = Math.min(230, 620 / Math.max(1, accCount - 1))
      accessories.forEach((acc, idx) => {
        addPiece(acc, railX, startY + idx * step, 245, 240, idx % 2 === 0 ? 3.5 : -3.5, SLOT_Z_BASE.accessory + idx)
      })
    }
  }

  const normalized = normalizeLayoutBounds(placed)
  normalized.sort((a, b) => a.z_index - b.z_index)
  return normalized.map((l, idx) => ({ ...l, z_index: idx + 1 }))
}

function rotatedHalfExtents(w: number, h: number, rotDeg: number): [number, number] {
  const rad = (Math.abs(rotDeg) * Math.PI) / 180
  const c = Math.cos(rad)
  const s = Math.sin(rad)
  return [(w * c + h * s) / 2, (w * s + h * c) / 2]
}

function normalizeLayoutBounds(layers: PlacedLayoutLayer[]): PlacedLayoutLayer[] {
  if (!layers.length) return []
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const l of layers) {
    const [hw, hh] = rotatedHalfExtents(l.width, l.height, l.rotation)
    minX = Math.min(minX, l.pos_x - hw)
    maxX = Math.max(maxX, l.pos_x + hw)
    minY = Math.min(minY, l.pos_y - hh)
    maxY = Math.max(maxY, l.pos_y + hh)
  }
  const spanW = Math.max(1, maxX - minX)
  const spanH = Math.max(1, maxY - minY)
  const centerX = (minX + maxX) / 2
  const centerY = (minY + maxY) / 2

  const padX = 84
  const padTop = 86
  const padBottom = 94
  const availW = CANVAS_WIDTH - padX * 2
  const availH = CANVAS_HEIGHT - padTop - padBottom

  let scale = Math.min(availW / spanW, availH / spanH)
  if (scale > 1) scale = Math.min(scale, 1.18)

  const targetCx = CANVAS_WIDTH / 2
  const targetCy = padTop + availH / 2 - 8

  return layers.map((l) => ({
    ...l,
    pos_x: Math.round(Math.max(1, Math.min(CANVAS_WIDTH - 1, targetCx + (l.pos_x - centerX) * scale)) * 10) / 10,
    pos_y: Math.round(Math.max(1, Math.min(CANVAS_HEIGHT - 1, targetCy + (l.pos_y - centerY) * scale)) * 10) / 10,
    width: Math.round(Math.max(60, l.width * scale) * 10) / 10,
    height: Math.round(Math.max(60, l.height * scale) * 10) / 10,
  }))
}
