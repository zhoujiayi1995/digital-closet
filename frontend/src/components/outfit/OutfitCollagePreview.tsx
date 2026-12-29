import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
import { useThemeStore } from '../../stores/themeStore'

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect
const REVEAL_TIMEOUT_MS = 900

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
  priority = false,
  refreshing = false,
}: {
  items: CollageItemLike[]
  background?: string | null
  layers?: PlacedLayoutLayer[] | null
  occasions?: string[]
  className?: string
  priority?: boolean
  refreshing?: boolean
}) {
  const effectiveTheme = useThemeStore((s) => s.effectiveTheme)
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
  const bgSrc = backdropUrl(resolvedBg)
  const garmentShadow =
    bgInfo.tone === 'dark'
      ? 'drop-shadow(0 0 1px rgba(255, 255, 255, 0.24)) drop-shadow(0 8px 18px rgba(0, 0, 0, 0.65))'
      : 'drop-shadow(1px 3px 4px rgba(14, 16, 22, 0.20)) drop-shadow(4px 8px 12px rgba(14, 16, 22, 0.14))'

  const layerEntries = useMemo(() => {
    const out: Array<{ key: string; layer: PlacedLayoutLayer; name: string; src: string }> = []
    for (const layer of placed) {
      const it = byId.get(layer.item_id)
      const src = it?.image_urls?.medium || it?.image_urls?.thumb || it?.thumb_url
      if (!src) continue
      out.push({
        key: `${layer.item_id}-${layer.z_index}`,
        layer,
        name: it?.name || '',
        src,
      })
    }
    return out
  }, [placed, byId])

  const expectedUrls = useMemo(() => {
    const urls = new Set<string>()
    if (bgSrc) urls.add(bgSrc)
    for (const entry of layerEntries) urls.add(entry.src)
    return urls
  }, [bgSrc, layerEntries])

  const stageKey = useMemo(
    () => `${bgSrc}|${layerEntries.map((e) => e.src).join('|')}`,
    [bgSrc, layerEntries],
  )

  const bgImgRef = useRef<HTMLImageElement | null>(null)
  const layerImgRefs = useRef<Map<string, HTMLImageElement>>(new Map())
  const [settledUrls, setSettledUrls] = useState<Set<string>>(() => new Set())
  const [timedOut, setTimedOut] = useState(false)

  const markSettled = useCallback((url: string) => {
    setSettledUrls((prev) => {
      if (prev.has(url)) return prev
      const next = new Set(prev)
      next.add(url)
      return next
    })
  }, [])

  // Synchronously promote already-cached or preloaded images before paint to avoid flashing.
  useIsomorphicLayoutEffect(() => {
    const initial = new Set<string>()
    const bgEl = bgImgRef.current
    if (bgEl && bgEl.complete && bgEl.naturalWidth > 0 && bgSrc) {
      initial.add(bgSrc)
    }
    for (const entry of layerEntries) {
      const el = layerImgRefs.current.get(entry.key)
      if (el && el.complete && el.naturalWidth > 0) {
        initial.add(entry.src)
      }
    }
    setSettledUrls(initial)
    setTimedOut(false)
  }, [stageKey])

  const allReady = useMemo(() => {
    for (const url of expectedUrls) {
      if (!settledUrls.has(url)) return false
    }
    return true
  }, [expectedUrls, settledUrls])

  useEffect(() => {
    if (allReady) return
    const timer = window.setTimeout(() => setTimedOut(true), REVEAL_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [allReady, stageKey])

  const bgVisible = allReady || (timedOut && settledUrls.has(bgSrc))
  const showLoadingVeil = !allReady && !timedOut

  return (
    <div
      className={`relative aspect-[3/4] overflow-hidden rounded-lg border border-line-hard select-none ${className}`}
      style={{ backgroundColor: bgInfo.fallbackHex }}
    >
      <img
        ref={bgImgRef}
        src={bgSrc}
        alt=""
        aria-hidden
        loading={priority ? 'eager' : 'lazy'}
        decoding="async"
        {...(priority ? ({ fetchpriority: 'high' } as Record<string, string>) : {})}
        onLoad={() => markSettled(bgSrc)}
        onError={() => markSettled(bgSrc)}
        className={`absolute inset-0 w-full h-full object-cover pointer-events-none img-fade ${
          bgVisible ? 'is-loaded' : ''
        }`}
      />
      {layerEntries.map(({ key, layer, name, src }) => {
        const layerVisible = allReady || (timedOut && settledUrls.has(src))
        return (
          <div
            key={key}
            style={{
              position: 'absolute',
              left: `${(layer.pos_x / CANVAS_WIDTH) * 100}%`,
              top: `${(layer.pos_y / CANVAS_HEIGHT) * 100}%`,
              width: `${(layer.width / CANVAS_WIDTH) * 100}%`,
              height: `${(layer.height / CANVAS_HEIGHT) * 100}%`,
              transform: `translate(-50%, -50%) rotate(${layer.rotation}deg) scaleX(${layer.flip_h ? -1 : 1})`,
              zIndex: layer.z_index,
            }}
            className={`pointer-events-none flex items-center justify-center transition-opacity duration-150 ${
              refreshing ? 'opacity-60' : ''
            }`}
          >
            <img
              ref={(el) => {
                if (el) layerImgRefs.current.set(key, el)
                else layerImgRefs.current.delete(key)
              }}
              src={src}
              alt={name}
              loading={priority ? 'eager' : 'lazy'}
              decoding="async"
              {...(priority ? ({ fetchpriority: 'high' } as Record<string, string>) : {})}
              onLoad={() => markSettled(src)}
              onError={() => markSettled(src)}
              className={`w-full h-full object-contain img-fade ${layerVisible ? 'is-loaded' : ''}`}
              style={{ filter: garmentShadow }}
            />
          </div>
        )
      })}
      {(showLoadingVeil || refreshing) && (
        <div
          aria-hidden="true"
          className={`absolute inset-0 z-20 pointer-events-none home-shimmer ${
            showLoadingVeil ? 'collage-stage-skeleton' : ''
          }`}
        />
      )}
    </div>
  )
}
