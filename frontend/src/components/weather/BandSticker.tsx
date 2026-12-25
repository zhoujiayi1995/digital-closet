import type { CSSProperties } from 'react'
import { resolveWeatherTones } from './weatherMeta'

/** Tilted temperature-band sticker, colored like the weather card for the same band. */
export function BandSticker({ band, text }: { band?: string | null; text?: string | null }) {
  if (!text) return null
  const fill = { '--band-fill': `var(--print-${resolveWeatherTones(band).primary})` } as CSSProperties
  return (
    <span className="weather-band" style={fill}>
      {text}
    </span>
  )
}
