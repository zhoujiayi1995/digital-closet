import { useEffect, useRef, useState } from 'react'
import {
  GraffitiTagWord,
  GraffitiZigzag,
  HalftoneCluster,
  HazardTicks,
  SprayCross,
  StreetCrown,
  StreetSealStamp,
  StreetStar,
  WildstyleArrow,
  type GraffitiWord,
  type NeonTone,
} from './GraffitiArt'

export type BackdropVariant = 'today' | 'outfits' | 'wardrobe' | 'canvas' | 'me' | 'auth'

export function resolveBackdropVariant(pathname: string): BackdropVariant {
  if (pathname === '/') return 'today'
  if (pathname.startsWith('/canvas')) return 'canvas'
  if (pathname.startsWith('/outfits') || pathname.startsWith('/styling') || pathname.startsWith('/calendar')) {
    return 'outfits'
  }
  if (['/wardrobe', '/items', '/stats', '/buy-check'].some((p) => pathname.startsWith(p))) return 'wardrobe'
  return 'me'
}

interface VariantPalette {
  word: GraffitiWord | null
  tagPrimary: NeonTone
  tagSecondary: NeonTone
  crown: NeonTone
  arrowPrimary: NeonTone
  arrowSecondary: NeonTone
  zigzag: NeonTone
  sealRing: NeonTone
  sealStar: NeonTone
}

const VARIANT_CONFIG: Record<BackdropVariant, VariantPalette> = {
  today: {
    word: 'OOTD',
    tagPrimary: 'lime',
    tagSecondary: 'pink',
    crown: 'pink',
    arrowPrimary: 'violet',
    arrowSecondary: 'cyan',
    zigzag: 'cyan',
    sealRing: 'cyan',
    sealStar: 'lime',
  },
  outfits: {
    word: 'MIX',
    tagPrimary: 'pink',
    tagSecondary: 'cyan',
    crown: 'cyan',
    arrowPrimary: 'violet',
    arrowSecondary: 'pink',
    zigzag: 'lime',
    sealRing: 'pink',
    sealStar: 'cyan',
  },
  wardrobe: {
    word: 'FIT',
    tagPrimary: 'cyan',
    tagSecondary: 'lime',
    crown: 'lime',
    arrowPrimary: 'cyan',
    arrowSecondary: 'violet',
    zigzag: 'pink',
    sealRing: 'cyan',
    sealStar: 'lime',
  },
  canvas: {
    word: null,
    tagPrimary: 'lime',
    tagSecondary: 'pink',
    crown: 'pink',
    arrowPrimary: 'violet',
    arrowSecondary: 'cyan',
    zigzag: 'cyan',
    sealRing: 'cyan',
    sealStar: 'lime',
  },
  me: {
    word: 'RAW',
    tagPrimary: 'violet',
    tagSecondary: 'lime',
    crown: 'pink',
    arrowPrimary: 'cyan',
    arrowSecondary: 'pink',
    zigzag: 'lime',
    sealRing: 'violet',
    sealStar: 'cyan',
  },
  auth: {
    word: 'OOTD',
    tagPrimary: 'lime',
    tagSecondary: 'pink',
    crown: 'pink',
    arrowPrimary: 'cyan',
    arrowSecondary: 'violet',
    zigzag: 'pink',
    sealRing: 'cyan',
    sealStar: 'lime',
  },
}

