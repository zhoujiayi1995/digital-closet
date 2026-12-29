import { matchesItem } from './pickerPages'

export type WearPickerSort = 'frequent' | 'recent' | 'newest'

export interface WearPickerItemLike {
  id: string
  name: string
  brand?: string
  slot?: string
  category?: { id?: number; name_zh?: string; slot?: string }
  wear_count?: number
  last_worn_at?: string | null
  created_at?: string | null
  image_urls?: { thumb?: string; medium?: string } | null
  thumb_url?: string | null
}

export const WEAR_PICKER_SORTS: { key: WearPickerSort; label: string }[] = [
  { key: 'frequent', label: '最常穿' },
  { key: 'recent', label: '最近穿过' },
  { key: 'newest', label: '最新上传' },
]

export function itemSlotKey(item: { slot?: string; category?: { slot?: string } }): string {
  return item.category?.slot || item.slot || ''
}

export function itemThumbUrl(item: {
  image_urls?: { thumb?: string; medium?: string } | null
  thumb_url?: string | null
}): string | undefined {
  return item.image_urls?.thumb || item.thumb_url || item.image_urls?.medium || undefined
}

function cmpDescString(a?: string | null, b?: string | null): number {
  if (a === b) return 0
  if (!a) return 1
  if (!b) return -1
  return b.localeCompare(a)
}

export function filterAndSortPickerItems<T extends WearPickerItemLike>(
  items: T[],
  options: {
    slot?: string
    search?: string
    sort?: WearPickerSort
    onlySuitable?: boolean
    suitableIds?: ReadonlySet<string> | null
  },
): T[] {
  const { slot = '', search = '', sort = 'frequent', onlySuitable = false, suitableIds = null } = options
  const list = items.filter((it) => {
    if (slot && itemSlotKey(it) !== slot) return false
    if (onlySuitable && suitableIds && !suitableIds.has(it.id)) return false
    if (!matchesItem(it, search)) return false
    return true
  })

  return [...list].sort((a, b) => {
    if (sort === 'frequent') {
      const diff = (b.wear_count ?? 0) - (a.wear_count ?? 0)
      if (diff !== 0) return diff
      const last = cmpDescString(a.last_worn_at, b.last_worn_at)
      if (last !== 0) return last
      return cmpDescString(a.created_at, b.created_at)
    }
    if (sort === 'recent') {
      const last = cmpDescString(a.last_worn_at, b.last_worn_at)
      if (last !== 0) return last
      const diff = (b.wear_count ?? 0) - (a.wear_count ?? 0)
      if (diff !== 0) return diff
      return cmpDescString(a.created_at, b.created_at)
    }
    return cmpDescString(a.created_at, b.created_at)
  })
}

export function countSelectedBySlot(
  items: Array<{ slot?: string; category?: { slot?: string } }>,
): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const it of items) {
    const key = itemSlotKey(it)
    if (!key) continue
    counts[key] = (counts[key] || 0) + 1
  }
  return counts
}

export function hasWearItemSetChanged(initialIds: readonly string[], currentIds: readonly string[]): boolean {
  const a = new Set(initialIds)
  const b = new Set(currentIds)
  if (a.size !== b.size) return true
  for (const id of a) {
    if (!b.has(id)) return true
  }
  return false
}

export function resolveWearEditorTitle({
  mode,
  wornDate,
  today,
  logType,
}: {
  mode: 'edit' | 'customize'
  wornDate: string
  today: string
  logType: 'actual' | 'planned'
}): string {
  if (mode === 'customize') return '微调今日穿搭'
  if (wornDate === today) return logType === 'planned' ? '编辑今日计划' : '编辑今日 OOTD'
  return logType === 'planned' ? '编辑计划穿搭' : '编辑穿搭记录'
}
