import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { pollInterval, POLL_LIMIT_MS } from '../lib/jobPolling'
import { jobsApi } from '../api'
import { isJobActive, useAiJobStore, type JobRecord } from '../stores/aiJobStore'

export async function fetchTrackedJobs(idsSnapshot: string[]) {
  // Bound the query string, not the number of jobs we can follow.
  const jobs = new Map<string, JobRecord>()
  for (let i = 0; i < Math.max(1, idsSnapshot.length); i += 40) {
    const res = await jobsApi.query({ active: i === 0, ids: idsSnapshot.slice(i, i + 40) })
    for (const job of (res.jobs || []) as JobRecord[]) jobs.set(job.id, job)
  }
  return {
    jobs: [...jobs.values()],
    queriedIds: idsSnapshot,
  }
}

export function useGlobalJobMonitor(enabled: boolean) {
  const qc = useQueryClient()
  const trackedIds = useAiJobStore((s) => s.trackedIds)
  const jobsById = useAiJobStore((s) => s.jobsById)
  const toasts = useAiJobStore((s) => s.toasts)
  const ingestJobs = useAiJobStore((s) => s.ingestJobs)
  const dismissToast = useAiJobStore((s) => s.dismissToast)

  const trackedIdsRef = useRef<string[]>(trackedIds)
  trackedIdsRef.current = trackedIds

  const hasActive =
    trackedIds.length > 0 || Object.values(jobsById).some((j) => isJobActive(j.status))

  const trackedKey = trackedIds.join(',')
  const query = useQuery({
    queryKey: ['global-ai-jobs'],
    enabled,
    queryFn: async () => {
      const idsSnapshot = [...trackedIdsRef.current]
      return fetchTrackedJobs(idsSnapshot)
    },
    refetchOnWindowFocus: true,
    refetchInterval: (q) => pollInterval(q, trackedKey, 1500),
  })

  const { refetch } = query
  const [expired, setExpired] = useState('')
  useEffect(() => {
    if (!enabled || !trackedKey) return
    const timer = window.setTimeout(() => void refetch(), 350)
    const deadline = window.setTimeout(() => setExpired(trackedKey), POLL_LIMIT_MS)
    return () => {
      window.clearTimeout(timer)
      window.clearTimeout(deadline)
    }
  }, [enabled, trackedKey, refetch])

  // Sync fetched jobs into the global store and invalidate affected queries on completion
  useEffect(() => {
    if (!query.data) return
    const { newlyFinished, chainedIds } = ingestJobs(query.data.jobs, query.data.queriedIds)
    if (!newlyFinished.length && !chainedIds.length) return

    let invItems = false
    let invOutfits = false
    const itemIds = new Set<string>()
    const outfitIds = new Set<string>()
    const suggestionIds = new Set<string>()

    for (const j of newlyFinished) {
      if (j.job_type === 'segmentation' || j.job_type === 'attribute_recognition') {
        invItems = true
        if (j.target_id) itemIds.add(j.target_id)
      } else if (j.job_type === 'outfit_ai_render') {
        invOutfits = true
        if (j.target_id) outfitIds.add(j.target_id)
      } else if (j.job_type === 'outfit_cover_render') {
        invOutfits = true
      } else if (j.job_type === 'ai_styling') {
        if (j.target_id) suggestionIds.add(j.target_id)
      }
    }

    if (invItems) {
      void qc.invalidateQueries({ queryKey: ['items'] })
      void qc.invalidateQueries({ queryKey: ['item-facets'] })
      void qc.invalidateQueries({ queryKey: ['suitable'] })
      void qc.invalidateQueries({ queryKey: ['stats'] })
    }
    for (const iid of itemIds) {
      void qc.invalidateQueries({ queryKey: ['item', iid] })
    }
    if (invOutfits) {
      void qc.invalidateQueries({ queryKey: ['outfits'] })
      void qc.invalidateQueries({ queryKey: ['wear-suggestions'] })
    }
    for (const oid of outfitIds) {
      void qc.invalidateQueries({ queryKey: ['outfit-renders', oid] })
    }
    for (const sid of suggestionIds) {
      void qc.invalidateQueries({ queryKey: ['styling-suggestion', sid] })
    }
  }, [query.data, ingestJobs, qc])

  // Auto-dismiss completion toasts
  useEffect(() => {
    if (!toasts.length) return
    const timers = toasts.map((t) => {
      const remaining = Math.max(800, 4500 - (Date.now() - t.createdAt))
      return window.setTimeout(() => dismissToast(t.id), remaining)
    })
    return () => {
      timers.forEach((id) => window.clearTimeout(id))
    }
  }, [toasts, dismissToast])

  return {
    hasActive,
    isFetching: query.isFetching,
    needsRefresh: enabled && (query.isError || (hasActive && expired === trackedKey)),
    refetch,
  }
}
