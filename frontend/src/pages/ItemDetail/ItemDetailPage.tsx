import { pollInterval } from '../../lib/jobPolling'
import { LoadError } from '../../components/ui/LoadError'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Palette,
  Pencil,
  Scissors,
  Shuffle,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { format, isValid, parseISO } from 'date-fns'
import { dictApi, itemsApi } from '../../api'
import { useAdvisorSheet } from '../../hooks/useAdvisorSheet'
import { useMe } from '../../hooks/useMe'
import { isJobActive, useAiJobStore, type JobRecord } from '../../stores/aiJobStore'
import { useThemeStore } from '../../stores/themeStore'
import { AiImageScanOverlay, AiSpinner, AiStageBanner, useElapsedSeconds } from '../../components/ui/AiLoading'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { ItemThumb, Skeleton } from '../../components/ui/primitives'
import { DatePicker } from '../../components/ui/DatePicker'
import { extractApiError } from '../../lib/apiError'
import { resolveThemedCoverUrl, type ThemedCoverUrls } from '../../lib/outfitLayout'
import { SLOT_LIST, THICKNESS_OPTIONS, warmthForThickness, warmthToThickness, type ThicknessKey } from '../../lib/slots'
import { formatTempRange } from '../../lib/temperature'
import { describeItemAiConfirm, hasCloudCutout, type ItemAiConfirmAction } from '../../lib/uploadConsent'

interface CategoryNode {
  id: number
  name_zh: string
  level: number
  children?: CategoryNode[]
}

interface DictColor {
  key: string
  name_zh: string
  hex: string
  group: string
}

interface DictEntry {
  key: string
  name_zh: string
}

const STATUS_LABEL: Record<string, string> = {
  processing: '处理中',
  pending_review: '待确认',
  review_failed: '抠图失败',
  active: '在柜',
  stored: '收纳',
  pending_disposal: '待处理',
  disposed: '已出清',
}

// Has no slot chip of its own, so the fine category picker offers it separately.
const INTIMATE_CATEGORY_ID = 800

function FieldLabel({ action, children }: { action?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 mb-2">
      <span className="label">{children}</span>
      {action}
    </div>
  )
}

