import type { QueryClient } from '@tanstack/react-query'

export interface CityLocationPayload {
  city_name: string | null
  latitude: number | null
  longitude: number | null
  timezone: string | null
}

export const CLEAR_CITY_PAYLOAD: CityLocationPayload = {
  city_name: null,
  latitude: null,
  longitude: null,
  timezone: null,
}

export function hasProfileCity(
  profile?: { city_name?: string | null; latitude?: number | null; longitude?: number | null } | null,
): boolean {
  return Boolean(profile?.city_name || (profile?.latitude != null && profile?.longitude != null))
}

/**
 * Syncs React Query caches after setting or clearing the resident city.
 * Updates ['me'] synchronously first so disabled weather queries never fire a stale 422 request
 * when clearing, and clears previous weather data immediately so Home never flashes the old city.
 */
export function syncAfterCityChange(qc: QueryClient, location: CityLocationPayload) {
  qc.setQueryData(['me'], (prev: Record<string, unknown> | undefined) => {
    if (!prev || typeof prev !== 'object') return prev
    const prevProfile = prev.profile
    if (!prevProfile || typeof prevProfile !== 'object') return prev
    return {
      ...prev,
      profile: {
        ...(prevProfile as Record<string, unknown>),
        city_name: location.city_name,
        latitude: location.latitude,
        longitude: location.longitude,
        timezone: location.timezone,
      },
    }
  })

  const hasCoords = location.latitude != null && location.longitude != null
  if (hasCoords) {
    void qc.resetQueries({ queryKey: ['weather'] })
  } else {
    void qc.cancelQueries({ queryKey: ['weather'] })
    qc.removeQueries({ queryKey: ['weather'] })
  }

  qc.removeQueries({ queryKey: ['items', 'suitable-ids'] })
  void qc.invalidateQueries({ queryKey: ['me'] })
  void qc.invalidateQueries({ queryKey: ['suitable'] })
  void qc.invalidateQueries({ queryKey: ['items', 'today-pick'] })
  void qc.invalidateQueries({ queryKey: ['wear-suggestions'] })
  void qc.invalidateQueries({ queryKey: ['assistant-daily-suggestions'] })
}
