export const UPLOAD_PICK_LIMIT = 30
/** Small batches keep each request short on mobile networks and under the proxy body limit. */
export const UPLOAD_BATCH_SIZE = 3
const MAX_BATCH_BYTES = 18 * 1024 * 1024

export interface UploadedItem {
  id: string
  job_id?: string
  queue_position?: number
  estimated_wait_seconds?: number
}

export interface UploadDeps {
  prepare: (file: File) => Promise<File>
  send: (files: File[]) => Promise<UploadedItem[]>
  /** False once the account changed; nothing more may be sent then. */
  isCurrent: () => boolean
  onUploaded: (items: UploadedItem[], doneCount: number) => void
}

export interface UploadOutcome {
  uploaded: number
  failed: File[]
  /** Not sent because the daily cloud quota ran out. */
  quotaBlocked: File[]
  message: string
}

interface HttpError {
  response?: { status?: number; data?: { error?: { code?: string; message?: string } } }
}

function splitBySize(files: File[]): File[][] {
  const total = files.reduce((sum, f) => sum + f.size, 0)
  return files.length > 1 && total > MAX_BATCH_BYTES ? files.map((f) => [f]) : [files]
}

export async function uploadInBatches(files: File[], deps: UploadDeps): Promise<UploadOutcome> {
  const outcome: UploadOutcome = { uploaded: 0, failed: [], quotaBlocked: [], message: '' }

  /** Returns false when the remaining files must not be attempted. */
  async function sendGroup(originals: File[], prepared: File[]): Promise<boolean> {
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
