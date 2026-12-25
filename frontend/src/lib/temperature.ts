export function roundTemp(value?: number | null): string {
  if (typeof value !== 'number' || Number.isNaN(value)) return '--'
  // `+ 0` turns -0 (from rounding -0.4) into a plain 0.
  return String(Math.round(value) + 0)
}

/** Spaces around the tilde keep it apart from a minus sign: "-14 ~ -6°", never "-14~-6°". */
export function formatTempRange(min?: number | null, max?: number | null, unit = '°'): string {
  return `${roundTemp(min)} ~ ${roundTemp(max)}${unit}`
}
