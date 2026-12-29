import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { itemsApi } from '../api'
import { pickerPages } from '../lib/pickerPages'

export interface WeatherSuitableFilter {
  warmth_min?: number
  warmth_max?: number
  avoid_suede?: boolean
}

export function useSuitableItemIds(filter?: WeatherSuitableFilter | null, enabled = true) {
  const hasFilter = Boolean(filter && (filter.warmth_min != null || filter.warmth_max != null))
  const q = useQuery({
    queryKey: ['items', 'suitable-ids', filter?.warmth_min, filter?.warmth_max, Boolean(filter?.avoid_suede)],
    queryFn: ({ signal }) =>
      pickerPages<{ id: string }>(
        (cursor) =>
          itemsApi.list({
            weather_suitable: true,
            avoid_suede: filter?.avoid_suede,
            warmth_min: filter?.warmth_min,
            warmth_max: filter?.warmth_max,
            status: 'active',
            cursor,
            limit: 100,
          }),
        signal,
      ),
    enabled: enabled && hasFilter,
  })

  const ids = useMemo(() => {
    if (!q.data?.items) return null
    return new Set(q.data.items.map((it) => it.id))
  }, [q.data])

  return {
    ...q,
    hasFilter,
    ids,
  }
}
