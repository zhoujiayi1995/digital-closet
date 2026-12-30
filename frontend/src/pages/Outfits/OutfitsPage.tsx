import { pollInterval } from '../../lib/jobPolling'
import { LoadError } from '../../components/ui/LoadError'
import { useClosetDay } from '../../hooks/useClosetDay'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CalendarDays, Check, Plus, Search, Shuffle, X } from 'lucide-react'
import { motion } from 'framer-motion'
import { dictApi, outfitsApi, wearApi } from '../../api'
import { isJobActive, useAiJobStore } from '../../stores/aiJobStore'
import { useThemeStore } from '../../stores/themeStore'
import { AiImageScanOverlay, AiSpinner } from '../../components/ui/AiLoading'
import { EmptyState, ItemThumb, SectionHead, SkeletonGrid, SortSelect } from '../../components/ui/primitives'
import { SPRING_SNAPPY, STAGGER_CONTAINER, STAGGER_ITEM } from '../../lib/motion'
import { resolveThemedCoverUrl, type ThemedCoverUrls } from '../../lib/outfitLayout'

interface OutfitCard {
  id: string
  name: string
  cover_url?: string
  cover_urls?: ThemedCoverUrls | null
  cover_is_ai?: boolean
  cover_ai_mode?: string | null
  cover_status?: string
  item_count?: number
  wear_count?: number
  occasions?: string[]
}

const OUTFIT_SORTS = [
  { key: '-created_at', label: '最新创建' },
  { key: '-wear_count', label: '最常穿' },
]

