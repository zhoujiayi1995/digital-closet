import { useQuery } from '@tanstack/react-query'
import { itemsApi } from '../api'
import { pickerPages } from '../lib/pickerPages'

export interface PickerItem {
  id: string
  name: string
  brand?: string
  status: string
  wear_count?: number
  last_worn_at?: string | null
  created_at?: string | null
  warmth_level?: number | null
  category?: { id: number; name_zh: string; slot: string }
  image_urls?: { thumb?: string; medium?: string }
  image_dimensions?: { w?: number; h?: number }
}

export function usePickerItems(enabled = true, includePending = false) {
  return useQuery({
    queryKey: ['items', 'picker', includePending],
    queryFn: ({ signal }) => pickerPages<PickerItem>(
      (cursor) => itemsApi.list({ status: includePending ? ['active', 'pending_review'] : 'active', cursor, limit: 100 }),
      signal,
    ),
    enabled,
  })
}
