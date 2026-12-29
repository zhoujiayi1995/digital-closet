import { stylingApi } from '../api'
import {
  backdropUrl,
  selectBackdropForOutfit,
  syncBackdropToTheme,
  type BackdropTone,
} from './outfitLayout'
import type { CollageItemLike } from '../components/outfit/OutfitCollagePreview'

export const WEATHER_STALE_MS = 5 * 60_000
export const TODAY_PICK_STALE_MS = 60_000

export function todayPickQueryOptions(date: string, occasion?: string) {
  return {
    queryKey: ['items', 'today-pick', date, occasion] as const,
    queryFn: () => stylingApi.today(date, occasion),
    staleTime: TODAY_PICK_STALE_MS,
  }
}

export function shouldPrefetchTodayPick(
  me?: { profile?: { onboarding_completed?: boolean } | null } | null,
): boolean {
  return Boolean(me?.profile?.onboarding_completed)
}

export interface PreloadableOutfitLike {
  items: CollageItemLike[]
  suggested_background?: string | null
}

/**
 * Collects deduplicated backdrop and garment cutout URLs for all non-active outfits
 * so tapping "换一套" renders immediately without an empty collage flash.
 */
export function collectOutfitPreloadUrls(
  outfits: PreloadableOutfitLike[],
  activeIndex: number,
  theme: BackdropTone,
  occasions?: string[],
): string[] {
  if (outfits.length <= 1) return []
  const normalizedActive = ((activeIndex % outfits.length) + outfits.length) % outfits.length
  const urls = new Set<string>()

  outfits.forEach((outfit, idx) => {
    if (idx === normalizedActive) return
    const layoutInputs = outfit.items.map((it) => ({
      item_id: it.id,
      slot: it.slot || it.category?.slot || 'top',
      width: it.image_dimensions?.w,
      height: it.image_dimensions?.h,
      primary_color: it.primary_color,
      material: it.material,
      occasions: it.occasions,
      seasons: it.seasons,
      tags: it.tags,
    }))
    const bgKey = outfit.suggested_background
      ? syncBackdropToTheme(outfit.suggested_background, theme)
      : selectBackdropForOutfit(layoutInputs, occasions, undefined, theme)
    const bg = backdropUrl(bgKey)
    if (bg) urls.add(bg)

    for (const item of outfit.items) {
      const src = item.image_urls?.medium || item.image_urls?.thumb || item.thumb_url
      if (src) urls.add(src)
    }
  })

  return [...urls]
}
