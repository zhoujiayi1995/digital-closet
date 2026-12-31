import { itemsApi } from '../api'
import { compressImage } from './image'
import { UPLOAD_SLOT_LIST } from './slots'

const NAME_MAX = 50
const PREVIEW_MAX_DIM = 800

export function defaultUploadItemName({
  colorName,
  categoryId,
}: {
  colorName?: string | null
  categoryId?: number | null
}): string {
  const categoryLabel =
    UPLOAD_SLOT_LIST.find((slot) => slot.categoryId === categoryId)?.label || '单品'
  const color = (colorName || '').trim()
  return `${color}${categoryLabel}`.slice(0, NAME_MAX)
}

export function resolveUploadItemName({
  customName,
  colorName,
  categoryId,
}: {
  customName?: string | null
  colorName?: string | null
  categoryId?: number | null
}): string {
  const custom = (customName || '').trim()
  if (custom) return custom.slice(0, NAME_MAX)
  return defaultUploadItemName({ colorName, categoryId })
}

export function normalizeUploadItemName(value: string | null | undefined): string | null {
  const trimmed = (value || '').trim().slice(0, NAME_MAX)
  return trimmed || null
}

/** Reuse the backend color extractor that already names wardrobe items after processing. */
export async function previewUploadColorName(file: File): Promise<string | null> {
  try {
    const small = await compressImage(file, PREVIEW_MAX_DIM).catch(() => file)
    const result = await itemsApi.previewColors([small])
    const name = result?.items?.[0]?.primary_color?.name_zh
    return typeof name === 'string' && name.trim() ? name.trim() : null
  } catch {
    return null
  }
}
