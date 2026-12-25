import { useMemo } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, ChevronRight, AlertCircle, X } from 'lucide-react'
import {
  AI_MODEL_JOB_TYPES,
  isJobActive,
  useAiJobStore,
  type AiJobToast,
  type JobRecord,
} from '../../stores/aiJobStore'
import { AiEqualizer, useElapsedSeconds } from './AiLoading'
import { SPRING_SNAPPY } from '../../lib/motion'

export function isJobOnCurrentRoute(job: JobRecord, pathname: string, search: string): boolean {
  if (job.job_type === 'ai_styling') {
    return pathname.startsWith('/styling')
  }
  if (job.job_type === 'outfit_ai_render') {
    const sp = new URLSearchParams(search)
    return pathname === '/canvas' && Boolean(job.target_id && sp.get('outfit') === job.target_id)
  }
  if (job.job_type === 'segmentation' || job.job_type === 'attribute_recognition') {
    if (pathname.startsWith('/wardrobe')) return true
    if (job.target_id && pathname === `/items/${job.target_id}`) return true
  }
  return false
}

export function shouldSuppressJobToast(
  toast: Pick<AiJobToast, 'jobType' | 'targetId'>,
  pathname: string,
  search: string,
  activeRenderSheetOutfitId: string | null,
): boolean {
  if (toast.jobType === 'outfit_ai_render') {
    const sp = new URLSearchParams(search)
    return (
      pathname === '/canvas' &&
      Boolean(
        toast.targetId &&
          sp.get('outfit') === toast.targetId &&
          activeRenderSheetOutfitId === toast.targetId,
      )
    )
  }
  return isJobOnCurrentRoute(
    {
      id: '',
      job_type: toast.jobType,
      status: 'succeeded',
      progress: 100,
      target_id: toast.targetId,
    },
    pathname,
    search,
  )
}

function targetRouteForJob(jobType: string, targetId?: string | null): string {
  switch (jobType) {
    case 'ai_styling':
      return targetId ? `/styling?mode=ai&suggestion=${targetId}` : '/styling?mode=ai'
    case 'outfit_ai_render':
      return targetId ? `/canvas?outfit=${targetId}&ai_render=1` : '/outfits'
    case 'attribute_recognition':
      return targetId ? `/items/${targetId}` : '/wardrobe'
    case 'segmentation':
      return targetId ? `/items/${targetId}` : '/wardrobe'
    default:
      return '/wardrobe'
  }
}

function activeSummary(jobs: JobRecord[]): { label: string; tone: 'acid' | 'violet'; progress: number; primary: JobRecord } {
  const primary = jobs[0]
  const count = jobs.length
  const maxProgress = Math.max(...jobs.map((j) => j.progress || 0), 10)
  const hasStyling = jobs.some((j) => j.job_type === 'ai_styling')
  const hasRender = jobs.some((j) => j.job_type === 'outfit_ai_render')
  const hasAttr = jobs.some((j) => j.job_type === 'attribute_recognition')
  const hasSeg = jobs.some((j) => j.job_type === 'segmentation')

  if (count === 1) {
    if (primary.job_type === 'ai_styling') {
      return { label: 'AI 搭配方案生成中', tone: 'violet', progress: maxProgress, primary }
    }
    if (primary.job_type === 'outfit_ai_render') {
      return { label: 'AI 搭配效果图渲染中', tone: 'violet', progress: maxProgress, primary }
    }
    if (primary.job_type === 'attribute_recognition') {
      return { label: 'AI 识别单品属性中', tone: 'violet', progress: maxProgress, primary }
    }
    return { label: '衣物图片处理中', tone: 'acid', progress: maxProgress, primary }
  }

  const parts: string[] = []
  if (hasSeg) parts.push('抠图')
  if (hasAttr) parts.push('识别')
  if (hasRender) parts.push('生图')
  if (hasStyling) parts.push('搭配')
  return {
    label: `后台 ${count} 项 AI 任务（${parts.join('/')}）`,
    tone: hasStyling || hasRender ? 'violet' : 'acid',
    progress: maxProgress,
    primary,
  }
}

