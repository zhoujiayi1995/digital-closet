import { useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  assistantApi,
  type DailyQuickPrompt,
  type DailySuggestionsResponse,
} from '../api'

export const DAILY_SUGGESTIONS_QUERY_KEY = ['assistant-daily-suggestions'] as const

const AI_CACHE_STALE_MS = 5 * 60_000
const TRANSIENT_FALLBACK_STALE_MS = 15_000

export const FALLBACK_QUICK_PROMPTS: DailyQuickPrompt[] = [
  {
    tag: 'TODAY',
    title: '今天穿什么最合适？',
    text: '结合我所在城市今天的天气和我的个人笔记，从衣柜里给我推荐 2 套今天穿的搭配，并说明理由。',
  },
  {
    tag: 'AUDIT',
    title: '盘点闲置与没穿过的衣服',
    text: '帮我盘点一下衣柜里从未穿过或超过 90 天没穿的衣服，看看哪些还能和现有单品救活，哪些建议断舍离？',
  },
  {
    tag: 'PACKING',
    title: '周末 3 天短途胶囊打包',
    text: '我周末要出门 3 天，请结合当地近期天气帮我从衣柜挑一个最精简、可以互相叠穿的胶囊行李清单。',
  },
  {
    tag: 'GAP',
    title: '衣橱体检：最缺什么单品？',
    text: '分析一下我现在的衣橱结构和温区分布，我最缺什么品类的单品？如果要补 1~2 件最百搭的，建议买什么？',
  },
]

function resolveStaleTime(data?: DailySuggestionsResponse): number {
  if (data && data.generation_mode === 'fallback' && data.ai_available) {
    return TRANSIENT_FALLBACK_STALE_MS
  }
  return AI_CACHE_STALE_MS
}

/**
 * Silently pre-warms today's AI quick prompts in the background right after the
 * user enters the authenticated shell, so the advisor sheet renders immediately.
 */
export function usePrewarmDailySuggestions(userId?: string | null, aiEnabled?: boolean) {
  const qc = useQueryClient()
  const prevAiRef = useRef<{ userId: string; enabled: boolean | undefined } | null>(null)

  useEffect(() => {
    const prev = prevAiRef.current
    prevAiRef.current = userId ? { userId, enabled: aiEnabled } : null
    if (!userId || !aiEnabled) return
    const aiJustEnabled = prev?.userId === userId && prev.enabled === false

    let cancelled = false
    const run = async () => {
      if (cancelled) return
      try {
        if (aiJustEnabled) {
          await qc.invalidateQueries({ queryKey: DAILY_SUGGESTIONS_QUERY_KEY })
        }
        await qc.prefetchQuery({
          queryKey: DAILY_SUGGESTIONS_QUERY_KEY,
          queryFn: assistantApi.dailySuggestions,
          staleTime: (q) => resolveStaleTime(q.state.data as DailySuggestionsResponse | undefined),
        })
        if (cancelled) return
        const cached = qc.getQueryData<DailySuggestionsResponse>(DAILY_SUGGESTIONS_QUERY_KEY)
        if (cached && cached.generation_mode === 'ai' && !cached.is_cached) {
          void qc.invalidateQueries({ queryKey: ['ai-quota'] })
        }
      } catch {
        // Silent background prewarm must never surface errors on Home/shell.
      }
    }

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(() => void run(), { timeout: 800 })
      return () => {
        cancelled = true
        win.cancelIdleCallback?.(idleId)
      }
    }
    const timer = window.setTimeout(() => void run(), 150)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [userId, aiEnabled, qc])
}

export function useDailySuggestions(options?: { enabled?: boolean }) {
  const enabled = options?.enabled ?? true
  const qc = useQueryClient()
  const syncedQuotaKeyRef = useRef<string | null>(null)

  const query = useQuery<DailySuggestionsResponse>({
    queryKey: DAILY_SUGGESTIONS_QUERY_KEY,
    queryFn: assistantApi.dailySuggestions,
    enabled,
    staleTime: (q) => resolveStaleTime(q.state.data as DailySuggestionsResponse | undefined),
    retry: false,
  })

  // Sync /me AI quota readout when today's first lazy AI generation ran
  useEffect(() => {
    const d = query.data
    if (!d || d.is_cached || d.generation_mode !== 'ai') return
    const key = `${d.date}:${d.generated_at || ''}`
    if (syncedQuotaKeyRef.current === key) return
    syncedQuotaKeyRef.current = key
    void qc.invalidateQueries({ queryKey: ['ai-quota'] })
  }, [query.data, qc])

  const refreshMutation = useMutation({
    mutationFn: assistantApi.refreshDailySuggestions,
    onSuccess: (next) => {
      qc.setQueryData(DAILY_SUGGESTIONS_QUERY_KEY, next)
      void qc.invalidateQueries({ queryKey: ['ai-quota'] })
    },
  })

  return {
    data: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
    isRefreshing: refreshMutation.isPending,
    refresh: () => refreshMutation.mutateAsync(),
    quickPrompts:
      query.data?.quick_prompts && query.data.quick_prompts.length > 0
        ? query.data.quick_prompts
        : FALLBACK_QUICK_PROMPTS,
  }
}
