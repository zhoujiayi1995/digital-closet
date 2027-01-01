import { itemsApi } from '../api'
import { compressImage } from './image'
import type { UploadEntry } from './uploadBatches'

export interface ExistingDuplicateItem {
  id: string
  name: string
  status: string
  category_name: string
  thumb_url?: string | null
  created_at?: string | null
}

export interface DuplicateMatch {
  duplicate_type: 'existing' | 'within_batch'
  match_type: 'exact' | 'visual'
  existing_item?: ExistingDuplicateItem
  duplicate_of_index?: number
}

export interface DuplicateCheckResultItem {
  index: number
  visual_hash: string | null
  width: number | null
  height: number | null
  invalid?: boolean
  duplicate: DuplicateMatch | null
}

const CHECK_BATCH_LIMIT = 9
const CHECK_MAX_BATCH_BYTES = 15 * 1024 * 1024
const PREVIEW_MAX_DIM = 320
const PREVIEW_QUALITY = 0.82

const VISUAL_HASH_RE = /^v1:([0-9a-f]{16}):([0-9a-f]{16}):([0-9a-f]{27})$/
const MAX_DHASH_DISTANCE = 4
const MAX_PHASH_DISTANCE = 4
const MAX_RGB_GRID_MAD = 1.0
const MAX_RGB_GRID_DIFF = 2
const MAX_ASPECT_RATIO_DIFF = 1.15

function parseVisualHash(value: string | null | undefined): [string, string, string] | null {
  if (!value) return null
  const match = VISUAL_HASH_RE.exec(value)
  if (!match) return null
  return [match[1], match[2], match[3]]
}

function hammingDistanceHex64(a: string, b: string): number {
  let xor = BigInt(`0x${a}`) ^ BigInt(`0x${b}`)
  let count = 0
  while (xor > 0n) {
    xor &= xor - 1n
    count += 1
  }
  return count
}

function rgbGridDistance(a: string, b: string): [number, number] {
  let sum = 0
  let maxDiff = 0
  for (let i = 0; i < a.length; i += 1) {
    const diff = Math.abs(Number.parseInt(a[i], 16) - Number.parseInt(b[i], 16))
    sum += diff
    if (diff > maxDiff) maxDiff = diff
  }
  return [sum / a.length, maxDiff]
}

function aspectRatioCompatible(
  w1: number | null | undefined,
  h1: number | null | undefined,
  w2: number | null | undefined,
  h2: number | null | undefined,
  maxRatio = MAX_ASPECT_RATIO_DIFF,
): boolean {
  if (!w1 || !h1 || !w2 || !h2 || w1 <= 0 || h1 <= 0 || w2 <= 0 || h2 <= 0) return true
  const ar1 = w1 / h1
  const ar2 = w2 / h2
  return Math.max(ar1 / ar2, ar2 / ar1) <= maxRatio
}

export function isVisualHashMatch(
  hashA: string | null | undefined,
  hashB: string | null | undefined,
  dimsA?: { width?: number | null; height?: number | null },
  dimsB?: { width?: number | null; height?: number | null },
): boolean {
  const parsedA = parseVisualHash(hashA)
  const parsedB = parseVisualHash(hashB)
  if (!parsedA || !parsedB) return false
  if (!aspectRatioCompatible(dimsA?.width, dimsA?.height, dimsB?.width, dimsB?.height)) return false
  if (hammingDistanceHex64(parsedA[0], parsedB[0]) > MAX_DHASH_DISTANCE) return false
  if (hammingDistanceHex64(parsedA[1], parsedB[1]) > MAX_PHASH_DISTANCE) return false
  const [mad, maxDiff] = rgbGridDistance(parsedA[2], parsedB[2])
  return mad <= MAX_RGB_GRID_MAD && maxDiff <= MAX_RGB_GRID_DIFF
}

function emptyChecks(count: number): DuplicateCheckResultItem[] {
  return Array.from({ length: count }, (_, index) => ({
    index,
    visual_hash: null,
    width: null,
    height: null,
    duplicate: null,
  }))
}

function chunkFiles(files: File[]): number[][] {
  const chunks: number[][] = []
  let current: number[] = []
  let currentBytes = 0
  for (let i = 0; i < files.length; i += 1) {
    const size = files[i].size || 0
    if (
      current.length > 0 &&
      (current.length >= CHECK_BATCH_LIMIT || currentBytes + size > CHECK_MAX_BATCH_BYTES)
    ) {
      chunks.push(current)
      current = []
      currentBytes = 0
    }
    current.push(i)
    currentBytes += size
  }
  if (current.length > 0) chunks.push(current)
  return chunks
}

/**
 * Check candidate photos against the user's wardrobe and within the same pick.
 * Fails open on network errors so normal uploads still proceed with the backend upload guard.
 */
export async function checkUploadDuplicates(
  files: File[],
  checkFn: (batch: File[]) => Promise<{ items?: DuplicateCheckResultItem[] }> = itemsApi.checkDuplicates,
): Promise<DuplicateCheckResultItem[]> {
  if (!files.length) return []
  try {
    const previews = await Promise.all(
      files.map((file) => compressImage(file, PREVIEW_MAX_DIM, PREVIEW_QUALITY).catch(() => file)),
    )
    const results = emptyChecks(files.length)
    for (const indices of chunkFiles(previews)) {
      const batch = indices.map((idx) => previews[idx])
      const res = await checkFn(batch)
      const items = res?.items || []
      indices.forEach((globalIdx, localIdx) => {
        const raw = items[localIdx]
        if (!raw) return
        let duplicate = raw.duplicate ?? null
        if (
          duplicate &&
          duplicate.duplicate_type === 'within_batch' &&
          typeof duplicate.duplicate_of_index === 'number'
        ) {
          const mappedRef = indices[duplicate.duplicate_of_index]
          duplicate =
            typeof mappedRef === 'number'
              ? { ...duplicate, duplicate_of_index: mappedRef }
              : duplicate
        }
        results[globalIdx] = {
          index: globalIdx,
          visual_hash: raw.visual_hash ?? null,
          width: raw.width ?? null,
          height: raw.height ?? null,
          invalid: Boolean(raw.invalid),
          duplicate,
        }
      })
    }

    // Second pass: catch duplicates across separate pre-check chunks (> 9 picked files).
    for (let i = 0; i < results.length; i += 1) {
      const current = results[i]
      if (current.duplicate || !current.visual_hash) continue
      for (let j = 0; j < i; j += 1) {
        const prev = results[j]
        if (!prev.visual_hash) continue
        if (
          isVisualHashMatch(
            current.visual_hash,
            prev.visual_hash,
            { width: current.width, height: current.height },
            { width: prev.width, height: prev.height },
          )
        ) {
          results[i] = {
            ...current,
            duplicate: {
              duplicate_type: 'within_batch',
              match_type: current.visual_hash === prev.visual_hash ? 'exact' : 'visual',
              duplicate_of_index: j,
            },
          }
          break
        }
      }
    }

    return results
  } catch {
    return emptyChecks(files.length)
  }
}

export function resolveDuplicateSelection(
  files: File[],
  checks: DuplicateCheckResultItem[],
  keepDuplicateIndices: Set<number>,
): UploadEntry[] {
  const entries: UploadEntry[] = []
  for (let idx = 0; idx < files.length; idx += 1) {
    const isDuplicate = Boolean(checks[idx]?.duplicate)
    if (!isDuplicate) {
      entries.push({ file: files[idx] })
    } else if (keepDuplicateIndices.has(idx)) {
      entries.push({ file: files[idx], allowDuplicate: true })
    }
  }
  return entries
}
