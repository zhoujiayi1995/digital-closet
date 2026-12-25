import { NEON_MAP } from '../layout/GraffitiArt'
import type { WeatherTones, WeatherVisualKind } from './weatherMeta'

/** Weather kinds plus the two glyphs used by the no-city and error states. */
export type WeatherGlyph = WeatherVisualKind | 'locate' | 'alert'

interface GlyphPaths {
  main: string
  accent: string
}

const CLOUD_HIGH =
  'M 17 38 C 9 38 6 31 9 25 C 11 21 15 19 19 20 C 20 11 28 6 36 9 C 42 11 45 16 45 21 C 52 20 58 24 57 31 C 56 36 52 38 47 38 Z'
const CLOUD_MID =
  'M 16 49 C 8 49 5 42 8 36 C 10 32 14 30 18 31 C 19 22 27 17 35 20 C 41 22 44 27 44 32 C 51 31 57 35 56 42 C 55 47 51 49 46 49 Z'
const CLOUD_LOW =
  'M 17 54 C 9 54 6 47 9 41 C 11 37 15 35 19 36 C 20 27 28 22 36 25 C 42 27 45 32 45 37 C 52 36 58 40 57 47 C 56 52 52 54 47 54 Z'

/** Hand-drawn tube strokes on a 64x64 grid: `main` uses the primary tone, `accent` the secondary. */
const GLYPHS: Record<WeatherGlyph, GlyphPaths> = {
  clear_day: {
    main: 'M 33 20 C 41 20 45 26 44 33 C 43 41 36 45 29 43 C 21 41 18 33 21 27 C 23 22 27 19 34 20',
    accent:
      'M 32 5 L 32 11 M 51 12 L 47 17 M 59 31 L 53 32 M 52 51 L 47 47 M 33 59 L 32 53 M 12 52 L 17 47 M 5 33 L 11 32 M 13 13 L 17 17',
  },
  clear_night: {
    main: 'M 40 9 C 26 11 17 22 18 35 C 19 48 31 56 45 51 C 34 47 28 38 30 27 C 31 19 35 13 40 9 Z',
    accent: 'M 51 16 L 51 28 M 45 22 L 57 22 M 10 13 L 10 19 M 7 16 L 13 16',
  },
  partly_cloudy_day: {
    main: CLOUD_LOW,
    accent: 'M 36 18 C 39 13 46 12 50 16 C 54 20 54 26 51 30 M 44 3 L 44 7 M 57 8 L 54 11 M 62 22 L 58 22',
  },
  partly_cloudy_night: {
    main: CLOUD_LOW,
    accent: 'M 39 19 C 39 13 43 8 50 6 C 47 13 50 21 58 23 C 57 27 55 30 52 31',
  },
  cloudy: {
    main: CLOUD_MID,
    accent: 'M 38 15 C 41 9 50 9 53 16 C 60 16 63 23 59 29',
  },
  fog: {
    main: CLOUD_HIGH,
    accent: 'M 9 47 L 43 47 M 50 47 L 56 47 M 15 56 L 21 56 M 28 56 L 53 56',
  },
  drizzle: {
    main: CLOUD_HIGH,
    accent: 'M 21 46 L 19 51 M 34 46 L 32 51 M 47 46 L 45 51 M 27 55 L 25 60 M 40 55 L 38 60',
  },
  rain: {
    main: CLOUD_HIGH,
    accent: 'M 20 46 L 15 59 M 33 46 L 28 59 M 46 46 L 41 59',
  },
  snow: {
    main: CLOUD_HIGH,
    accent:
      'M 18 46 L 18 56 M 13.7 48.5 L 22.3 53.5 M 22.3 48.5 L 13.7 53.5 M 33 50 L 33 60 M 28.7 52.5 L 37.3 57.5 M 37.3 52.5 L 28.7 57.5 M 48 46 L 48 56 M 43.7 48.5 L 52.3 53.5 M 52.3 48.5 L 43.7 53.5',
  },
  thunderstorm: {
    main: CLOUD_HIGH,
    accent: 'M 35 43 L 26 52 L 36 52 L 29 62 M 16 46 L 13 53 M 50 46 L 47 53',
  },
  locate: {
    main: 'M 32 59 C 22 46 14 37 14 26 C 14 15 22 7 32 7 C 42 7 50 15 50 26 C 50 37 42 46 32 59 Z',
    accent: 'M 32 19 C 37 19 39 22 39 26 C 39 30 36 33 32 33 C 28 33 25 30 25 26 C 25 22 28 19 32 19',
  },
  alert: {
    main: 'M 32 9 L 58 54 L 6 54 Z',
    accent: 'M 32 25 L 32 38 M 32 45.5 L 32 46',
  },
}

/** Neon glass-tube weather glyph: diffuse halo, saturated tube and hot filament core. */
export function WeatherEmblem({
  glyph,
  tones,
  size = 'md',
  className = '',
}: {
  glyph: WeatherGlyph
  tones: WeatherTones
  size?: 'sm' | 'md'
  className?: string
}) {
  const { main, accent } = GLYPHS[glyph]
  const primary = NEON_MAP[tones.primary]
  const secondary = NEON_MAP[tones.secondary]

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={`weather-emblem shrink-0 ${size === 'sm' ? 'w-11 h-11' : 'w-[60px] h-[60px]'} ${className}`}
    >
      <g strokeWidth="9" opacity={0.5}>
        <path d={accent} stroke={secondary.halo} />
        <path d={main} stroke={primary.halo} />
      </g>
      <g strokeWidth="3.4">
        <path d={accent} stroke={secondary.tube} />
        <path d={main} stroke={primary.tube} />
      </g>
      <g strokeWidth="1.1" style={{ opacity: 'var(--neon-core-opacity)' }}>
        <path d={accent} stroke={secondary.core} />
        <path d={main} stroke={primary.core} />
      </g>
    </svg>
  )
}
