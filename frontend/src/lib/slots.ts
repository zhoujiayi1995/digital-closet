export type StylingSlotKey =
  | 'top'
  | 'bottom'
  | 'outer'
  | 'onepiece'
  | 'shoes'
  | 'bag'
  | 'accessory'

export type SlotKey = StylingSlotKey | 'intimate'

export interface SlotDef<K extends SlotKey = SlotKey> {
  key: K
  categoryId: number
  label: string
  short: string
}

export type StylingSlotDef = SlotDef<StylingSlotKey>
export type UploadSlotDef = SlotDef

export const STYLING_SLOT_LIST: StylingSlotDef[] = [
  { key: 'top', categoryId: 100, label: '上装', short: '上装' },
  { key: 'bottom', categoryId: 200, label: '下装', short: '下装' },
  { key: 'outer', categoryId: 300, label: '外套', short: '外套' },
  { key: 'onepiece', categoryId: 400, label: '连体装', short: '连体' },
  { key: 'shoes', categoryId: 500, label: '鞋履', short: '鞋' },
  { key: 'bag', categoryId: 600, label: '包袋', short: '包' },
  { key: 'accessory', categoryId: 700, label: '配饰', short: '配饰' },
]

export const INTIMATE_SLOT: SlotDef<'intimate'> = {
  key: 'intimate',
  categoryId: 800,
  label: '内衣家居',
  short: '内衣家居',
}

export const SLOT_LIST: SlotDef[] = [...STYLING_SLOT_LIST, INTIMATE_SLOT]

export const UPLOAD_SLOT_LIST: SlotDef[] = SLOT_LIST

export const SLOT_BY_KEY = Object.fromEntries(SLOT_LIST.map((s) => [s.key, s])) as Record<SlotKey, SlotDef>

export const THICKNESS_OPTIONS = [
  { key: 'thin', label: '薄', levels: [1], hint: '春夏轻薄' },
  { key: 'mid', label: '中', levels: [2, 3], hint: '春秋适中' },
  { key: 'thick', label: '厚', levels: [4, 5], hint: '深秋冬季' },
] as const

export type ThicknessKey = (typeof THICKNESS_OPTIONS)[number]['key']

export function thicknessLevels(key: string): number[] | undefined {
  const levels = THICKNESS_OPTIONS.find((t) => t.key === key)?.levels
  return levels && [...levels]
}

export function warmthToThickness(level?: number | null): ThicknessKey {
  if (level == null) return 'mid'
  return THICKNESS_OPTIONS.find((t) => (t.levels as readonly number[]).includes(level))?.key ?? 'mid'
}

/** Closest level inside the tier, so re-picking the current tier keeps the precise value. */
export function warmthForThickness(key: ThicknessKey, current?: number | null): number {
  const levels = thicknessLevels(key)!
  if (current == null) return levels[0]
  return Math.min(Math.max(current, levels[0]), levels[levels.length - 1])
}

export function thicknessLabel(level?: number | null): string {
  const key = warmthToThickness(level)
  return THICKNESS_OPTIONS.find((t) => t.key === key)?.label || '中'
}

export function isUncategorized(item: { category?: { id?: number }; status?: string }): boolean {
  return item.category?.id === 997 || item.status === 'pending_review'
}

export function isStylableItem(item: { category?: { id?: number; slot?: string }; status?: string }): boolean {
  const id = item.category?.id
  const slot = item.category?.slot
  if (id != null && id >= 900) return false
  if (!slot || slot === 'intimate') return false
  return item.status !== 'pending_review'
}