export default function ItemDetailPage() {
  const { id } = useParams()
  const { data: me } = useMe()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { openAdvisor } = useAdvisorSheet()
  const effectiveTheme = useThemeStore((s) => s.effectiveTheme)

  const q = useQuery({
    queryKey: ['item', id],
    queryFn: () => itemsApi.get(id!),
    enabled: Boolean(id),
    refetchInterval: (query) => pollInterval(query, query.state.data?.status === 'processing' ? id! : '', 2500),
  })
  const capabilities = useQuery({ queryKey: ['ai-capabilities'], queryFn: dictApi.aiCapabilities })
  const cats = useQuery({ queryKey: ['categories'], queryFn: dictApi.categories })
  const dicts = useQuery({ queryKey: ['dictionaries'], queryFn: dictApi.dictionaries })
  const item = q.data

  const [viewOriginal, setViewOriginal] = useState(false)
  const [editingName, setEditingName] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [colorOpen, setColorOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const deleteItem = useMutation({
    mutationFn: (itemId: string) => itemsApi.remove(itemId),
    onSuccess: (res, itemId) => {
      for (const key of ['items', 'item-facets', 'outfits', 'stats']) {
        void qc.invalidateQueries({ queryKey: [key] })
      }
      navigate(`/wardrobe?undo=${itemId}&token=${res.undo_token}`)
    },
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [submittingJob, setSubmittingJob] = useState<'segmentation' | 'attribute_recognition' | null>(null)
  const [preparingResegment, setPreparingResegment] = useState(false)
  const [aiConfirm, setAiConfirm] = useState<ItemAiConfirmAction | null>(null)
  const [aiConfirmBusy, setAiConfirmBusy] = useState(false)
  const [aiConfirmError, setAiConfirmError] = useState('')
  const lastAiConfirmRef = useRef<ItemAiConfirmAction | null>(null)
  if (aiConfirm) lastAiConfirmRef.current = aiConfirm
  const prevRunningRef = useRef<Record<string, JobRecord>>({})

  const [fineCatOpen, setFineCatOpen] = useState(false)
  const [browseIntimate, setBrowseIntimate] = useState(false)
  const [seasonOpen, setSeasonOpen] = useState(false)

  // 折叠区可选字段草稿
  const [brandDraft, setBrandDraft] = useState('')
  const [priceDraft, setPriceDraft] = useState('')
  const [dateDraft, setDateDraft] = useState('')
  const [noteDraft, setNoteDraft] = useState('')
  const skipNameBlur = useRef(false)
  const priceRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setConfirmDelete(false)
    setAiConfirm(null)
    setAiConfirmError('')
    lastAiConfirmRef.current = null
  }, [id])

  useEffect(() => {
    if (!item) return
    setNameDraft(item.name || '')
    setBrandDraft(item.brand || '')
    setPriceDraft(item.purchase_price || '')
    setDateDraft(item.purchase_date || '')
    setNoteDraft(item.note || '')
  }, [item])

  const tree = (cats.data || []) as CategoryNode[]
  const currentSlot = item?.category?.id === 997 ? '' : item?.category?.slot || ''
  const currentL1 =
    currentSlot === 'intimate' ? INTIMATE_CATEGORY_ID : SLOT_LIST.find((s) => s.key === currentSlot)?.categoryId ?? null
  const pickerL1 = browseIntimate ? INTIMATE_CATEGORY_ID : currentL1
  const l2Groups = useMemo(() => {
    const parent = tree.find((n) => n.id === pickerL1)
    if (!parent) return []
    return (parent.children || [])
      .map((l2) => ({
        id: l2.id,
        name: l2.name_zh,
        leaves: (l2.children || []).filter((leaf) => leaf.level === 3 && leaf.id !== 997),
      }))
      .filter((g) => g.leaves.length > 0)
  }, [pickerL1, tree])

  const colors = (dicts.data?.colors || []) as DictColor[]
  const materials = (dicts.data?.materials || []) as DictEntry[]
  const seasonsDict = (dicts.data?.seasons || []) as DictEntry[]
  const occasionsDict = (dicts.data?.occasions || []) as DictEntry[]

  const jobsById = useAiJobStore((s) => s.jobsById)
  const trackJob = useAiJobStore((s) => s.trackJob)

  const itemJobs = useMemo(() => {
    if (!id) return []
    return Object.values(jobsById).filter(
      (j) =>
        j.target_id === id &&
        (j.job_type === 'segmentation' || j.job_type === 'attribute_recognition'),
    )
  }, [jobsById, id])

  const activeItemJobs = useMemo(() => itemJobs.filter((j) => isJobActive(j.status)), [itemJobs])
  const activeSegJob = activeItemJobs.find((j) => j.job_type === 'segmentation')
  const activeAttrJob = activeItemJobs.find((j) => j.job_type === 'attribute_recognition')
  const primaryActiveJob = activeSegJob || activeAttrJob
  const isSegmenting =
    submittingJob === 'segmentation' || Boolean(activeSegJob) || item?.status === 'processing'
  const isRecognizing = submittingJob === 'attribute_recognition' || Boolean(activeAttrJob)
  const hasRunningJob = isSegmenting || isRecognizing
  const jobElapsed = useElapsedSeconds(
    hasRunningJob,
    primaryActiveJob?.started_at || primaryActiveJob?.created_at,
  )

  useEffect(() => {
    const prevMap = prevRunningRef.current
    for (const j of itemJobs) {
      if (prevMap[j.id] && !isJobActive(j.status)) {
        if (j.status === 'failed' || j.status === 'timeout') {
          setError(
            j.job_type === 'segmentation'
              ? '重新抠图失败，可改用原图或稍后重试'
              : 'AI 属性识别失败，请稍后重试',
          )
        } else if (j.status === 'succeeded' && j.result?.skipped) {
          setNotice('单品或处理设置已变化，已跳过本次任务')
        } else if (j.status === 'succeeded') {
          if (j.job_type === 'segmentation') setViewOriginal(false)
          setNotice(
            j.job_type === 'segmentation'
              ? (j.result?.attribute_job_id ? '图片已处理，正在自动补充属性' : '单品图片已处理')
              : 'AI 属性识别已完成，已刷新单品信息',
          )
        }
      }
    }
    const nextPrev: Record<string, JobRecord> = {}
    for (const j of activeItemJobs) nextPrev[j.id] = j
    prevRunningRef.current = nextPrev
  }, [itemJobs, activeItemJobs])

  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(''), 4000)
    return () => window.clearTimeout(t)
  }, [notice])

  if (!item && q.isError) {
    return (
      <div className="text-center pt-5">
        <LoadError label="单品" retry={() => void q.refetch()} />
        <button className="btn-ghost" onClick={() => navigate('/wardrobe')}>返回衣橱</button>
      </div>
    )
  }

  if (!item) {
    return (
      <div className="px-4 pt-5 space-y-4">
        <Skeleton className="h-9 w-36" />
        <Skeleton className="aspect-[3/4] max-h-[42dvh] w-full rounded-xl" />
        <Skeleton className="h-12 w-full rounded-xl" />
        <Skeleton className="h-32 w-full rounded-xl" />
      </div>
    )
  }

  function invalidateAll() {
    qc.invalidateQueries({ queryKey: ['item', id] })
    qc.invalidateQueries({ queryKey: ['items'] })
    qc.invalidateQueries({ queryKey: ['item-facets'] })
    qc.invalidateQueries({ queryKey: ['suitable'] })
    qc.invalidateQueries({ queryKey: ['stats'] })
  }

  async function saveField(patch: object) {
    setBusy(true)
    setError('')
    try {
      await itemsApi.patch(item.id, patch)
      invalidateAll()
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message
      setError(msg || '保存失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  async function changeStatus(nextStatus: string) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await itemsApi.status(item.id, nextStatus)
      invalidateAll()
      if (nextStatus === 'stored') {
        setNotice('已换季收纳，暂不参与推荐；可在衣橱「筛选 → 已收纳」找回')
      } else if (nextStatus === 'active') {
        setNotice('已恢复在柜，将重新参与今日推荐与试搭')
      }
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message
      setError(msg || '状态更新失败')
    } finally {
      setBusy(false)
    }
  }

  const cutoutSrc = item.image_urls?.large || item.image_urls?.medium
  const canToggleOriginal = Boolean(item.original_image_url && item.segmentation_status !== 'skipped')
  const canResegment =
    item.segmentation_status !== 'processing' && item.status !== 'processing' && item.status !== 'disposed'
  const displaySrc = viewOriginal && item.original_image_url ? item.original_image_url : cutoutSrc
  const currentThickness = warmthToThickness(item.warmth_level)
  const pathParts: string[] = currentSlot ? (item.category?.path || '').split(' / ') : []
  // The slot chip already names the top level, except for intimates, which have no chip.
  const fineCategory = (currentSlot === 'intimate' ? pathParts : pathParts.slice(1)).join(' / ')
  const itemSeasons = (item.seasons || []) as string[]
  const seasonNames = seasonsDict.filter((s) => itemSeasons.includes(s.key)).map((s) => s.name_zh)
  const seasonText =
    seasonNames.length === 0 ? '季节未设置' : seasonNames.length === 4 ? '适合 四季' : `适合 ${seasonNames.join(' · ')}`
  const materialName = materials.find((m) => m.key === item.material)?.name_zh
  const relatedOutfits = (item.related_outfits || []) as {
    id: string
    name: string
    cover_url?: string
    cover_urls?: ThemedCoverUrls | null
    wear_count: number
  }[]
  const todayStr = format(new Date(), 'yyyy-MM-dd')
  const parsedCreatedAt = item.created_at ? parseISO(item.created_at) : null
  const createdAtDate = parsedCreatedAt && isValid(parsedCreatedAt) ? parsedCreatedAt : null
  const insight = item.temperature_insight as {
    comfortable_range: { min: number; max: number }
    distribution: { band: string; band_text: string; count: number }[]
  } | null

  function openPriceField() {
    setMoreOpen(true)
    // The field only exists after the collapsed section has rendered.
    window.setTimeout(() => priceRef.current?.focus(), 50)
  }

  async function executeResegment(allowCloud: boolean) {
    setSubmittingJob('segmentation')
    try {
      const res = await itemsApi.resegment(item.id, allowCloud)
      if (res.job_id) {
        trackJob(res.job_id, {
          job_type: 'segmentation',
          status: 'queued',
          progress: 8,
          target_type: 'item',
          target_id: item.id,
        })
      }
      invalidateAll()
    } finally {
      setSubmittingJob(null)
    }
  }

  async function triggerResegment() {
    if (hasRunningJob || preparingResegment) return
    setError('')
    setNotice('')
    setAiConfirmError('')
    setPreparingResegment(true)
    try {
      if (me?.settings?.ai_enabled) {
        const caps = await qc.fetchQuery({ queryKey: ['ai-capabilities'], queryFn: dictApi.aiCapabilities })
        const cloudSeg = hasCloudCutout(caps)
        const cloudAttr = Boolean(caps.attribute_recognition_enabled)
        if (cloudSeg || cloudAttr) {
          setAiConfirm({ kind: 'resegment', cloudSeg, cloudAttr })
          return
        }
      }
      await executeResegment(false)
    } catch (e: unknown) {
      setError(extractApiError(e, '重新抠图触发失败'))
    } finally {
      setPreparingResegment(false)
    }
  }

  function triggerRecognize() {
    if (hasRunningJob || preparingResegment) return
    setError('')
    setNotice('')
    setAiConfirmError('')
    if (!me?.settings?.ai_enabled) {
      setError('云端 AI 已关闭，请在「我的」中开启。')
      return
    }
    setAiConfirm({ kind: 'recognize' })
  }

  async function handleConfirmAiAction() {
    if (!aiConfirm || aiConfirmBusy) return
    setAiConfirmBusy(true)
    setAiConfirmError('')
    try {
      if (aiConfirm.kind === 'resegment') {
        await executeResegment(true)
      } else {
        setSubmittingJob('attribute_recognition')
        try {
          const res = await itemsApi.recognizeAttributes(item.id)
          if (res.job_id) {
            trackJob(res.job_id, {
              job_type: 'attribute_recognition',
              status: 'queued',
              progress: 12,
              target_type: 'item',
              target_id: item.id,
            })
          }
        } finally {
          setSubmittingJob(null)
        }
      }
      setAiConfirm(null)
    } catch (e: unknown) {
      setAiConfirmError(
        extractApiError(
          e,
          aiConfirm.kind === 'resegment' ? '重新抠图触发失败' : 'AI 属性识别暂不可用',
        ),
      )
    } finally {
      setAiConfirmBusy(false)
    }
  }

  const displayAiConfirm = aiConfirm || lastAiConfirmRef.current
  const aiConfirmCopy = displayAiConfirm ? describeItemAiConfirm(displayAiConfirm) : null

  async function commitName() {
    const trimmed = nameDraft.trim()
    setEditingName(false)
    if (!trimmed || trimmed === item.name) {
      setNameDraft(item.name)
      return
    }
    await saveField({ name: trimmed })
  }

  function toggleFineCategory() {
    setBrowseIntimate(false)
    setFineCatOpen((v) => !v)
  }

  function pickSlot(slot: (typeof SLOT_LIST)[number]) {
    // Saving the top-level id again would erase the fine category.
    if (slot.key === currentSlot) {
      toggleFineCategory()
      return
    }
    setBrowseIntimate(false)
    setFineCatOpen(false)
    void saveField({ category_id: slot.categoryId })
  }

  function pickThickness(key: ThicknessKey) {
    const next = warmthForThickness(key, item.warmth_level)
    if (next !== item.warmth_level) void saveField({ warmth_level: next })
  }

  function toggleArrayField(field: 'seasons' | 'occasions', key: string) {
    const cur = (item[field] || []) as string[]
    const next = cur.includes(key) ? cur.filter((x) => x !== key) : [...cur, key]
    void saveField({ [field]: next })
  }

  return (
    <div className="max-w-[var(--workspace-max-w)] mx-auto px-4 md:px-6 lg:px-8 pt-5 md:pt-7 space-y-5">
      {/* 顶部返回 + 状态 */}
      <header className="flex items-center justify-between gap-2">
        <button
          type="button"
          className="btn-icon min-w-[38px] min-h-[38px]"
          aria-label="返回"
          onClick={() => navigate(-1)}
        >
          <ArrowLeft size={18} strokeWidth={2.2} />
        </button>

        <div className="flex items-center gap-2">
          {item.status === 'active' ? (
            <button
              type="button"
              disabled={busy}
              className="chip min-h-[38px] px-3 text-caption"
              onClick={() => void changeStatus('stored')}
            >
              <Archive size={14} strokeWidth={2.2} aria-hidden />
              换季收纳
            </button>
          ) : item.status === 'stored' || item.status === 'pending_disposal' ? (
            <>
              <span className="sticker-badge sticker-badge-dark">
                {item.status === 'stored' ? '已收纳' : STATUS_LABEL[item.status]}
              </span>
              <button
                type="button"
                disabled={busy}
                className="chip chip-on min-h-[38px] px-3 text-caption"
                onClick={() => void changeStatus('active')}
              >
                <ArchiveRestore size={14} strokeWidth={2.2} aria-hidden />
                恢复在柜
              </button>
            </>
          ) : (
            <span className="sticker-badge sticker-badge-dark">{STATUS_LABEL[item.status] || item.status}</span>
          )}
          <button
            type="button"
            className="btn-icon min-w-[38px] min-h-[38px]"
            aria-label="删除单品"
            disabled={busy || deleteItem.isPending}
            onClick={() => {
              deleteItem.reset()
              setConfirmDelete(true)
            }}
          >
            <Trash2 size={16} strokeWidth={2} className="text-danger-muted" aria-hidden />
          </button>
        </div>
      </header>

      {error && (
        <p role="alert" className="px-3.5 py-2.5 rounded-xl border border-danger text-danger text-caption font-bold">
          {error}
        </p>
      )}

      {hasRunningJob && (
        <AiStageBanner
          tone={isSegmenting ? 'acid' : 'violet'}
          title={
            isSegmenting
              ? primaryActiveJob?.status === 'queued' && (primaryActiveJob.queue_position || 0) > 0
                ? `抠图排队中（前方 ${primaryActiveJob.queue_position} 个任务）`
                : '正在抠图并优化边缘…'
              : 'AI 视觉模型正在识别品类、材质与厚薄...'
          }
          subtitle="后台异步处理中，离开页面也会自动完成并更新"
          badge={isSegmenting ? '抠图' : 'AI 识别'}
          progress={primaryActiveJob?.progress}
          elapsedSec={jobElapsed}
        />
      )}

      {notice && !hasRunningJob && (
        <div
          role="status"
          className="px-3.5 py-2.5 rounded-xl bg-accent text-[#0b0c0f] border-2 border-[#0b0c0f] shadow-hard-sm text-caption font-bold"
        >
          {notice}
        </div>
      )}

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        tone="danger"
        icon={<Trash2 size={20} strokeWidth={2.3} />}
        title="删除这件单品？"
        description={relatedOutfits.length
          ? `这件单品正被 ${relatedOutfits.length} 套搭配使用，确认将它从衣橱中移除吗？`
          : '确认后，这件单品将从衣橱中移除。'}
        confirmLabel="确认删除"
        busyLabel="删除中…"
        busy={deleteItem.isPending}
        error={deleteItem.isError ? extractApiError(deleteItem.error, '删除单品失败，请重试') : undefined}
        onConfirm={() => deleteItem.mutate(item.id)}
      >
        <div className="border-t border-line pt-3.5 flex items-center gap-3">
          <ItemThumb src={item.image_urls?.thumb || displaySrc} alt="" className="w-11 h-11 rounded-xl shrink-0" flat />
          <span className="text-body-sm font-bold break-all">{item.name}</span>
        </div>
      </ConfirmDialog>

      {/* 宽屏左图右表 12 栏详情布局 */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-5 md:gap-6 items-start">
        <div className="md:col-span-5 md:sticky md:top-6 space-y-4 min-w-0">
          {/* 大图贴纸卡 */}
          <div className="relative sticker-card card-hero overflow-hidden">
            <ItemThumb
              src={displaySrc}
              alt={item.name}
              className="aspect-[3/4] max-h-[44dvh] md:max-h-[64dvh] w-full"
              borderless
              graffitiSeed={viewOriginal ? undefined : item.id}
              graffitiDensity="hero"
            />
            {hasRunningJob && (
              <AiImageScanOverlay
                label={isSegmenting ? '抠图处理中' : 'AI 视觉识别中'}
                sublabel={jobElapsed > 0 ? `已耗时 ${jobElapsed}s` : '后台异步处理中'}
                progress={primaryActiveJob?.progress}
                tone={isSegmenting ? 'acid' : 'violet'}
              />
            )}
            {!hasRunningJob && (canResegment || canToggleOriginal || item.segmentation_status === 'failed') && (
              <div className="absolute inset-x-3 bottom-3 flex items-center justify-between gap-2 pointer-events-none">
                <div className="flex items-center gap-1.5 pointer-events-auto">
                  {canResegment && (
                    <button
                      type="button"
                      disabled={hasRunningJob || preparingResegment}
                      onClick={() => void triggerResegment()}
                      className={
                        item.segmentation_status === 'failed'
                          ? 'sticker-badge sticker-badge-acid min-h-[32px] px-2.5 text-[11px] font-bold cursor-pointer'
                          : 'inline-flex items-center gap-1.5 min-h-[32px] px-2.5 rounded-lg bg-[#0b0c0f]/85 border border-line-strong text-[#f6f7f2] hover:border-accent text-[11px] font-bold backdrop-blur-sm transition-colors disabled:opacity-55'
                      }
                    >
                      <Scissors
                        size={12}
                        strokeWidth={2.3}
                        className={item.segmentation_status === 'failed' ? 'text-[#0b0c0f]' : 'text-accent'}
                        aria-hidden
                      />
                      重新抠图
                    </button>
                  )}
                  {item.segmentation_status === 'failed' && (
                    <button
                      type="button"
                      className="inline-flex items-center min-h-[32px] px-2.5 rounded-lg bg-[#0b0c0f]/85 border border-line-strong text-[#f6f7f2] hover:border-accent text-[11px] font-bold backdrop-blur-sm transition-colors"
                      onClick={() => itemsApi.skipSeg(item.id).then(() => invalidateAll())}
                    >
                      改用原图
                    </button>
                  )}
                </div>

                {canToggleOriginal && (
                  <div className="flex gap-1 p-1 rounded-lg bg-[#0b0c0f]/85 border border-line-strong backdrop-blur-sm pointer-events-auto [&>button]:rounded-[calc(var(--radius-lg)-0.25rem-1px)]">
                    <button
                      type="button"
                      className={`px-2.5 py-1 text-[11px] font-bold ${
                        !viewOriginal ? 'bg-accent text-[#0b0c0f]' : 'text-[#f6f7f2]'
                      }`}
                      onClick={() => setViewOriginal(false)}
                    >
                      抠图
                    </button>
                    <button
                      type="button"
                      className={`px-2.5 py-1 text-[11px] font-bold ${
                        viewOriginal ? 'bg-accent text-[#0b0c0f]' : 'text-[#f6f7f2]'
                      }`}
                      onClick={() => setViewOriginal(true)}
                    >
                      原图
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 宽屏下左侧放置快捷搭配按钮；移动端在右侧标题下方 */}
          <div className="hidden md:block space-y-2.5">
            <div className="grid grid-cols-2 gap-2 xl:gap-3">
              <button
                type="button"
                className="btn-primary w-full min-h-[46px] px-1.5 text-body-sm xl:text-body"
                onClick={() => navigate(`/canvas?add=${item.id}`)}
              >
                <Palette size={17} strokeWidth={2.3} />
                用它自由搭配
              </button>
              <button
                type="button"
                className="btn-ghost w-full min-h-[46px] px-1.5 text-body-sm"
                onClick={() => navigate(`/styling?item=${item.id}`)}
              >
                <Shuffle size={17} strokeWidth={2.3} className="text-accent-violet" />
                用它灵感试搭
              </button>
            </div>
            {me?.settings?.ai_enabled && capabilities.data?.assistant_enabled && (
              <button
                type="button"
                data-tone="violet"
                className="btn-ghost w-full min-h-[42px] text-body-sm"
                onClick={() => openAdvisor({ item: item.id })}
              >
                <Sparkles size={15} strokeWidth={2.2} className="text-accent-violet" />
                <span>问 AI 顾问：这件怎么搭<span className="hidden xl:inline"> / 适合什么场合</span>？</span>
              </button>
            )}
          </div>
        </div>

        <div className="md:col-span-7 space-y-5 min-w-0">
          {/* 单品名称 + （移动端）主角搭配动作 */}
          <div className="space-y-3">
            <div>
              {editingName ? (
                <input
                  className="input py-1.5 text-body font-bold"
                  value={nameDraft}
                  maxLength={50}
                  autoFocus
                  aria-label="单品名称"
                  onChange={(e) => setNameDraft(e.target.value)}
                  onBlur={() => {
                    if (skipNameBlur.current) {
                      skipNameBlur.current = false
                      return
                    }
                    void commitName()
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      skipNameBlur.current = true
                      setNameDraft(item.name)
                      setEditingName(false)
                    }
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                  }}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingName(true)}
                  className="group flex items-center gap-2 max-w-full text-left"
                >
                  <h1 className="display-title text-h1 md:text-display truncate">{item.name}</h1>
                  <Pencil size={15} strokeWidth={2} className="text-fg-tertiary group-hover:text-accent-fg shrink-0" />
                </button>
              )}
            </div>

            <div className="md:hidden space-y-2.5">
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  className="btn-primary w-full min-h-[48px]"
                  onClick={() => navigate(`/canvas?add=${item.id}`)}
                >
                  <Palette size={17} strokeWidth={2.3} />
                  用它自由搭配
                </button>
                <button
                  type="button"
                  className="btn-ghost w-full min-h-[48px] text-body"
                  onClick={() => navigate(`/styling?item=${item.id}`)}
                >
                  <Shuffle size={17} strokeWidth={2.3} className="text-accent-violet" />
                  用它灵感试搭
                </button>
              </div>
              {me?.settings?.ai_enabled && capabilities.data?.assistant_enabled && (
                <button
                  type="button"
                  data-tone="violet"
                  className="btn-ghost w-full min-h-[42px] text-body-sm"
                  onClick={() => openAdvisor({ item: item.id })}
                >
                  <Sparkles size={15} strokeWidth={2.2} className="text-accent-violet" />
                  问 AI 顾问：这件怎么搭 / 适合什么场合？
                </button>
              )}
            </div>
          </div>

      {/* 核心卡：影响搭配推荐的属性（主色 / 部位 / 厚薄与季节 / 场合） */}
      <section className={`sticker-card p-4 space-y-4 transition-all ${isRecognizing ? 'ai-field-scanning ai-shimmer' : ''}`}>
        <div className="flex items-center justify-between gap-2 pb-3 hairline">
          <button
            type="button"
            aria-expanded={colorOpen}
            onClick={() => setColorOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 rounded-lg bg-sunken border border-line-strong text-caption font-bold shrink-0"
          >
            <span
              className="w-3 h-3 rounded-full border border-white/40 shrink-0"
              style={{ background: item.primary_color?.hex || '#888' }}
              aria-hidden
            />
            {item.primary_color?.name_zh || '主色'}
            {colorOpen ? <ChevronUp size={13} strokeWidth={2} /> : <ChevronDown size={13} strokeWidth={2} />}
          </button>
          <button
            type="button"
            disabled={hasRunningJob || preparingResegment}
            onClick={triggerRecognize}
            className="inline-flex items-center gap-1 min-h-[32px] text-caption font-bold text-accent-fg disabled:opacity-55"
          >
            {isRecognizing ? <AiSpinner size={12} /> : <Sparkles size={13} strokeWidth={2.2} />}
            {isRecognizing ? '识别中...' : 'AI 识别'}
          </button>
        </div>

        {/* 主色点选色卡 */}
        {colorOpen && (
          <div className="pb-3 hairline">
            <div className="flex items-center justify-between mb-2">
              <span className="label">选择主色</span>
              <button type="button" className="text-caption text-fg-tertiary" onClick={() => setColorOpen(false)}>
                收起
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {colors.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  disabled={busy}
                  className={`chip min-h-[30px] px-2.5 text-caption ${item.primary_color?.key === c.key ? 'chip-on' : ''}`}
                  onClick={() => {
                    void saveField({ primary_color: c.key })
                    setColorOpen(false)
                  }}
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
        )}

        {/* 部位大类 1-tap 切换，细分品类就地展开 */}
        <div>
          <FieldLabel>部位</FieldLabel>
          <div className="flex flex-wrap gap-1.5">
            {SLOT_LIST.map((s) => (
              <button
                key={s.key}
                type="button"
                disabled={busy}
                className={`chip min-h-[34px] px-3 text-caption ${currentSlot === s.key ? 'chip-on' : ''}`}
                onClick={() => pickSlot(s)}
              >
                {s.short}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-expanded={fineCatOpen}
            className="mt-2 inline-flex items-center gap-1 min-h-[32px] text-caption text-fg-secondary"
            onClick={toggleFineCategory}
          >
            {fineCategory || '选更细品类'}
            {fineCatOpen ? <ChevronUp size={14} strokeWidth={2} /> : <ChevronDown size={14} strokeWidth={2} />}
          </button>
          {fineCatOpen && (
            <div className="mt-1 space-y-3 p-3 rounded-xl bg-sunken border border-line">
              {pickerL1 === null && <p className="text-caption text-fg-tertiary">先在上方选择部位</p>}
              {l2Groups.map((g) => (
                <div key={g.id}>
                  <div className="text-micro text-fg-tertiary mb-1.5">{g.name}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {g.leaves.map((leaf) => (
                      <button
                        key={leaf.id}
                        type="button"
                        disabled={busy}
                        className={`chip min-h-[30px] px-2.5 text-caption ${item.category?.id === leaf.id ? 'chip-on' : ''}`}
                        onClick={() => {
                          setFineCatOpen(false)
                          if (item.category?.id !== leaf.id) void saveField({ category_id: leaf.id })
                        }}
                      >
                        {leaf.name_zh}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              {currentSlot !== 'intimate' && (
                <button type="button" className="btn-text text-caption" onClick={() => setBrowseIntimate((v) => !v)}>
                  {browseIntimate ? '返回当前部位' : '其实是内衣家居？'}
                </button>
              )}
            </div>
          )}
        </div>

        {/* 厚薄为主，季节默认跟随厚薄，可单独修改 */}
        <div>
          <FieldLabel>厚薄</FieldLabel>
          <div className="grid grid-cols-3 gap-2">
            {THICKNESS_OPTIONS.map((t) => (
              <button
                key={t.key}
                type="button"
                disabled={busy}
                className={`chip min-h-[36px] ${currentThickness === t.key ? 'chip-on' : ''}`}
                onClick={() => pickThickness(t.key)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="mt-2 flex items-center gap-3 min-h-[32px] text-caption text-fg-secondary">
            <span>{seasonText}</span>
            <button
              type="button"
              aria-expanded={seasonOpen}
              aria-label={seasonOpen ? '收起季节' : '修改适用季节'}
              className="btn-text text-caption"
              onClick={() => setSeasonOpen((v) => !v)}
            >
              {seasonOpen ? '收起' : '修改'}
            </button>
          </div>
          {seasonOpen && (
            <div className="mt-1 flex flex-wrap gap-1.5">
              {seasonsDict.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  disabled={busy}
                  className={`chip min-h-[32px] px-3 text-caption ${itemSeasons.includes(s.key) ? 'chip-on' : ''}`}
                  onClick={() => toggleArrayField('seasons', s.key)}
                >
                  {s.name_zh}
                </button>
              ))}
            </div>
          )}
        </div>

        <div>
          <FieldLabel>场合</FieldLabel>
          <div className="flex flex-wrap gap-1.5">
            {occasionsDict.map((o) => (
              <button
                key={o.key}
                type="button"
                disabled={busy}
                className={`chip min-h-[32px] px-3 text-caption ${(item.occasions || []).includes(o.key) ? 'chip-on' : ''}`}
                onClick={() => toggleArrayField('occasions', o.key)}
              >
                {o.name_zh}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* 穿着数据：次要呈现，不抢占首屏 */}
      <section className="sticker-card card-flat p-4 space-y-3" aria-label="穿着数据">
        <dl className="grid grid-cols-3 gap-2">
          <div className="min-w-0">
            <dt className="label">穿过</dt>
            <dd className="text-h3 font-bold tabular mt-1">{item.wear_count} 次</dd>
          </div>
          <div className="min-w-0">
            <dt className="label">每次成本</dt>
            <dd className="text-h3 font-bold tabular mt-1 truncate">
              {item.cost_per_wear ? (
                `¥${item.cost_per_wear}`
              ) : item.purchase_price ? (
                `¥${item.purchase_price}`
              ) : (
                <button type="button" className="btn-text text-body-sm" onClick={openPriceField}>
                  填购入价
                </button>
              )}
            </dd>
            {!item.cost_per_wear && item.purchase_price && (
              <dd className="text-micro text-fg-tertiary">穿一次后开始摊薄</dd>
            )}
          </div>
          <div className="min-w-0">
            <dt className="label">上次穿</dt>
            <dd className="text-h3 max-[380px]:text-body-sm font-bold tabular mt-1 truncate">
              {item.last_worn_at ? format(parseISO(item.last_worn_at), 'yyyy.MM.dd') : '还没穿'}
            </dd>
          </div>
        </dl>
        {insight && (
          <div className="pt-3 border-t border-line">
            <p className="text-body-sm">
              通常体感{' '}
              <span className="font-bold tabular">
                {formatTempRange(insight.comfortable_range.min, insight.comfortable_range.max)}
              </span>{' '}
              时穿
            </p>
            <p className="text-micro text-fg-tertiary mt-1 tabular">
              {insight.distribution.map((d) => `${d.band_text} ${d.count} 次`).join(' · ')}
            </p>
          </div>
        )}
      </section>

      {/* 默认折叠：更多信息（选填，材质直接展开不再套娃折叠） */}
      <section className="sticker-card card-flat overflow-hidden">
        <button
          type="button"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((v) => !v)}
          className="w-full px-4 py-3.5 flex items-center justify-between gap-2 text-left"
        >
          <div>
            <div className="text-body-sm font-bold">更多信息（选填）</div>
            <div className="text-micro text-fg-tertiary mt-0.5">
              {[materialName, item.brand, item.purchase_price ? `¥${item.purchase_price}` : '']
                .filter(Boolean)
                .join(' · ') || '材质、品牌、价格、备注'}
            </div>
          </div>
          {moreOpen ? <ChevronUp size={18} strokeWidth={2} /> : <ChevronDown size={18} strokeWidth={2} />}
        </button>

        {moreOpen && (
          <div className="px-4 pb-4 pt-3 border-t border-line space-y-5">
            <div>
              <FieldLabel>材质</FieldLabel>
              <div className="flex flex-wrap gap-1.5">
                {materials.map((m) => (
                  <button
                    key={m.key}
                    type="button"
                    disabled={busy}
                    aria-pressed={item.material === m.key}
                    className={`chip min-h-[30px] px-2.5 text-caption ${item.material === m.key ? 'chip-on' : ''}`}
                    onClick={() => {
                      void saveField({ material: item.material === m.key ? null : m.key })
                    }}
                  >
                    {m.name_zh}
                  </button>
                ))}
              </div>
            </div>

            {/* 品牌 / 价格 / 日期 */}
            <div className="grid grid-cols-2 gap-3">
              <label className="flex min-w-0 flex-col">
                <span className="label block mb-1.5">品牌</span>
                <input
                  className="input grow py-2 text-body-sm"
                  placeholder="选填"
                  maxLength={30}
                  value={brandDraft}
                  onChange={(e) => setBrandDraft(e.target.value)}
                  onBlur={() => {
                    if ((brandDraft.trim() || null) !== (item.brand || null)) {
                      void saveField({ brand: brandDraft.trim() || null })
                    }
                  }}
                />
              </label>

              <label className="flex min-w-0 flex-col">
                <span className="label block mb-1.5">购入价 (¥)</span>
                <input
                  ref={priceRef}
                  className="input grow py-2 text-body-sm tabular"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="0.00"
                  value={priceDraft}
                  onChange={(e) => setPriceDraft(e.target.value)}
                  onBlur={() => {
                    if ((priceDraft.trim() || null) !== (item.purchase_price || null)) {
                      void saveField({ purchase_price: priceDraft.trim() || null })
                    }
                  }}
                />
              </label>

              <div className="flex min-w-0 flex-col">
                <span className="label block mb-1.5">购入日期</span>
                <DatePicker
                  className={`grow py-2 text-body-sm tabular ${
                    dateDraft ? 'max-md:px-2 max-md:gap-1 max-[383px]:text-caption max-[359px]:[&>svg]:hidden' : ''
                  }`}
                  ariaLabel="选择购入日期"
                  max={todayStr}
                  value={dateDraft}
                  onChange={(v) => {
                    setDateDraft(v)
                    void saveField({ purchase_date: v || null })
                  }}
                />
              </div>

              <div className="flex min-w-0 flex-col">
                <span className="label block mb-1.5">收录日期</span>
                <div
                  aria-label="收录日期（只读）"
                  title={createdAtDate ? format(createdAtDate, 'yyyy年M月d日 HH:mm') : undefined}
                  className="flex grow items-center w-full rounded-md border-[1.5px] border-dashed border-line bg-base/60 px-3.5 py-2 text-body-sm tabular text-fg-secondary cursor-default select-text max-md:px-2 max-[383px]:text-caption"
                >
                  <span className="truncate">{createdAtDate ? format(createdAtDate, 'yyyy年M月d日') : '—'}</span>
                </div>
              </div>
            </div>

            {/* 备注 */}
            <label className="block">
              <span className="label block mb-1.5">备注</span>
              <textarea
                className="input py-2 text-body-sm min-h-[72px]"
                placeholder="洗护方式、版型偏好等"
                maxLength={500}
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                onBlur={() => {
                  if ((noteDraft.trim() || null) !== (item.note || null)) {
                    void saveField({ note: noteDraft.trim() || null })
                  }
                }}
              />
            </label>

          </div>
        )}
      </section>

      {/* 包含它的搭配画册 */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="display-title text-h2">包含它的搭配</h2>
          <span className="label tabular">{relatedOutfits.length} 套</span>
        </div>

        {relatedOutfits.length > 0 ? (
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
            {relatedOutfits.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => navigate(`/canvas?outfit=${o.id}`)}
                data-tone="ink"
                className="sticker-card card-flat p-2 text-left pressable"
              >
                <ItemThumb
                  src={resolveThemedCoverUrl(o, effectiveTheme)}
                  alt={o.name}
                  className="aspect-[3/4]"
                  flat
                  fit="cover"
                />
                <div className="text-body-sm font-bold truncate mt-2 px-0.5">{o.name}</div>
              </button>
            ))}
          </div>
        ) : (
          <div className="sticker-card card-flat p-5 text-center space-y-3">
            <p className="text-body-sm text-fg-secondary">这件衣服还没有出场过</p>
            <button
              type="button"
              className="btn-text"
              onClick={() => navigate(`/styling?item=${item.id}`)}
            >
              用它搭第一套 →
            </button>
          </div>
        )}
      </section>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(aiConfirm)}
        onOpenChange={(next) => {
          if (!next) {
            setAiConfirm(null)
            setAiConfirmError('')
          }
        }}
        tone="violet"
        icon={
          displayAiConfirm?.kind === 'recognize' ? (
            <Sparkles size={19} strokeWidth={2.3} />
          ) : (
            <Scissors size={19} strokeWidth={2.3} />
          )
        }
        title={aiConfirmCopy?.title || ''}
        description={aiConfirmCopy?.description || ''}
        confirmLabel={aiConfirmCopy?.confirmLabel || '确定'}
        busyLabel={aiConfirmCopy?.busyLabel}
        busy={aiConfirmBusy}
        error={aiConfirmError}
        onConfirm={handleConfirmAiAction}
      >
        {aiConfirmCopy && (
          <div className="border-t border-line pt-3.5 flex items-center gap-3">
            <ItemThumb
              src={item.image_urls?.thumb || displaySrc}
              alt={item.name}
              className="w-11 h-11 rounded-xl shrink-0"
              flat
            />
            <div className="min-w-0 flex-1">
              <div className="text-body-sm font-bold text-fg truncate">{item.name}</div>
              <div className="text-caption text-fg-tertiary mt-0.5 leading-snug">{aiConfirmCopy.hint}</div>
            </div>
          </div>
        )}
      </ConfirmDialog>
    </div>
  )
}
