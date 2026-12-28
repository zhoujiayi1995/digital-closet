import { create } from 'zustand'

export type AiJobType =
  | 'segmentation'
  | 'attribute_recognition'
  | 'outfit_ai_render'
  | 'ai_styling'
  | 'outfit_cover_render'
  | string

export type AiJobStatus = 'queued' | 'processing' | 'succeeded' | 'failed' | 'timeout' | 'cancelled'

export interface JobRecord {
  id: string
  job_type: AiJobType
  status: AiJobStatus
  progress: number
  target_type?: string | null
  target_id?: string | null
  queue_position?: number
  estimated_wait_seconds?: number
  result?: Record<string, unknown> | null
  error_code?: string | null
  error_message?: string | null
  created_at?: string | null
  started_at?: string | null
  finished_at?: string | null
}

export interface AiJobToast {
  id: string
  jobType: AiJobType
  status: 'succeeded' | 'failed'
  message: string
  targetId?: string | null
  createdAt: number
}

const TRACKED_KEY = 'dc:ai_tracked_jobs'
const LAST_SUGGESTION_KEY = 'dc:ai_last_suggestion'

export const AI_MODEL_JOB_TYPES = new Set<string>([
  'segmentation',
  'attribute_recognition',
  'outfit_ai_render',
  'ai_styling',
])

export function isJobActive(status?: string | null): boolean {
  return status === 'queued' || status === 'processing'
}

export function isJobTerminal(status?: string | null): boolean {
  return status === 'succeeded' || status === 'failed' || status === 'timeout' || status === 'cancelled'
}

function readSessionList(key: string): string[] {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string' && x.length > 0) : []
  } catch {
    return []
  }
}

function writeSessionList(key: string, list: string[]) {
  try {
    if (list.length) sessionStorage.setItem(key, JSON.stringify(list))
    else sessionStorage.removeItem(key)
  } catch {
    // ignore storage errors
  }
}

function readSessionString(key: string): string | null {
  try {
    return sessionStorage.getItem(key) || null
  } catch {
    return null
  }
}

function writeSessionString(key: string, value: string | null) {
  try {
    if (value) sessionStorage.setItem(key, value)
    else sessionStorage.removeItem(key)
  } catch {
    // ignore storage errors
  }
}

function buildToastMessage(job: JobRecord): string {
  const ok = job.status === 'succeeded'
  if (ok && job.result?.skipped) return '单品或处理设置已变化，已跳过本次任务'
  switch (job.job_type) {
    case 'segmentation':
      return ok ? '衣物图片已处理，可直接用于搭配' : '衣物抠图失败，可改用原图或重试'
    case 'attribute_recognition':
      return ok ? 'AI 属性识别已完成，已自动填充信息' : 'AI 属性识别失败，可稍后重试'
    case 'outfit_ai_render':
      return ok ? 'AI 搭配效果图已渲染完成' : 'AI 效果图生成失败，请稍后重试'
    case 'ai_styling':
      return ok ? 'AI 搭配方案已生成，点击查看' : 'AI 搭配生成失败，请稍后重试'
    default:
      return ok ? '后台处理已完成' : '后台处理失败'
  }
}

interface AiJobState {
  trackedIds: string[]
  jobsById: Record<string, JobRecord>
  toasts: AiJobToast[]
  lastSuggestionId: string | null
  activeRenderSheetOutfitId: string | null
  resetEpoch: number
  trackJob: (jobId: string, optimistic?: Partial<JobRecord>) => void
  trackJobs: (entries: { id: string; optimistic?: Partial<JobRecord> }[]) => void
  ingestJobs: (jobs: JobRecord[], queriedIds: string[]) => { newlyFinished: JobRecord[]; chainedIds: string[] }
  dismissToast: (id: string) => void
  setLastSuggestionId: (id: string | null) => void
  setActiveRenderSheetOutfitId: (outfitId: string | null) => void
  clearAll: () => void
}