export function AmbientBackdrop({ variant }: { variant: BackdropVariant }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [paused, setPaused] = useState(
    () => typeof document !== 'undefined' && document.visibilityState === 'hidden',
  )

  useEffect(() => {
    const onVisibility = () => {
      setPaused(document.visibilityState === 'hidden')
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  useEffect(() => {
    const el = hostRef.current
    if (!el) return

    const resetParallax = () => {
      el.style.setProperty('--bg-scroll-x', '0px')
      el.style.setProperty('--bg-scroll-grid', '0px')
      el.style.setProperty('--bg-scroll-far-y', '0px')
      el.style.setProperty('--bg-scroll-near-y', '0px')
    }

    const reduced =
      typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

    if (paused || reduced) {
      resetParallax()
      return
    }

    let rafId = 0
    const applyParallax = () => {
      rafId = 0
      const y = window.scrollY || 0
      const gridY = -((y * 0.08) % 24)
      const farY = (Math.cos(y * 0.0022) - 1) * 14
      const nearY = (Math.cos(y * 0.0032) - 1) * 26
      const swayX = Math.sin(y * 0.0026) * 10
      el.style.setProperty('--bg-scroll-grid', `${gridY.toFixed(1)}px`)
      el.style.setProperty('--bg-scroll-far-y', `${farY.toFixed(1)}px`)
      el.style.setProperty('--bg-scroll-near-y', `${nearY.toFixed(1)}px`)
      el.style.setProperty('--bg-scroll-x', `${swayX.toFixed(1)}px`)
    }

    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(applyParallax)
    }

    applyParallax()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [paused])

  const cfg = VARIANT_CONFIG[variant]
  const isCanvas = variant === 'canvas'

  return (
    <div
      ref={hostRef}
      className="ambient-backdrop"
      data-variant={variant}
      data-paused={paused ? 'true' : undefined}
      aria-hidden="true"
    >
      <div className="ambient-backdrop-stage">
        {/* Layer 0: 淡化无缝漂移切割垫网格 */}
        <div className="ambient-grid-parallax">
          <div className="ambient-grid-layer" />
        </div>

        {/* Layer 1: 四色赛博霓虹墙面漫反射光晕 + 柔和霓虹灯带反射（平滑呼吸、无闪烁、无圆边裁切） */}
        <div className="ambient-neon-wash-wrap">
          <div className="ambient-neon-wash ambient-neon-1" />
          <div className="ambient-neon-wash ambient-neon-2" />
          <div className="ambient-neon-wash ambient-neon-3" />
          <div className="ambient-neon-wash ambient-neon-4" />
          {!isCanvas && (
            <>
              <div className="ambient-neon-bar ambient-neon-bar-1" />
              <div className="ambient-neon-bar ambient-neon-bar-2" />
            </>
          )}
        </div>

        {/* Layer 2: 远景霓虹墙面层（发光大字 Tag / 霓虹点阵网点 / 警示斜纹） */}
        <div className="ambient-graffiti-far">
          <div className="graffiti-slot graffiti-halftone-top">
            <HalftoneCluster tone="cyan" className="w-full h-auto" />
          </div>

          <div className="graffiti-slot graffiti-halftone-bottom">
            <HalftoneCluster tone="pink" className="w-full h-auto" />
          </div>

          {!isCanvas && (
            <div className="graffiti-slot graffiti-hazard">
              <HazardTicks tone="pink" className="w-full h-auto" />
            </div>
          )}

          {cfg.word && (
            <div className="graffiti-slot graffiti-tag-main" data-neon={cfg.tagPrimary}>
              <GraffitiTagWord
                word={cfg.word}
                primary={cfg.tagPrimary}
                secondary={cfg.tagSecondary}
                className="w-full h-auto"
              />
            </div>
          )}
        </div>

        {/* Layer 3: 近景发光玻璃霓虹灯管图形与旋转印章 */}
        <div className="ambient-graffiti-near">
          {!isCanvas && (
            <>
              <div className="graffiti-slot graffiti-crown" data-neon={cfg.crown}>
                <StreetCrown tone={cfg.crown} className="w-full h-auto" />
              </div>

              <div className="graffiti-slot graffiti-arrow" data-neon={cfg.arrowPrimary}>
                <WildstyleArrow
                  primary={cfg.arrowPrimary}
                  secondary={cfg.arrowSecondary}
                  className="w-full h-auto"
                />
              </div>

              <div className="graffiti-slot graffiti-zigzag" data-neon={cfg.zigzag}>
                <GraffitiZigzag tone={cfg.zigzag} className="w-full h-auto" />
              </div>
            </>
          )}

          <div className="graffiti-slot graffiti-seal" data-neon={cfg.sealRing}>
            <StreetSealStamp
              ringTone={cfg.sealRing}
              starTone={cfg.sealStar}
              className="w-full h-auto graffiti-spin"
            />
          </div>

          <div className="graffiti-slot graffiti-star-1" data-neon={cfg.tagSecondary}>
            <StreetStar tone={cfg.tagSecondary} className="w-full h-auto" />
          </div>

          <div className="graffiti-slot graffiti-star-2" data-neon="cyan">
            <StreetStar tone="cyan" className="w-full h-auto" />
          </div>

          {!isCanvas && (
            <>
              <div className="graffiti-slot graffiti-cross-1" data-neon="pink">
                <SprayCross tone="pink" className="w-full h-auto" />
              </div>
              <div className="graffiti-slot graffiti-cross-2" data-neon="lime">
                <SprayCross tone="lime" className="w-full h-auto" />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
