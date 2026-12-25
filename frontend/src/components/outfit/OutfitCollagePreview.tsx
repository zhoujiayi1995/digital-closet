import { useMemo } from 'react'
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  backdropUrl,
  composeOutfitLayout,
  getBackdropInfo,
  selectBackdropForOutfit,
  syncBackdropToTheme,
  type PlacedLayoutLayer,
} from '../../lib/outfitLayout'
import { resolveEffectiveTheme, useThemeStore } from '../../stores/themeStore'

export interface CollageItemLike {
  id: string
  name: string
  slot?: string
  category?: { slot?: string }
  primary_color?: string | { key?: string | null } | null
  material?: string | null
  occasions?: string[]
  seasons?: string[]
  tags?: Array<string | { name?: string }>
  image_dimensions?: { w?: number; h?: number } | null
  image_urls?: { thumb?: string; medium?: string } | null
  thumb_url?: string | null
}

export function OutfitCollagePreview({
  items,
  background,
  layers,
  occasions,
  className = '',
}: {
  items: CollageItemLike[]
  background?: string | null
  layers?: PlacedLayoutLayer[] | null
  occasions?: string[]
  className?: string
}) {
  const themeMode = useThemeStore((s) => s.mode)
  const effectiveTheme = resolveEffectiveTheme(themeMode)
  const byId = useMemo(() => new Map(items.map((it) => [it.id, it])), [items])

  const layoutInputs = useMemo(
    () =>
      items.map((it) => ({
        item_id: it.id,
        slot: it.slot || it.category?.slot || 'top',
        width: it.image_dimensions?.w,
        height: it.image_dimensions?.h,
        primary_color: it.primary_color,
        material: it.material,
        occasions: it.occasions,
        seasons: it.seasons,
        tags: it.tags,
      })),
    [items],
  )

  const resolvedBg = useMemo(
    () =>
      background
        ? syncBackdropToTheme(background, effectiveTheme)
        : selectBackdropForOutfit(layoutInputs, occasions, undefined, effectiveTheme),
    [background, effectiveTheme, layoutInputs, occasions],
  )

  const placed = useMemo(() => {
    if (layers && layers.length > 0) return layers
    return composeOutfitLayout(layoutInputs)
  }, [layers, layoutInputs])

  const bgInfo = getBackdropInfo(resolvedBg, effectiveTheme)
  const garmentShadow =
    bgInfo.tone === 'dark'
      ? 'drop-shadow(0 0 1px rgba(255, 255, 255, 0.24)) drop-shadow(0 8px 18px rgba(0, 0, 0, 0.65))'
      : 'drop-shadow(1px 3px 4px rgba(14, 16, 22, 0.20)) drop-shadow(4px 8px 12px rgba(14, 16, 22, 0.14))'

  return (
    <div
      className={`relative aspect-[3/4] overflow-hidden rounded-lg border border-line-hard select-none ${className}`}
      style={{ backgroundColor: bgInfo.fallbackHex }}
    >
      <img
        src={backdropUrl(resolvedBg)}
        alt=""
        aria-hidden
        loading="lazy"
        className="absolute inset-0 w-full h-full object-cover pointer-events-none"
      />
      {placed.map((layer) => {
        const it = byId.get(layer.item_id)
        const src = it?.image_urls?.medium || it?.image_urls?.thumb || it?.thumb_url
        if (!src) return null
        return (
          <div
            key={`${layer.item_id}-${layer.z_index}`}
            style={{
              position: 'absolute',
              left: `${(layer.pos_x / CANVAS_WIDTH) * 100}%`,
              top: `${(layer.pos_y / CANVAS_HEIGHT) * 100}%`,
              width: `${(layer.width / CANVAS_WIDTH) * 100}%`,
              height: `${(layer.height / CANVAS_HEIGHT) * 100}%`,
              transform: `translate(-50%, -50%) rotate(${layer.rotation}deg) scaleX(${layer.flip_h ? -1 : 1})`,
              zIndex: layer.z_index,
            }}
            className="pointer-events-none flex items-center justify-center"
          >
            <img
              src={src}
              alt={it?.name || ''}
              loading="lazy"
              className="w-full h-full object-contain"
              style={{ filter: garmentShadow }}
            />
          </div>
        )
      })}
    </div>
  )
}