export function AiJobDock({ isCanvas }: { isCanvas: boolean }) {
  const location = useLocation()
  const navigate = useNavigate()
  const jobsById = useAiJobStore((s) => s.jobsById)
  const toasts = useAiJobStore((s) => s.toasts)
  const activeRenderSheetOutfitId = useAiJobStore((s) => s.activeRenderSheetOutfitId)
  const dismissToast = useAiJobStore((s) => s.dismissToast)

  const backgroundActiveJobs = useMemo(() => {
    return Object.values(jobsById)
      .filter((j) => AI_MODEL_JOB_TYPES.has(j.job_type) && isJobActive(j.status))
      .filter((j) => !isJobOnCurrentRoute(j, location.pathname, location.search))
      .sort((a, b) => (Date.parse(b.created_at || '') || 0) - (Date.parse(a.created_at || '') || 0))
  }, [jobsById, location.pathname, location.search])

  // Only show toast globally when user is NOT already looking at that job's exact view
  const visibleToast = useMemo(() => {
    for (let i = toasts.length - 1; i >= 0; i--) {
      const t = toasts[i]
      if (!shouldSuppressJobToast(t, location.pathname, location.search, activeRenderSheetOutfitId)) {
        return t
      }
    }
    return null
  }, [toasts, location.pathname, location.search, activeRenderSheetOutfitId])

  const summary = backgroundActiveJobs.length ? activeSummary(backgroundActiveJobs) : null
  const elapsed = useElapsedSeconds(Boolean(summary), summary?.primary.started_at || summary?.primary.created_at)

  if (!summary && !visibleToast) return null

  const positionClass = isCanvas
    ? 'top-[calc(62px+env(safe-area-inset-top))] left-1/2 -translate-x-1/2'
    : 'bottom-[calc(74px+max(14px,env(safe-area-inset-bottom)))] left-1/2 -translate-x-1/2'

  return (
    <div className={`fixed ${positionClass} z-40 w-[calc(100%-28px)] max-w-[398px] pointer-events-none`}>
      <AnimatePresence mode="wait">
        {summary ? (
          <motion.button
            key="active-dock"
            type="button"
            initial={{ opacity: 0, y: isCanvas ? -10 : 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: isCanvas ? -10 : 12, scale: 0.96 }}
            transition={SPRING_SNAPPY}
            onClick={() => navigate(targetRouteForJob(summary.primary.job_type, summary.primary.target_id))}
            className={`pointer-events-auto w-full text-left rounded-xl bg-elevated border-2 ${
              summary.tone === 'violet' ? 'border-accent-violet' : 'border-accent'
            } shadow-hard px-3 py-2.5 space-y-1.5 pressable`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <AiEqualizer tone={summary.tone} />
                <span className="text-caption font-extrabold text-fg truncate">{summary.label}</span>
              </div>
              <div className="flex items-center gap-1 shrink-0 text-[11px] font-mono font-bold text-fg-secondary tabular">
                {elapsed > 0 && <span>{elapsed}s</span>}
                <ChevronRight size={14} strokeWidth={2.4} />
              </div>
            </div>
            <div className="h-1 rounded-full bg-sunken overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ai-progress-indeterminate ${
                  summary.tone === 'violet' ? 'bg-accent-violet' : 'bg-accent'
                }`}
                style={{ width: `${Math.max(15, Math.min(95, summary.progress))}%` }}
              />
            </div>
          </motion.button>
        ) : visibleToast ? (
          <motion.div
            key={`toast-${visibleToast.id}`}
            role="status"
            initial={{ opacity: 0, y: isCanvas ? -10 : 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: isCanvas ? -10 : 12, scale: 0.96 }}
            transition={SPRING_SNAPPY}
            className={`pointer-events-auto w-full rounded-xl border-2 shadow-hard px-3 py-2.5 flex items-center justify-between gap-2 ${
              visibleToast.status === 'succeeded'
                ? 'bg-accent text-[#0b0c0f] border-[#0b0c0f]'
                : 'bg-elevated text-danger border-danger'
            }`}
          >
            <button
              type="button"
              onClick={() => {
                dismissToast(visibleToast.id)
                navigate(targetRouteForJob(visibleToast.jobType, visibleToast.targetId))
              }}
              className="flex items-center gap-2 min-w-0 flex-1 text-left"
            >
              {visibleToast.status === 'succeeded' ? (
                <Check size={15} strokeWidth={2.8} className="shrink-0" />
              ) : (
                <AlertCircle size={15} strokeWidth={2.4} className="shrink-0" />
              )}
              <span className="text-caption font-extrabold truncate">{visibleToast.message}</span>
            </button>
            <button
              type="button"
              aria-label="关闭通知"
              onClick={() => dismissToast(visibleToast.id)}
              className="p-1 rounded hover:bg-black/10 shrink-0"
            >
              <X size={14} strokeWidth={2.4} />
            </button>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  )
}
