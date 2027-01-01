import { pollInterval } from '../../lib/jobPolling'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { extractApiError } from '../../lib/apiError'
import { LoadError } from '../../components/ui/LoadError'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { BarChart3, Check, Grid2x2, Grid3x3, Plus, Search, ShoppingBag, SlidersHorizontal, Trash2, X } from 'lucide-react'
import { motion } from 'framer-motion'
import { useMe } from '../../hooks/useMe'
import { dictApi, itemsApi, statsApi } from '../../api'
import { isJobActive, useAiJobStore, type JobRecord } from '../../stores/aiJobStore'
import { useUploadStore } from '../../stores/uploadStore'
import { AiImageScanOverlay, AiSpinner, AiStageBanner, useElapsedSeconds } from '../../components/ui/AiLoading'
import { EmptyState, ItemThumb, SectionHead, SkeletonGrid, SortSelect } from '../../components/ui/primitives'
import { StarterGuide } from '../../components/wardrobe/StarterGuide'
import { TidyStrip } from '../../components/wardrobe/TidyStrip'
import { UploadCloudDialog, useWardrobeUpload } from '../../components/wardrobe/UploadCloudDialog'
import { SLOT_LIST, THICKNESS_OPTIONS, isUncategorized, thicknessLevels } from '../../lib/slots'
import { starterProgress } from '../../lib/starterKit'
import { formatWardrobeUtilizationBadge, shouldShowWardrobeStatsEntry } from '../../lib/statsView'
import { uploadToWardrobe } from '../../lib/wardrobeUpload'
import { STAGGER_CONTAINER, STAGGER_ITEM } from '../../lib/motion'

interface ItemCard {
  id: string
  name: string
  status: string
  wear_count: number
  category?: { id: number; name_zh: string; slot: string }
  image_urls?: { thumb?: string }
}

const ITEM_SORTS = [
  { key: '-created_at', label: '最新上传' },
  { key: '-wear_count', label: '最常穿' },
  { key: 'wear_count', label: '最少穿' },
]

const STATUS_OPTIONS = [
  { key: '', label: '在柜可用' },
  { key: 'stored', label: '已收纳' },
]

export default function WardrobePage() {
  const [params] = useSearchParams()
  return params.get('tab') === 'outfits' ? <Navigate to="/outfits" replace /> : <WardrobeContent />
}

