export const UPLOAD_PICK_LIMIT = 30
/** Small batches keep each request short on mobile networks and under the proxy body limit. */
export const UPLOAD_BATCH_SIZE = 3
const MAX_BATCH_BYTES = 18 * 1024 * 1024

export interface UploadEntry {
  file: File
  categoryId?: number
  name?: string
  allowDuplicate?: boolean
}

export interface UploadedItem {
  id: string
  category_id?: number
  job_id?: string
  queue_position?: number
  estimated_wait_seconds?: number
}

export interface UploadDeps<T = File> {
  prepare: (file: T) => Promise<T>
  send: (files: T[]) => Promise<UploadedItem[]>
  /** False once the account changed; nothing more may be sent then. */
  isCurrent: () => boolean
  onUploaded: (items: UploadedItem[], doneCount: number) => void
}

export interface UploadOutcome<T = File> {
  uploaded: number
  failed: T[]
  /** Not sent because the daily cloud quota ran out. */
  quotaBlocked: T[]
  /** Skipped because the server detected a duplicate image. */
  duplicates: T[]
  message: string
}

interface HttpError {
  response?: { status?: number; data?: { error?: { code?: string; message?: string } } }
}

function itemSize(item: unknown): number {
  const candidate = item as { size?: number; file?: { size?: number } }
  return candidate.file?.size ?? candidate.size ?? 0
}

function isAllowDuplicate(item: unknown): boolean {
  return Boolean((item as { allowDuplicate?: boolean } | null | undefined)?.allowDuplicate)
}

function splitBySize<T>(files: T[]): T[][] {
  if (files.length <= 1) return [files]
  // Never mix force-allowed duplicates with normal entries in the same HTTP request.
  const segments: T[][] = []
  let current: T[] = []
  let currentFlag = isAllowDuplicate(files[0])
  for (const file of files) {
    const flag = isAllowDuplicate(file)
    if (current.length > 0 && flag !== currentFlag) {
      segments.push(current)
      current = []
      currentFlag = flag
    }
    current.push(file)
  }
  if (current.length > 0) segments.push(current)

  const out: T[][] = []
  for (const segment of segments) {
    const total = segment.reduce((sum, f) => sum + itemSize(f), 0)
    if (segment.length > 1 && total > MAX_BATCH_BYTES) {
      out.push(...segment.map((f) => [f]))
    } else {
      out.push(segment)
    }
  }
  return out
}

export async function uploadInBatches<T = File>(files: T[], deps: UploadDeps<T>): Promise<UploadOutcome<T>> {
  const outcome: UploadOutcome<T> = { uploaded: 0, failed: [], quotaBlocked: [], duplicates: [], message: '' }

  /** Returns false when the remaining files must not be attempted. */
  async function sendGroup(originals: T[], prepared: T[]): Promise<boolean> {
    if (!deps.isCurrent()) return false
    try {
      const items = await deps.send(prepared)
      outcome.uploaded += originals.length
      deps.onUploaded(items, outcome.uploaded)
      return true
    } catch (err) {
      if (!deps.isCurrent()) return false
      const response = (err as HttpError).response
      const status = response?.status
      const code = response?.data?.error?.code
      outcome.message = response?.data?.error?.message || outcome.message
      if (status === 429) {
        outcome.quotaBlocked.push(...originals)
        return false
      }
      // A 4xx means nothing was saved, but one bad photo rejects its neighbours too.
      // After a 5xx or a lost response some photos may already be saved; resending could duplicate them.
      const rejected = status !== undefined && status >= 400 && status < 500
      if (rejected && originals.length > 1) {
        for (let i = 0; i < originals.length; i++) {
          if (!(await sendGroup([originals[i]], [prepared[i]]))) {
            const rest = originals.slice(i + 1)
            if (outcome.quotaBlocked.length) outcome.quotaBlocked.push(...rest)
            else outcome.failed.push(...rest)
            return false
          }
        }
        return true
      }
      if (status === 409 && code === 'DUPLICATE_ITEM_IMAGE') {
        outcome.duplicates.push(...originals)
        return true
      }
      outcome.failed.push(...originals)
      return rejected
    }
  }

  for (let start = 0; start < files.length; start += UPLOAD_BATCH_SIZE) {
    if (!deps.isCurrent()) break
    const batch = files.slice(start, start + UPLOAD_BATCH_SIZE)
    // The server can still read formats the browser cannot decode, such as HEIC.
    const prepared = await Promise.all(batch.map((f) => deps.prepare(f).catch(() => f)))
    let offset = 0
    let keepGoing = true
    for (const group of splitBySize(prepared)) {
      const originals = batch.slice(offset, offset + group.length)
      offset += group.length
      keepGoing = await sendGroup(originals, group)
      if (!keepGoing) break
    }
    if (!keepGoing) {
      const rest = [...batch.slice(offset), ...files.slice(start + UPLOAD_BATCH_SIZE)]
      if (outcome.quotaBlocked.length) outcome.quotaBlocked.push(...rest)
      else outcome.failed.push(...rest)
      break
    }
  }
  return outcome
}
