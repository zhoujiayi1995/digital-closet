import type { CSSProperties, HTMLAttributes } from 'react'
import { HalftoneCluster, NEON_MAP } from '../layout/GraffitiArt'
import type { WeatherTones } from './weatherMeta'

interface WeatherSurfaceProps extends HTMLAttributes<HTMLDivElement> {
  tones: WeatherTones
}

function toneVars({ primary, secondary }: WeatherTones): CSSProperties {
  return {
    '--wx-a': `var(--neon-${primary})`,
    '--wx-a-glow': `var(--neon-${primary}-glow)`,
    '--wx-a-fill': `var(--print-${primary})`,
    '--wx-a-spray': `var(--plate-spray-${primary})`,
    '--wx-b': `var(--neon-${secondary})`,
    '--wx-b-fill': `var(--print-${secondary})`,
    '--wx-b-spray': `var(--plate-spray-${secondary})`,
  } as CSSProperties
}

const DRIPS = [
  { x: 6, length: 7 },
  { x: 17, length: 3 },
  { x: 30, length: 9 },
]

/** Spray-painted wall behind every weather card state. Artwork hugs the edges to keep copy readable. */
export function WeatherSurface({ tones, className = '', children, ...rest }: WeatherSurfaceProps) {
  const drip = NEON_MAP[tones.secondary].tube

  return (
    <div {...rest} className={`weather-surface ${className}`} style={toneVars(tones)}>
      <div className="weather-surface-wall" aria-hidden="true">
        <svg viewBox="0 0 36 14" fill="none" focusable="false" className="weather-surface-drips">
          {DRIPS.map(({ x, length }) => (
            <g key={x}>
              <path d={`M ${x} 0 L ${x} ${length}`} stroke={drip} strokeWidth="2" strokeLinecap="round" />
              <circle cx={x} cy={length + 1.4} r="1.7" fill={drip} />
            </g>
          ))}
        </svg>
        <HalftoneCluster tone={tones.primary} className="weather-surface-halftone" />
      </div>
      {children}
    </div>
  )
}