function WardrobeContent() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const loadMoreRef = useRef<HTMLDivElement>(null)
  const qc = useQueryClient()

  const compact = params.get('density') === 'compact'
  const { data: me } = useMe()
  const [uploadNote, setUploadNote] = useState('')
  const uploadPicker = useWardrobeUpload({ onNote: setUploadNote })
  const upload = useUploadStore()
  const uploading = upload.active
  const [q, setQ] = useState(params.get('q') || '')
  const [filterOpen, setFilterOpen] = useState(false)
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [batchBusy, setBatchBusy] = useState(false)
  const [batchDeleteConfirm, setBatchDeleteConfirm] = useState(false)
  const [batchDeleteError, setBatchDeleteError] = useState('')
  const [taggingId, setTaggingId] = useState<string | null>(null)

  const undoId = params.get('undo')
  const undoToken = params.get('token')
  const [undoLeft, setUndoLeft] = useState(10)

  const slotFilter = params.get('slot') || ''
  const color = params.get('color') || ''
  const warmth = params.get('warmth_level') || ''
  const statusFilter = params.get('status') || ''
  const sort = params.get('sort') || '-created_at'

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
    if (params.get('upload') === '1') {
      uploadPicker.openPicker()
      patchParams({ upload: null })
    }
  }, [params, patchParams, uploadPicker.openPicker])

  useEffect(() => {
    const current = params.get('q') || ''
    if (q === current) return
    const timer = window.setTimeout(() => patchParams({ q: q.trim() || null }), 280)
    return () => window.clearTimeout(timer)
  }, [q, params, patchParams])

  useEffect(() => {
    if (!undoId || !undoToken) return
    setUndoLeft(10)
    const tick = window.setInterval(() => setUndoLeft((s) => s - 1), 1000)
    const expire = window.setTimeout(() => patchParams({ undo: null, token: null }), 10000)
    return () => {
      window.clearInterval(tick)
      window.clearTimeout(expire)
    }
  }, [undoId, undoToken, patchParams])

  useEffect(() => {
    if (!filterOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFilterOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [filterOpen])

  const dicts = useQuery({ queryKey: ['dictionaries'], queryFn: dictApi.dictionaries })
  const facets = useQuery({ queryKey: ['item-facets'], queryFn: itemsApi.facets })
  const stats = useQuery({ queryKey: ['stats'], queryFn: statsApi.overview })

  const itemQueryParams = useMemo(
    () => ({
      q: params.get('q') || undefined,
      slot: slotFilter ? [slotFilter] : undefined,
      color: color ? [color] : undefined,
      warmth_level: thicknessLevels(warmth),
      status: statusFilter ? [statusFilter] : undefined,
      sort,
      limit: 30,
    }),
    [params, slotFilter, color, warmth, statusFilter, sort],
  )

  const itemsQuery = useInfiniteQuery({
    queryKey: ['items', itemQueryParams],
    queryFn: ({ pageParam }) => itemsApi.list({ ...itemQueryParams, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.has_more ? last.next_cursor : undefined),
    refetchInterval: (query) => {
      const list = (query.state.data?.pages.flatMap((p) => p.items || []) || []) as ItemCard[]
      const ids = list.filter((it) => it.status === 'processing').map((it) => it.id)
      return pollInterval(query, ids.join(','), 2500)
    },
  })

  useEffect(() => {
    const el = loadMoreRef.current
    if (!el || !itemsQuery.hasNextPage || itemsQuery.isFetchingNextPage) return
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && itemsQuery.hasNextPage && !itemsQuery.isFetchingNextPage) {
          void itemsQuery.fetchNextPage()
        }
      },
      { rootMargin: '200px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [itemsQuery.hasNextPage, itemsQuery.isFetchingNextPage])

  const jobsById = useAiJobStore((s) => s.jobsById)

  const activeItemJobs = useMemo(() => {
    return Object.values(jobsById).filter(
      (j) =>
        isJobActive(j.status) &&
        (j.job_type === 'segmentation' || j.job_type === 'attribute_recognition'),
    )
  }, [jobsById])

  const activeJobByItemId = useMemo(() => {
    const map: Record<string, JobRecord> = {}
    for (const j of activeItemJobs) {
      if (!j.target_id) continue
      // Prefer segmentation over attribute_recognition if both somehow appear
      if (!map[j.target_id] || j.job_type === 'segmentation') {
        map[j.target_id] = j
      }
    }
    return map
  }, [activeItemJobs])

  const segJobs = useMemo(
    () => activeItemJobs.filter((j) => j.job_type === 'segmentation'),
    [activeItemJobs],
  )
  const attrJobs = useMemo(
    () => activeItemJobs.filter((j) => j.job_type === 'attribute_recognition'),
    [activeItemJobs],
  )
  const earliestActiveJob = activeItemJobs[0]
  const jobElapsed = useElapsedSeconds(
    uploading || activeItemJobs.length > 0,
    earliestActiveJob?.started_at || earliestActiveJob?.created_at,
  )

  const items = (itemsQuery.data?.pages.flatMap((p) => p.items) || []) as ItemCard[]
  const uncategorized = useMemo(
    () => items.filter((it) => it.status !== 'processing' && !activeJobByItemId[it.id] && isUncategorized(it)),
    [items, activeJobByItemId],
  )

  const facetCountByCatId = useMemo(() => {
    const map: Record<number, number> = {}
    for (const c of (facets.data?.categories || []) as { id: number; count: number }[]) {
      map[c.id] = c.count
    }
    return map
  }, [facets.data])

  const starter = starterProgress(facets.data?.categories || [], Boolean(stats.data?.cost?.total_wears), facets.data?.recommendation_min)
  const guiding = Boolean(me && !me.profile.onboarding_completed)
  const storedCount = stats.data?.wardrobe.stored_items || 0

  const activeFilterCount = [color, warmth, statusFilter].filter(Boolean).length
  const hasAnyQuery = Boolean(params.get('q') || slotFilter || activeFilterCount > 0)
  const readyItemCount = items.filter((it) => it.status !== 'processing').length
  const showToolsBar = shouldShowWardrobeStatsEntry(stats.data, guiding, starter.ready, readyItemCount)
  const showStarterGuide =
    Boolean(facets.data && stats.data) &&
    guiding &&
    !uncategorized.length &&
    !items.some((it) => it.status === 'processing') &&
    !activeItemJobs.length &&
    !hasAnyQuery &&
    !selectMode &&
    !uploading

  function clearAllFilters() {
    setQ('')
    patchParams({ q: null, slot: null, color: null, warmth_level: null, status: null })
  }

  async function quickAssignSlot(itemId: string, categoryId: number) {
    setTaggingId(itemId)
    try {
      await itemsApi.patch(itemId, { category_id: categoryId })
      qc.invalidateQueries({ queryKey: ['items'] })
      qc.invalidateQueries({ queryKey: ['item-facets'] })
      qc.invalidateQueries({ queryKey: ['stats'] })
    } catch {
      setUploadNote('归类失败，请重新选择部位')
    } finally {
      setTaggingId(null)
    }
  }

  function toggleSelect(id: string) {
    setSelectedIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))
  }

  async function runBatch(action: string, payload: object = {}) {
    if (!selectedIds.length || batchBusy) return
    setBatchDeleteError('')
    setBatchBusy(true)
    try {
      await itemsApi.batch({ item_ids: selectedIds, action, payload })
      setSelectedIds([])
      setSelectMode(false)
      setBatchDeleteConfirm(false)
      qc.invalidateQueries({ queryKey: ['items'] })
      qc.invalidateQueries({ queryKey: ['item-facets'] })
      qc.invalidateQueries({ queryKey: ['stats'] })
      if (action === 'delete') qc.invalidateQueries({ queryKey: ['outfits'] })
    } catch (err) {
      if (action === 'delete') setBatchDeleteError(extractApiError(err, '批量删除失败，请重试'))
      else setUploadNote(extractApiError(err, '更新单品状态失败，请重试'))
    } finally {
      setBatchBusy(false)
    }
  }

  const gridClass = compact
    ? 'grid grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5 md:gap-3'
    : 'grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5 md:gap-4'
  const processingItemsCount = useMemo(
    () => items.filter((it) => it.status === 'processing').length,
    [items],
  )
  const showProcessingHint = uploading || activeItemJobs.length > 0 || processingItemsCount > 0
  const maxJobProgress = uploading
    ? Math.max(5, Math.round((upload.done / Math.max(1, upload.total)) * 100))
    : activeItemJobs.length
      ? Math.max(...activeItemJobs.map((j) => j.progress || 0), 12)
      : 30

  return (
    <div className="max-w-[var(--workspace-max-w)] mx-auto px-4 md:px-6 lg:px-8 pt-6 md:pt-7">
      <SectionHead
        zh="衣橱"
        extra={
          <button
            type="button"
            disabled={uploading || uploadPicker.checking}
            className={`${showStarterGuide ? 'btn-ghost' : 'btn-primary'} min-h-[38px] px-3.5 text-caption`}
            onClick={() => uploadPicker.openPicker()}
          >
            {uploading || uploadPicker.checking ? <AiSpinner size={14} /> : <Plus size={15} strokeWidth={2.5} />}
            {uploading ? '上传中...' : uploadPicker.checking ? '检查中...' : '添加单品'}
          </button>
        }
      />

      <input {...uploadPicker.inputProps} />

      {uploadNote && (
        <p role="status" className="mb-3 text-caption text-fg-secondary">
          {uploadNote}
        </p>
      )}
      {!uploading && upload.failed.length > 0 && (
        <div role="alert" className="mb-3 sticker-card border-danger p-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-body-sm font-bold">{upload.failed.length} 张没传上去</div>
            <p className="text-caption text-fg-secondary">
              {upload.message || '网络可能中断了，重试前先看看衣橱里有没有'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              className="btn-primary min-h-[36px] px-3 text-caption"
              onClick={() => {
                const retryCloud = Boolean(upload.cloud && me?.settings?.ai_enabled && me.settings.upload_cloud_mode !== 'never')
                if (!retryCloud && upload.failed.some((e) => typeof e.categoryId !== 'number')) {
                  uploadPicker.openCategoryPicker(
                    upload.failed.map((e) => e.file),
                    false,
                    {
                      initialCategories: upload.failed.map((e) => e.categoryId ?? null),
                      initialNames: upload.failed.map((e) => e.name ?? null),
                      initialAllowDuplicates: upload.failed.map((e) => Boolean(e.allowDuplicate)),
                      clearStoreKey: 'failed',
                    },
                  )
                  return
                }
                void uploadToWardrobe(upload.failed, retryCloud)
              }}
            >
              重试
            </button>
            <button type="button" className="btn-text text-caption" onClick={() => upload.patch({ failed: [] })}>
              不传了
            </button>
          </div>
        </div>
      )}
      {!uploading && upload.quotaBlocked.length > 0 && (
        <div role="alert" className="mb-3 sticker-card border-accent-violet p-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-body-sm font-bold">今天的云端额度用完了，还剩 {upload.quotaBlocked.length} 张</div>
            <p className="text-caption text-fg-secondary">可改用本地抠图，不消耗云端额度</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              className="btn-primary min-h-[36px] px-3 text-caption"
              onClick={() => {
                if (upload.quotaBlocked.every((e) => typeof e.categoryId === 'number')) {
                  void uploadToWardrobe(upload.quotaBlocked, false)
                  return
                }
                uploadPicker.openCategoryPicker(
                  upload.quotaBlocked.map((e) => e.file),
                  false,
                  {
                    initialCategories: upload.quotaBlocked.map((e) => e.categoryId ?? null),
                    initialNames: upload.quotaBlocked.map((e) => e.name ?? null),
                    initialAllowDuplicates: upload.quotaBlocked.map((e) => Boolean(e.allowDuplicate)),
                    clearStoreKey: 'quotaBlocked',
                  },
                )
              }}
            >
              本地抠图
            </button>
            <button type="button" className="btn-text text-caption" onClick={() => upload.patch({ quotaBlocked: [] })}>
              不传了
            </button>
          </div>
        </div>
      )}
      {!uploading && upload.duplicates.length > 0 && (
        <div role="status" className="mb-3 sticker-card border-warning p-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-body-sm font-bold">
              已跳过 {upload.duplicates.length} 张衣橱中已存在的重复图片
            </div>
            <p className="text-caption text-fg-secondary">如需重复录入，可点击右侧按钮继续上传</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              className="btn-ghost min-h-[36px] px-3 text-caption"
              onClick={() => {
                const retryCloud = Boolean(upload.cloud && me?.settings?.ai_enabled && me.settings.upload_cloud_mode !== 'never')
                const forcedEntries = upload.duplicates.map((e) => ({ ...e, allowDuplicate: true }))
                if (!retryCloud && forcedEntries.some((e) => typeof e.categoryId !== 'number')) {
                  uploadPicker.openCategoryPicker(
                    forcedEntries.map((e) => e.file),
                    false,
                    {
                      initialCategories: forcedEntries.map((e) => e.categoryId ?? null),
                      initialNames: forcedEntries.map((e) => e.name ?? null),
                      initialAllowDuplicates: forcedEntries.map(() => true),
                      clearStoreKey: 'duplicates',
                    },
                  )
                  return
                }
                void uploadToWardrobe(forcedEntries, retryCloud)
              }}
            >
              仍然上传
            </button>
            <button type="button" className="btn-text text-caption" onClick={() => upload.patch({ duplicates: [] })}>
              知道了
            </button>
          </div>
        </div>
      )}
      <UploadCloudDialog controller={uploadPicker} />

      {undoId && undoToken && undoLeft > 0 && (
        <div className="flex items-center justify-between gap-3 mb-4 px-3.5 py-2.5 rounded-xl bg-accent text-[#0b0c0f] border-2 border-[#0b0c0f] shadow-hard-sm">
          <span className="text-body-sm font-bold">
            已删除 · <span className="tabular">{undoLeft}</span>s 内可撤销
          </span>
          <button
            type="button"
            className="text-caption font-extrabold underline shrink-0"
            onClick={async () => {
              await itemsApi.restore(undoId, undoToken)
              qc.invalidateQueries({ queryKey: ['items'] })
              qc.invalidateQueries({ queryKey: ['item-facets'] })
              qc.invalidateQueries({ queryKey: ['outfits'] })
              qc.invalidateQueries({ queryKey: ['stats'] })
              patchParams({ undo: null, token: null })
            }}
          >
            撤销
          </button>
        </div>
      )}

      {!hasAnyQuery && !selectMode && (
        <div className="space-y-2.5 mb-3">
          {showStarterGuide && (
            <StarterGuide
              progress={starter}
              onUpload={uploadPicker.openPicker}
            />
          )}
          {showToolsBar && <div className="sticker-card flex divide-x divide-line">
            <button
              type="button"
              className="grow shrink-0 min-h-[44px] px-3 flex items-center gap-2 text-left rounded-l-[inherit]"
              onClick={() => navigate('/buy-check')}
            >
              <ShoppingBag size={15} strokeWidth={2.3} className="wardrobe-tool-icon" aria-hidden />
              <span className="text-body-sm font-bold shrink-0">想买这件？</span>
              <span className="hidden min-[420px]:inline text-caption text-fg-tertiary">先查撞款</span>
            </button>
            <button
              type="button"
              className="shrink-0 min-h-[44px] px-3 flex items-center gap-2 text-left rounded-r-[inherit]"
              onClick={() => navigate('/stats')}
            >
              <BarChart3 size={15} strokeWidth={2.3} className="wardrobe-tool-icon" aria-hidden />
              <span className="text-body-sm font-bold tabular shrink-0">
                利用率 {formatWardrobeUtilizationBadge(stats.data)}
              </span>
            </button>
          </div>}

          <TidyStrip
            expanded={guiding}
            pending={uncategorized}
            busyId={taggingId}
            onAssign={(itemId, categoryId) => void quickAssignSlot(itemId, categoryId)}
          />
        </div>
      )}

      {/* 搜索 / 部位条 / 工具栏：手机三行清爽分离，宽屏整合搜索与工具栏 */}
      <div className="space-y-3 mb-4">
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
              placeholder="搜索单品名称或品牌"
              aria-label="搜索衣橱"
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

          <div className="hidden md:flex items-center gap-2 shrink-0">
            <button
              type="button"
              className={`chip min-h-[36px] px-3 text-caption ${activeFilterCount > 0 ? 'chip-on' : ''}`}
              onClick={() => setFilterOpen(true)}
            >
              <SlidersHorizontal size={13} strokeWidth={2} />
              筛选{activeFilterCount > 0 ? ` · ${activeFilterCount}` : ''}
            </button>

            <SortSelect
              ariaLabel="排序方式"
              value={sort}
              onChange={(val) => patchParams({ sort: val === '-created_at' ? null : val })}
              options={ITEM_SORTS}
              align="right"
            />

            <button
              type="button"
              className={`h-[36px] px-3 rounded-md text-caption font-bold border-[1.5px] transition-colors ${
                selectMode
                  ? 'bg-accent text-[#0b0c0f] border-[#0b0c0f] shadow-[2px_2px_0_#000]'
                  : 'bg-elevated text-fg-secondary border-line-strong hover:text-fg'
              }`}
              onClick={() => {
                setSelectMode((v) => !v)
                setSelectedIds([])
                setBatchDeleteConfirm(false)
              }}
            >
              {selectMode ? '完成' : '多选'}
            </button>
            <button
              type="button"
              className="btn-icon w-[36px] h-[36px] min-w-[36px] min-h-[36px]"
              aria-label={compact ? '切换大图视图' : '切换紧凑视图'}
              aria-pressed={compact}
              onClick={() => patchParams({ density: compact ? 'comfy' : 'compact' })}
            >
              {compact ? <Grid2x2 size={16} strokeWidth={2} /> : <Grid3x3 size={16} strokeWidth={2} />}
            </button>
          </div>
        </div>

        {/* 独立满宽部位横滑条（宽屏自动换行） */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 md:mx-0 md:px-0 md:flex-wrap py-1 pb-1.5">
          <button
            type="button"
            className={`chip shrink-0 ${!slotFilter ? 'chip-on' : ''}`}
            onClick={() => patchParams({ slot: null })}
          >
            全部
          </button>
          {SLOT_LIST.map((s) => {
            const count = facetCountByCatId[s.categoryId]
            return (
              <button
                key={s.key}
                type="button"
                className={`chip shrink-0 ${slotFilter === s.key ? 'chip-on' : ''}`}
                onClick={() => patchParams({ slot: slotFilter === s.key ? null : s.key })}
              >
                {s.short}
                {count ? <span className="ml-1 opacity-65 tabular">{count}</span> : null}
              </button>
            )
          })}
        </div>

        {/* 移动端独立轻量工具栏 */}
        <div className="flex md:hidden items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              className={`chip min-h-[34px] px-3 text-caption ${activeFilterCount > 0 ? 'chip-on' : ''}`}
              onClick={() => setFilterOpen(true)}
            >
              <SlidersHorizontal size={13} strokeWidth={2} />
              筛选{activeFilterCount > 0 ? ` · ${activeFilterCount}` : ''}
            </button>

            <SortSelect
              ariaLabel="排序方式"
              value={sort}
              onChange={(val) => patchParams({ sort: val === '-created_at' ? null : val })}
              options={ITEM_SORTS}
              align="left"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className={`h-[34px] px-2.5 rounded-md text-caption font-bold border-[1.5px] transition-colors ${
                selectMode
                  ? 'bg-accent text-[#0b0c0f] border-[#0b0c0f] shadow-[2px_2px_0_#000]'
                  : 'bg-elevated text-fg-secondary border-line-strong hover:text-fg'
              }`}
              onClick={() => {
                setSelectMode((v) => !v)
                setSelectedIds([])
                setBatchDeleteConfirm(false)
              }}
            >
              {selectMode ? '完成' : '多选'}
            </button>
            <button
              type="button"
              className="btn-icon w-[34px] h-[34px] min-w-[34px] min-h-[34px]"
              aria-label={compact ? '切换 2 列大图' : '切换 3 列紧凑'}
              aria-pressed={compact}
              onClick={() => patchParams({ density: compact ? 'comfy' : 'compact' })}
            >
              {compact ? <Grid2x2 size={16} strokeWidth={2} /> : <Grid3x3 size={16} strokeWidth={2} />}
            </button>
          </div>
        </div>
      </div>

      {showProcessingHint && (
        <div className="mb-4">
          <AiStageBanner
            tone={!uploading && segJobs.length === 0 && processingItemsCount === 0 && attrJobs.length > 0 ? 'violet' : 'acid'}
            title={
              uploading
                ? `正在上传 ${upload.done} / ${upload.total} 张`
                : segJobs.length > 0 || processingItemsCount > 0
                  ? `正在处理 ${Math.max(segJobs.length, processingItemsCount)} 件单品`
                  : `AI 正在识别 ${attrJobs.length} 件单品的品类与属性`
            }
            subtitle={
              uploading
                ? upload.cloud
                  ? '传完的会用云端 AI 处理，可在「我的」里更改'
                  : '上传后由衣橱服务器自动抠图，可以离开这一页'
                : segJobs.length > 0 || processingItemsCount > 0
                  ? '正在准备单品图片，切页不会中断'
                  : '单品已可搭配，后台正补充品类、厚薄与季节'
            }
            badge={
              uploading
                ? 'UPLOAD'
                : segJobs.length > 0 || processingItemsCount > 0
                  ? '图片处理'
                  : 'AI 识别'
            }
            progress={maxJobProgress}
            elapsedSec={jobElapsed}
          />
        </div>
      )}

      {statusFilter === 'stored' && (
        <div className="mb-3 px-3 py-2 rounded-xl bg-sunken border border-line flex items-center justify-between gap-2 text-caption">
          <span className="text-fg-secondary">
            正在查看<strong className="text-fg mx-1">已换季收纳</strong>的单品（不参与今日推荐与试搭）
          </span>
          <button
            type="button"
            className="btn-text text-caption shrink-0"
            onClick={() => patchParams({ status: null })}
          >
            返回在柜
          </button>
        </div>
      )}

      {/* 单品贴纸网格 */}
      {itemsQuery.isError && !itemsQuery.data ? (
        <LoadError label="衣橱" retry={() => void itemsQuery.refetch()} />
      ) : itemsQuery.isLoading ? (
        <SkeletonGrid count={compact ? 9 : 6} className={gridClass} />
      ) : !items.length ? (
        hasAnyQuery ? (
          <EmptyState
            quiet
            title="没有符合条件的单品"
            body="换个部位或筛选条件试试"
            action="清除筛选"
            onAction={clearAllFilters}
          />
        ) : showStarterGuide ? null : (
          // The starter guide above already invites the first upload when it is showing.
          <EmptyState
            quiet
            title="衣橱里没有在用的衣服"
            body="纯色背景平铺、光线均匀拍一张，几秒就能录好"
            action="+ 添加单品"
            onAction={uploadPicker.openPicker}
          />
        )
      ) : (
        <>
          <motion.div
            variants={STAGGER_CONTAINER}
            initial="hidden"
            animate="show"
            className={gridClass}
          >
            {items.map((item) => {
              const picked = selectedIds.includes(item.id)
              return (
                <motion.button
                  key={item.id}
                  type="button"
                  variants={STAGGER_ITEM}
                  className="text-left min-w-0 pressable"
                  onClick={() => {
                    if (selectMode) toggleSelect(item.id)
                    else navigate(`/items/${item.id}`)
                  }}
                >
                  <div
                    className={`relative rounded-lg overflow-hidden border-2 bg-image ${
                      picked
                        ? 'border-accent shadow-[2px_2px_0_var(--accent)]'
                        : 'border-line-hard shadow-hard-sm'
                    }`}
                  >
                    <ItemThumb
                      src={item.image_urls?.thumb}
                      alt={item.name}
                      className="aspect-[3/4]"
                      borderless
                      graffitiSeed={item.id}
                      graffitiDensity={compact ? 'compact' : 'card'}
                    />

                    {(() => {
                      const activeJob = activeJobByItemId[item.id]
                      if (item.status === 'processing' || activeJob?.job_type === 'segmentation') {
                        const queuedPos =
                          activeJob?.status === 'queued' && (activeJob.queue_position || 0) > 0
                            ? `排队 #${activeJob.queue_position}`
                            : '图片处理中'
                        return (
                          <AiImageScanOverlay
                            compact
                            label={queuedPos}
                            progress={activeJob?.progress}
                            tone="acid"
                          />
                        )
                      }
                      if (activeJob?.job_type === 'attribute_recognition') {
                        return (
                          <AiImageScanOverlay
                            compact
                            label="AI 识别中"
                            progress={activeJob.progress}
                            tone="violet"
                          />
                        )
                      }
                      return null
                    })()}
                    {item.status === 'review_failed' && (
                      <div className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-danger text-white text-[10px] font-bold">
                        抠图失败
                      </div>
                    )}
                    {item.status === 'stored' && (
                      <div className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-[#0b0c0f]/80 text-[#f6f7f2] text-[10px] font-bold">
                        已收纳
                      </div>
                    )}
                    {selectMode && (
                      <span
                        className={`absolute top-2 right-2 w-6 h-6 rounded-md border-2 flex items-center justify-center ${
                          picked
                            ? 'bg-accent border-[#0b0c0f] text-[#0b0c0f]'
                            : 'bg-[#0b0c0f]/60 border-white/70 text-transparent'
                        }`}
                        aria-hidden
                      >
                        <Check size={13} strokeWidth={3} />
                      </span>
                    )}
                  </div>
                  {!compact && (
                    <div className="mt-1.5 px-0.5 flex items-center justify-between gap-1.5">
                      <span className="text-body-sm font-bold truncate">{item.name}</span>
                      {item.category?.id && item.category.id < 900 && (
                        <span className="text-[10px] font-mono text-fg-tertiary shrink-0">
                          {item.category.name_zh}
                        </span>
                      )}
                    </div>
                  )}
                </motion.button>
              )
            })}
          </motion.div>

          <div ref={loadMoreRef} className="mt-6 flex justify-center">
            {itemsQuery.hasNextPage && (
              <button
                type="button"
                className="btn-ghost"
                disabled={itemsQuery.isFetchingNextPage}
                onClick={() => void itemsQuery.fetchNextPage()}
              >
                {itemsQuery.isFetchingNextPage ? '加载中' : '加载更多'}
              </button>
            )}
          </div>
        </>
      )}

      {/* 批量操作浮栏（浮在胶囊底栏上方） */}
      {selectMode && (
        <div className="fixed bottom-[calc(74px+max(14px,env(safe-area-inset-bottom)))] md:bottom-6 left-1/2 md:left-[calc(50%+38px)] lg:left-[calc(50%+118px)] -translate-x-1/2 w-[calc(100%-24px)] max-w-[406px] md:max-w-[520px] z-30">
          <div className="overlay-surface rounded-2xl p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-body-sm font-bold tabular">已选 {selectedIds.length} 件</span>
              <button
                type="button"
                className="btn-text text-caption"
                onClick={() => setSelectedIds(selectedIds.length === items.length ? [] : items.map((i) => i.id))}
              >
                {selectedIds.length === items.length ? '取消全选' : '全选当前'}
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                className="chip min-h-[36px] text-caption"
                disabled={!selectedIds.length || batchBusy}
                onClick={() => void runBatch('update_status', { status: 'stored' })}
              >
                换季收纳
              </button>
              <button
                type="button"
                className="chip min-h-[36px] text-caption"
                disabled={!selectedIds.length || batchBusy}
                onClick={() => void runBatch('update_status', { status: 'active' })}
              >
                恢复在柜
              </button>
              <button
                type="button"
                className="chip min-h-[36px] text-caption border-current text-danger-muted enabled:hover:border-current enabled:hover:text-danger-muted enabled:hover:bg-sunken"
                disabled={!selectedIds.length || batchBusy}
                onClick={() => {
                  setBatchDeleteError('')
                  setBatchDeleteConfirm(true)
                }}
              >
                删除
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={batchDeleteConfirm}
        onOpenChange={setBatchDeleteConfirm}
        tone="danger"
        icon={<Trash2 size={20} strokeWidth={2.3} />}
        title={`删除这 ${selectedIds.length} 件单品？`}
        description={`确认后，所选的 ${selectedIds.length} 件单品将从衣橱中移除。`}
        confirmLabel="确认删除"
        busyLabel="删除中…"
        busy={batchBusy}
        confirmDisabled={!selectedIds.length}
        error={batchDeleteError}
        onConfirm={() => runBatch('delete')}
      />

      {/* 精简筛选底部抽屉（宽屏居中模态框） */}
      {filterOpen && createPortal(
        <div
          className="fixed inset-0 z-50 bg-black/60 flex justify-center items-end md:items-center pt-[max(12px,env(safe-area-inset-top))] md:p-6"
          onClick={() => setFilterOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="筛选单品"
            className="w-full max-w-[430px] md:max-w-[540px] overlay-surface rounded-t-2xl md:rounded-2xl max-h-[min(78dvh,100%)] flex flex-col p-5 pb-[max(20px,env(safe-area-inset-bottom))]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 hairline shrink-0">
              <h2 className="display-title text-h2">筛选衣橱</h2>
              <button
                type="button"
                className="btn-icon min-w-[36px] min-h-[36px]"
                aria-label="关闭筛选"
                onClick={() => setFilterOpen(false)}
              >
                <X size={18} strokeWidth={2} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto py-4 space-y-5">
              <div>
                <div className="label mb-2.5">厚薄</div>
                <div className="grid grid-cols-3 gap-2">
                  {THICKNESS_OPTIONS.map((t) => (
                    <button
                      key={t.key}
                      type="button"
                      className={`chip ${warmth === t.key ? 'chip-on' : ''}`}
                      onClick={() => patchParams({ warmth_level: warmth === t.key ? null : t.key })}
                    >
                      {t.label} · {t.hint}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="label mb-2.5">状态</div>
                <div className="flex flex-wrap gap-2">
                  {STATUS_OPTIONS.map((s) => (
                    <button
                      key={s.key || 'active'}
                      type="button"
                      className={`chip ${statusFilter === s.key ? 'chip-on' : ''}`}
                      onClick={() => patchParams({ status: s.key || null })}
                    >
                      {s.label}
                      {s.key === 'stored' && storedCount > 0 && (
                        <span className="ml-1 opacity-65 tabular">{storedCount}</span>
                      )}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="label mb-2.5">颜色</div>
                <div className="flex flex-wrap gap-2">
                  {((dicts.data?.colors || []) as { key: string; name_zh: string; hex: string }[]).map((c) => (
                    <button
                      key={c.key}
                      type="button"
                      className={`chip ${color === c.key ? 'chip-on' : ''}`}
                      onClick={() => patchParams({ color: color === c.key ? null : c.key })}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full border border-line-strong shrink-0"
                        style={{ background: c.hex }}
                        aria-hidden
                      />
                      {c.name_zh}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-line grid grid-cols-2 gap-2.5 shrink-0">
              <button type="button" className="btn-ghost" onClick={clearAllFilters}>
                重置
              </button>
              <button type="button" className="btn-primary" onClick={() => setFilterOpen(false)}>
                查看结果
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
