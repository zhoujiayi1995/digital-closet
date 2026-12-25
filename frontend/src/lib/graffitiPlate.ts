export const GRAFFITI_PLATE_COUNT = 6

export type GraffitiPlateVariant = 0 | 1 | 2 | 3 | 4 | 5

export type GraffitiPlateDensity = 'card' | 'compact' | 'hero'

/**
 * Deterministic FNV-1a hash mapping an item ID (or arbitrary seed) to one of
 * the 6 curated graffiti wall compositions so the same garment keeps a stable
 * backdrop across Wardrobe, ItemDetail, and pickers without visual jitter.
 */
export function resolveGraffitiVariant(seed: string): GraffitiPlateVariant {
  let hash = 0x811c9dc5
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  const idx = (hash >>> 0) % GRAFFITI_PLATE_COUNT
  return idx as GraffitiPlateVariant
}