export default function OutfitsPage() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const loadMoreRef = useRef<HTMLDivElement>(null)

  const sort = params.get('sort') || '-created_at'
  const occasion = params.get('occasion') || ''
  const [q, setQ] = useState(params.get('q') || '')
  const [notice, setNotice] = useState('')
  const [wornBusy, setWornBusy] = useState<string | null>(null)
  const [wornDone, setWornDone] = useState<string | null>(null)
  const today = useClosetDay()
  const effectiveTheme = useThemeStore((s) => s.effectiveTheme)

  const patchParams = useCallback(
    (patch: Record<string, string | null>) => {
      setParams((prev) => {
        const next = new URLSearchParams(prev)
        for (const [k, v] of Object.entries(patch)) {
          if (v === null || v === '') next.delete(k)
          else next.set(k, v)
        }
        return next
      })
    },
    [setParams],
  )

  useEffect(() => {
    const cur = params.get('q') || ''
    if (q === cur) return
    const t = window.setTimeout(() => patchParams({ q: q.trim() || null }), 280)
    return () => window.clearTimeout(t)
  }, [q, params, patchParams])

  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(''), 3200)
    return () => window.clearTimeout(t)
  }, [notice])

  const dicts = useQuery({ queryKey: ['dictionaries'], queryFn: dictApi.dictionaries })

  const outfitsQuery = useInfiniteQuery({
    queryKey: ['outfits', sort, occasion, params.get('q') || ''],
    queryFn: ({ pageParam }) =>
      outfitsApi.list({
        q: params.get('q') || undefined,
        sort,
        occasion: occasion ? [occasion] : undefined,
        cursor: pageParam,
        limit: 30,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.has_more ? last.next_cursor : undefined),
    refetchInterval: (query) => {
      const list = query.state.data?.pages.flatMap((p) => p.items || []) || []
      const pending = list.filter(
        (o: OutfitCard) => o.cover_status === 'pending' || o.cover_status === 'processing',
      )
      return pollInterval(query, pending.map((o: OutfitCard) => o.id).join(','), 2000)
    },
  })

  useEffect(() => {
    const el = loadMoreRef.current
    if (!el || !outfitsQuery.hasNextPage || outfitsQuery.isFetchingNextPage) return
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && outfitsQuery.hasNextPage && !outfitsQuery.isFetchingNextPage) {
          void outfitsQuery.fetchNextPage()
        }
      },
      { rootMargin: '200px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [outfitsQuery.hasNextPage, outfitsQuery.isFetchingNextPage])

  const outfits = (outfitsQuery.data?.pages.flatMap((p) => p.items) || []) as OutfitCard[]
  const jobsById = useAiJobStore((s) => s.jobsById)
  const renderingOutfitIds = useMemo(() => {
    const ids = new Set<string>()
    for (const j of Object.values(jobsById)) {
      if (j.job_type === 'outfit_ai_render' && isJobActive(j.status) && j.target_id) {
        ids.add(j.target_id)
      }
    }
    return ids
  }, [jobsById])

  async function wearToday(e: React.MouseEvent, o: OutfitCard) {
    e.stopPropagation()
    if (wornBusy) return
    setWornBusy(o.id)
    try {
      await wearApi.create({ worn_date: today, log_type: 'actual', outfit_id: o.id })
      setWornDone(o.id)
      setNotice(`今天穿这套：${o.name}`)
      window.setTimeout(() => setWornDone((cur) => (cur === o.id ? null : cur)), 2000)
    } catch (err: unknown) {
      const code = (err as { response?: { data?: { error?: { code?: string } } } })?.response?.data?.error?.code
      setNotice(code === 'DUPLICATE_WEAR_LOG' ? `今天已经穿过「${o.name}」啦` : '记录失败，请重试')
    } finally {
      setWornBusy(null)
    }
  }

  return (
    <div className="max-w-[var(--workspace-max-w)] mx-auto px-4 md:px-6 lg:px-8 pt-6 md:pt-7">
      <SectionHead
        zh="搭配"
        extra={
          <button
            type="button"
            onClick={() => navigate('/calendar')}
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg bg-elevated border-[1.5px] border-line-strong text-caption font-bold text-fg-secondary hover:text-fg hover:border-fg pressable"
          >
            <CalendarDays size={14} strokeWidth={2} />
            穿搭日历
          </button>
        }
      />

      {/* 双核心创作大卡 */}
      <div className="grid grid-cols-2 gap-3 md:gap-4 mb-3 md:mb-5">
        <motion.button
          type="button"
          whileTap={{ x: 2, y: 2 }}
          transition={SPRING_SNAPPY}
          onClick={() => navigate('/canvas')}
          data-tone="lime"
          className="text-left p-3.5 sticker-card rounded-xl text-fg pressable flex flex-col justify-between min-h-[96px]"
        >
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] font-bold tracking-wider uppercase opacity-75">CANVAS</span>
            <span className="w-7 h-7 rounded-lg tone-badge-lime flex items-center justify-center">
              <Plus size={16} strokeWidth={2.5} />
            </span>
          </div>
          <div className="mt-3">
            <div className="display-title text-h2 leading-tight">自由画布</div>
            <div className="text-[11px] font-semibold opacity-75 mt-0.5">上手拼一套</div>
          </div>
        </motion.button>

        <motion.button
          type="button"
          whileTap={{ x: 2, y: 2 }}
          transition={SPRING_SNAPPY}
          onClick={() => navigate('/styling')}
          data-tone="violet"
          className="text-left p-3.5 sticker-card rounded-xl text-fg pressable flex flex-col justify-between min-h-[96px]"
        >
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] font-bold tracking-wider uppercase opacity-75">MIX & MATCH</span>
            <span className="w-7 h-7 rounded-lg bg-accent-violet text-accent-violet-ink flex items-center justify-center">
              <Shuffle size={15} strokeWidth={2.3} />
            </span>
          </div>
          <div className="mt-3">
            <div className="display-title text-h2 leading-tight">灵感试搭</div>
            <div className="text-[11px] font-semibold opacity-75 mt-0.5">随机试一套</div>
          </div>
        </motion.button>
      </div>

      {notice && (
        <motion.div
          role="status"
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-4 px-3.5 py-2.5 rounded-xl bg-accent text-[#0b0c0f] border-2 border-[#0b0c0f] shadow-hard-sm text-body-sm font-bold flex items-center justify-between gap-3"
        >
          <span className="truncate">{notice}</span>
          <button
            type="button"
            className="text-caption underline shrink-0"
            onClick={() => navigate('/calendar')}
          >
            看日历 →
          </button>
        </motion.div>
      )}

      {/* 搜索 + 场合筛选 + 排序 */}
      <div className="space-y-3 mb-5">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="relative md:flex-1 md:max-w-[360px]">
            <Search
              size={15}
              strokeWidth={2}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-tertiary pointer-events-none"
              aria-hidden
            />
            <input
              className="input pl-9 pr-9 py-2.5 text-body-sm"
              placeholder="搜索搭配名称"
              aria-label="搜索搭配"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            {q && (
              <button
                type="button"
                aria-label="清除搜索"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-fg-tertiary hover:text-fg"
                onClick={() => {
                  setQ('')
                  patchParams({ q: null })
                }}
              >
                <X size={15} strokeWidth={2} />
              </button>
            )}
          </div>

          <div className="hidden md:flex items-center shrink-0">
            <SortSelect
              ariaLabel="搭配排序"
              value={sort}
              onChange={(val) => patchParams({ sort: val === '-created_at' ? null : val })}
              options={OUTFIT_SORTS}
              align="right"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar md:flex-wrap py-1 pb-1.5">
          <button
            type="button"
            className={`chip shrink-0 ${!occasion ? 'chip-on' : ''}`}
            onClick={() => patchParams({ occasion: null })}
          >
            全部
          </button>
          {((dicts.data?.occasions || []) as { key: string; name_zh: string }[]).map((o) => (
            <button
              key={o.key}
              type="button"
              className={`chip shrink-0 ${occasion === o.key ? 'chip-on' : ''}`}
              onClick={() => patchParams({ occasion: occasion === o.key ? null : o.key })}
            >
              {o.name_zh}
            </button>
          ))}
        </div>

        <div className="flex md:hidden items-center justify-end gap-2">
          <SortSelect
            ariaLabel="搭配排序"
            value={sort}
            onChange={(val) => patchParams({ sort: val === '-created_at' ? null : val })}
            options={OUTFIT_SORTS}
            align="right"
          />
        </div>
      </div>

      {/* 2列 Lookbook 画册 */}
      {outfitsQuery.isError && !outfitsQuery.data ? (
        <LoadError label="搭配" retry={() => void outfitsQuery.refetch()} />
      ) : outfitsQuery.isLoading ? (
        <SkeletonGrid count={8} className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5 md:gap-4 lg:gap-5" />
      ) : !outfits.length ? (
        occasion || params.get('q') ? (
          <EmptyState
            quiet
            title="没有找到这套搭配"
            body="换个场合筛选，或者去拼一套新的"
            action="查看全部搭配"
            onAction={() => {
              setQ('')
              patchParams({ occasion: null, q: null })
            }}
          />
        ) : (
          <EmptyState
            quiet
            title="画册还是空的"
            body="先去轮盘随机洗一套，或者在画布里自由拼贴"
            action="打开灵感试搭 →"
            onAction={() => navigate('/styling')}
          />
        )
      ) : (
        <>
          <motion.div
            variants={STAGGER_CONTAINER}
            initial="hidden"
            animate="show"
            className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5 md:gap-4 lg:gap-5"
          >
            {outfits.map((o) => {
              const coverSrc = resolveThemedCoverUrl(o, effectiveTheme)
              const rendering = !coverSrc && (o.cover_status === 'pending' || o.cover_status === 'processing')
              const aiRendering = renderingOutfitIds.has(o.id)
              const isDone = wornDone === o.id
              return (
                <motion.article
                  key={o.id}
                  variants={STAGGER_ITEM}
                  onClick={() => navigate(`/canvas?outfit=${o.id}`)}
                  className="sticker-card overflow-hidden cursor-pointer pressable flex flex-col"
                >
                  <div className="relative p-2 pb-0">
                    <div className="relative rounded-sm overflow-hidden">
                      <ItemThumb src={coverSrc} alt={o.name} className="aspect-[3/4]" flat fit="cover" />
                      {rendering && <AiImageScanOverlay compact label="生成封面中" tone="acid" />}
                    </div>
                    {o.item_count != null && (
                      <span className="absolute top-3.5 left-3.5 z-20 px-2 py-0.5 rounded-md bg-[#0b0c0f]/85 text-[#f6f7f2] font-mono text-[10px] font-bold tabular">
                        {o.item_count} PCS
                      </span>
                    )}
                    {aiRendering ? (
                      <span className="absolute top-3.5 right-3.5 z-20 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-accent-violet text-accent-violet-ink font-mono text-[9px] font-bold border border-[#0b0c0f]">
                        <AiSpinner size={9} />
                        AI 渲染中
                      </span>
                    ) : o.cover_is_ai ? (
                      <span className="absolute top-3.5 right-3.5 z-20 px-1.5 py-0.5 rounded-md bg-accent-violet text-accent-violet-ink font-mono text-[9px] font-bold">
                        AI
                      </span>
                    ) : null}
                  </div>

                  <div className="p-2.5 flex items-center justify-between gap-2 mt-auto">
                    <div className="min-w-0">
                      <div className="text-body-sm font-bold truncate">{o.name}</div>
                      <div className="text-micro text-fg-tertiary tabular mt-0.5">
                        {o.wear_count ? `穿过 ${o.wear_count} 次` : '新搭配'}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={wornBusy === o.id}
                      onClick={(e) => void wearToday(e, o)}
                      className={`shrink-0 min-h-[30px] px-2.5 rounded-lg text-[11px] font-extrabold border-[1.5px] transition-colors ${
                        isDone
                          ? 'bg-accent text-[#0b0c0f] border-[#0b0c0f]'
                          : 'bg-sunken text-fg border-line-strong hover:border-accent-fg'
                      }`}
                    >
                      {isDone ? (
                        <span className="inline-flex items-center gap-0.5">
                          <Check size={12} strokeWidth={2.5} />
                          已穿
                        </span>
                      ) : (
                        '今天穿'
                      )}
                    </button>
                  </div>
                </motion.article>
              )
            })}
          </motion.div>

          <div ref={loadMoreRef} className="mt-6 flex justify-center">
            {outfitsQuery.hasNextPage && (
              <button
                type="button"
                className="btn-ghost"
                disabled={outfitsQuery.isFetchingNextPage}
                onClick={() => void outfitsQuery.fetchNextPage()}
              >
                {outfitsQuery.isFetchingNextPage ? '加载中' : '加载更多'}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}