export const useAiJobStore = create<AiJobState>((set, get) => ({
  trackedIds: readSessionList(TRACKED_KEY),
  jobsById: {},
  toasts: [],
  lastSuggestionId: readSessionString(LAST_SUGGESTION_KEY),
  activeRenderSheetOutfitId: null,
  resetEpoch: 0,

  trackJob: (jobId, optimistic) => {
    if (!jobId) return
    get().trackJobs([{ id: jobId, optimistic }])
  },

  trackJobs: (entries) => {
    const valid = entries.filter((e) => Boolean(e.id))
    if (!valid.length) return
    set((state) => {
      const nextTracked = new Set(state.trackedIds)
      const nextMap = { ...state.jobsById }
      const nowIso = new Date().toISOString()
      for (const { id, optimistic } of valid) {
        nextTracked.add(id)
        if (!nextMap[id] || isJobTerminal(nextMap[id].status)) {
          nextMap[id] = {
            id,
            job_type: optimistic?.job_type || 'segmentation',
            status: optimistic?.status || 'queued',
            progress: optimistic?.progress ?? 5,
            target_type: optimistic?.target_type ?? null,
            target_id: optimistic?.target_id ?? null,
            queue_position: optimistic?.queue_position ?? 0,
            estimated_wait_seconds: optimistic?.estimated_wait_seconds ?? 12,
            created_at: optimistic?.created_at || nowIso,
          }
        }
      }
      const list = Array.from(nextTracked)
      writeSessionList(TRACKED_KEY, list)
      return { trackedIds: list, jobsById: nextMap }
    })
  },

  ingestJobs: (jobs, queriedIds) => {
    const state = get()
    const prevTracked = new Set(state.trackedIds)
    const nextTracked = new Set(state.trackedIds)
    const nextMap = { ...state.jobsById }
    const newlyFinished: JobRecord[] = []
    const chainedIds: string[] = []
    const nextToasts = [...state.toasts]
    const seenReturned = new Set<string>()
    const now = Date.now()
    const nowIso = new Date().toISOString()

    for (const job of jobs) {
      seenReturned.add(job.id)
      const prev = state.jobsById[job.id]
      const wasActiveOrTracked = prevTracked.has(job.id) || (prev ? isJobActive(prev.status) : false)
      nextMap[job.id] = job

      if (isJobActive(job.status)) {
        nextTracked.add(job.id)
      } else if (isJobTerminal(job.status)) {
        nextTracked.delete(job.id)
        if (wasActiveOrTracked && (!prev || !isJobTerminal(prev.status))) {
          newlyFinished.push(job)

          // Auto-follow chained attribute recognition job spawned after segmentation
          const attrJobId =
            job.status === 'succeeded' && job.result && typeof job.result.attribute_job_id === 'string'
              ? job.result.attribute_job_id
              : null
          if (attrJobId && !isJobTerminal(nextMap[attrJobId]?.status)) {
            chainedIds.push(attrJobId)
            nextTracked.add(attrJobId)
            if (!nextMap[attrJobId]) {
              nextMap[attrJobId] = {
                id: attrJobId,
                job_type: 'attribute_recognition',
                status: 'queued',
                progress: 10,
                target_type: 'item',
                target_id: job.target_id,
                created_at: nowIso,
              }
            }
          }

          if (AI_MODEL_JOB_TYPES.has(job.job_type) && !nextToasts.some((t) => t.id === job.id)) {
            nextToasts.push({
              id: job.id,
              jobType: job.job_type,
              status: job.status === 'succeeded' ? 'succeeded' : 'failed',
              message: buildToastMessage(job),
              targetId: job.target_id,
              createdAt: now,
            })
          }
        }
      }
    }

    // Prune tracked IDs that we explicitly queried but no longer exist on the server
    for (const qid of queriedIds) {
      if (!seenReturned.has(qid) && !chainedIds.includes(qid)) {
        nextTracked.delete(qid)
        delete nextMap[qid]
      }
    }

    const list = Array.from(nextTracked)
    writeSessionList(TRACKED_KEY, list)

    // Keep at most 4 recent toasts
    const trimmedToasts = nextToasts.slice(-4)
    set({
      trackedIds: list,
      jobsById: nextMap,
      toasts: trimmedToasts,
    })

    return { newlyFinished, chainedIds }
  },

  dismissToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    })),

  setLastSuggestionId: (id) => {
    writeSessionString(LAST_SUGGESTION_KEY, id)
    set({ lastSuggestionId: id })
  },

  setActiveRenderSheetOutfitId: (outfitId) => set({ activeRenderSheetOutfitId: outfitId }),

  clearAll: () => {
    writeSessionList(TRACKED_KEY, [])
    writeSessionString(LAST_SUGGESTION_KEY, null)
    set((state) => ({
      trackedIds: [],
      jobsById: {},
      toasts: [],
      lastSuggestionId: null,
      activeRenderSheetOutfitId: null,
      resetEpoch: state.resetEpoch + 1,
    }))
  },
}))
