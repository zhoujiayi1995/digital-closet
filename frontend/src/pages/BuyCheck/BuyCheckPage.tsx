import { useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, ChevronDown, ChevronUp, Sparkles } from 'lucide-react'
import { assistantApi, dictApi, itemsApi, meApi } from '../../api'
import { useAdvisorSheet } from '../../hooks/useAdvisorSheet'
import type { AdvisorAttachment } from '../../lib/advisorIntent'
import { extractApiError } from '../../lib/apiError'
import { ItemThumb, Panel, Skeleton } from '../../components/ui/primitives'
import { compressImage } from '../../lib/image'
import { SLOT_LIST } from '../../lib/slots'
import { PhotoPanel, type PhotoStatus } from './PhotoPanel'

interface CategoryNode {
  id: number
  name_zh: string
  children?: CategoryNode[]
}

interface SimilarItem {
  id: string
  name: string
  status: string
  match: 'duplicate' | 'similar' | 'related'
  wear_count: number
  cost_per_wear: string | null
  image_urls?: { thumb?: string } | null
}

interface SimilarResult {
  same_slot_count: number
  unworn_counts: { duplicate: number; similar: number; related: number }
  counts: { duplicate: number; similar: number; related: number }
  items: SimilarItem[]
}

const MATCH_LABEL = { duplicate: '同款型近色', similar: '同类近色', related: '同类' } as const
/** Large enough for recognition, small enough to send quickly from a shop. */
const IDENTIFY_MAX_DIM = 1024
const COLOR_PREVIEW = 7

interface IdentifyResult {
  category: { id: number; name_zh: string; slot_category_id: number; group_category_id: number | null } | null
  color: { key: string; name_zh: string } | null
}

export default function BuyCheckPage() {
  const navigate = useNavigate()
  const { openAdvisor } = useAdvisorSheet()
  const [slotId, setSlotId] = useState<number | null>(null)
  const [groupId, setGroupId] = useState<number | null>(null)
  const [leafId, setLeafId] = useState<number | null>(null)
  const [colorKey, setColorKey] = useState('')
  const [colorHex, setColorHex] = useState('')

  const [allColors, setAllColors] = useState(false)
  const [photo, setPhoto] = useState<File | null>(null)
  const [status, setStatus] = useState<PhotoStatus>({ kind: 'idle' })
  const [askingAi, setAskingAi] = useState(false)
  const identifyRun = useRef(0)
  // Choices made by hand while the model is still working must win over its answer.
  const touched = useRef({ category: false, color: false })

  const me = useQuery({ queryKey: ['me'], queryFn: meApi.get })
  const caps = useQuery({ queryKey: ['ai-capabilities'], queryFn: dictApi.aiCapabilities })
  const cloud = Boolean(me.data?.settings?.ai_enabled && caps.data?.attribute_recognition_enabled)
  const assistantVision = Boolean(me.data?.settings?.ai_enabled && caps.data?.assistant_vision_enabled)
  const cats = useQuery({ queryKey: ['categories'], queryFn: dictApi.categories })
  const dicts = useQuery({ queryKey: ['dictionaries'], queryFn: dictApi.dictionaries })
  const colors = (dicts.data?.colors || []) as { key: string; name_zh: string; hex: string }[]
  const groups = useMemo(
    () => ((cats.data || []) as CategoryNode[]).find((n) => n.id === slotId)?.children || [],
    [cats.data, slotId],
  )

  const subtypes = groups.find((g) => g.id === groupId)?.children || []
  const visibleColors = allColors
    ? colors
    : colors.filter((c, i) => i < COLOR_PREVIEW || c.key === colorKey)

  async function identify(file: File) {
    const run = ++identifyRun.current
    setStatus({ kind: 'busy' })
    try {
      // The server can read formats the browser cannot decode, such as HEIC.
      const small = await compressImage(file, IDENTIFY_MAX_DIM).catch(() => file)
      const result = (await itemsApi.identify(small)) as IdentifyResult
      if (run !== identifyRun.current) return
      if (!result.category) {
        setStatus({ kind: 'error', text: '没认出是什么衣服，换个角度再拍，或直接在下面选' })
        return
      }
      if (!touched.current.category) {
        setSlotId(result.category.slot_category_id)
        setGroupId(result.category.group_category_id)
        setLeafId(result.category.id === result.category.group_category_id ? null : result.category.id)
      }
      if (!touched.current.color && result.color) {
        setColorKey(result.color.key)
        setColorHex('')
      }
      setStatus({
        kind: 'done',
        text: [result.category.name_zh, result.color?.name_zh].filter(Boolean).join(' · '),
      })
    } catch (err) {
      if (run !== identifyRun.current) return
      setStatus({ kind: 'error', text: extractApiError(err, '没识别成功，请重试或直接在下面选') })
    }
  }

  function onPhoto(file: File) {
    setPhoto(file)
    // A new photo is a new garment, so earlier answers no longer apply.
    touched.current = { category: false, color: false }
    setLeafId(null)
    setSlotId(null)
    setGroupId(null)
    setColorKey('')
    setColorHex('')
    if (cloud) void identify(file)
  }

  const categoryId = leafId ?? groupId ?? slotId
  const hasColor = Boolean(colorKey || colorHex)
  const similar = useQuery<SimilarResult>({
    queryKey: ['items', 'similar', categoryId, colorKey, colorHex],
    queryFn: () =>
      itemsApi.similar({
        category_id: categoryId!,
        color: colorKey || undefined,
        color_hex: colorHex || undefined,
      }),
    enabled: categoryId !== null,
  })

  async function askAssistant() {
    if (askingAi) return
    const catNode =
      subtypes.find((c) => c.id === leafId) || groups.find((g) => g.id === groupId) ||
      ((cats.data || []) as CategoryNode[]).find((n) => n.id === slotId)
    const colorName = colors.find((c) => c.key === colorKey)?.name_zh || ''
    const desc = [colorName, catNode?.name_zh].filter(Boolean).join('')
    const prompt = desc
      ? `我正在考虑入手一件「${desc}」，结合我衣柜里现有的单品，会不会撞款？买回来能搭出哪几套，值不值得入手？`
      : '我正在考虑买这件衣服，结合我衣柜里现有的单品，会不会撞款？买回来能怎么搭，值不值得买？'
    setAskingAi(true)
    try {
      let attachment: AdvisorAttachment | undefined
      if (photo && assistantVision) {
        const small = await compressImage(photo, 1440).catch(() => photo)
        const uploaded = await assistantApi.uploadAttachment(small)
        attachment = {
          image_id: uploaded.image_id,
          thumb_url: uploaded.thumb_url,
          medium_url: uploaded.medium_url || uploaded.thumb_url,
        }
      }
      openAdvisor({ prompt, attachment })
    } catch {
      openAdvisor({ prompt })
    } finally {
      setAskingAi(false)
    }
  }

  return (
    <div className="max-w-[var(--workspace-max-w)] mx-auto px-4 md:px-6 lg:px-8 pt-5 md:pt-7 space-y-4 md:space-y-5">
      <header className="flex items-center gap-2.5">
        <button
          type="button"
          className="btn-icon min-w-[38px] min-h-[38px]"
          aria-label="返回"
          onClick={() => navigate(-1)}
        >
          <ArrowLeft size={18} strokeWidth={2.2} />
        </button>
        <h1 className="display-title text-h1">想买这件？</h1>
      </header>
      <p className="text-body-sm text-fg-secondary">付款前先看看，衣橱里是不是已经有差不多的。</p>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
        <div className="lg:col-span-5 space-y-4 min-w-0">
          <PhotoPanel
        file={photo}
        cloud={cloud}
        ready={!me.isLoading && !caps.isLoading}
        status={status}
        hex={colorHex}
        onPhoto={onPhoto}
        onRetry={() => photo && void identify(photo)}
        onPickColor={(hex) => {
          touched.current.color = true
          setColorHex(hex)
          setColorKey('')
        }}
      />

      <Panel zh="它是什么" className="card-flat">
        <div className="flex flex-wrap gap-2">
          {SLOT_LIST.map((s) => (
            <button
              key={s.key}
              type="button"
              aria-pressed={slotId === s.categoryId}
              className={`chip ${slotId === s.categoryId ? 'chip-on' : ''}`}
              onClick={() => {
                touched.current.category = true
                setSlotId(s.categoryId)
                setLeafId(null)
                setGroupId(null)
              }}
            >
              {s.label}
            </button>
          ))}
        </div>
        {groups.length > 0 && (
          <div className="mt-3 pt-3 border-t border-line">
            <div className="label mb-2">选细一点，结果更准</div>
            <div className="flex flex-wrap gap-1.5">
              {groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  aria-pressed={groupId === g.id}
                  className={`chip min-h-[32px] px-2.5 text-caption ${groupId === g.id ? 'chip-on' : ''}`}
                  onClick={() => {
                    touched.current.category = true
                    setLeafId(null)
                    setGroupId(groupId === g.id ? null : g.id)
                  }}
                >
                  {g.name_zh}
                </button>
              ))}
            </div>
          </div>
        )}
        {subtypes.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {subtypes.map((c) => <button type="button" key={c.id} aria-pressed={leafId === c.id}
              className={`chip text-caption ${leafId === c.id ? 'chip-on' : ''}`}
              onClick={() => setLeafId(leafId === c.id ? null : c.id)}>{c.name_zh}</button>)}
          </div>
        )}
      </Panel>

      <Panel zh="什么颜色" className="card-flat">
        <div className="flex flex-wrap gap-1.5">
          {colorHex && (
            <button
              type="button"
              aria-pressed
              className="chip chip-on min-h-[32px] px-2.5 text-caption"
              onClick={() => setColorHex('')}
            >
              <span
                className="w-2.5 h-2.5 rounded-full border border-line-strong shrink-0"
                style={{ background: colorHex }}
                aria-hidden
              />
              照片里的颜色
            </button>
          )}
          {visibleColors.map((c) => (
            <button
              key={c.key}
              type="button"
              aria-pressed={colorKey === c.key}
              className={`chip min-h-[32px] px-2.5 text-caption ${colorKey === c.key ? 'chip-on' : ''}`}
              onClick={() => {
                touched.current.color = true
                setColorKey(colorKey === c.key ? '' : c.key)
                setColorHex('')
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
          {colors.length > COLOR_PREVIEW && (
            <button
              type="button"
              aria-expanded={allColors}
              className="chip min-h-[32px] px-2.5 text-caption text-fg-secondary"
              onClick={() => setAllColors((v) => !v)}
            >
              {allColors ? '收起' : '更多颜色'}
              {allColors ? <ChevronUp size={13} strokeWidth={2.4} /> : <ChevronDown size={13} strokeWidth={2.4} />}
            </button>
          )}
        </div>
      </Panel>
        </div>

        <div aria-live="polite" className="lg:col-span-7 lg:sticky lg:top-6 min-w-0">
          {categoryId === null ? (
            <div className="lg:sticker-card lg:card-flat lg:p-10 text-center py-4 space-y-2">
              <div className="hidden lg:inline-block sticker-badge sticker-badge-acid -rotate-2 mb-2">
                BUY CHECK
              </div>
              <p className="text-body-sm font-bold text-fg-secondary lg:text-fg">
                {status.kind === 'busy' ? '认出来后会自动查' : '拍张照片，或先选它是哪类衣服'}
              </p>
              <p className="hidden lg:block text-caption text-fg-tertiary">
                左侧选定品类与颜色后，这里会实时列出衣橱里同款或近似单品
              </p>
            </div>
          ) : similar.isLoading ? (
            <Skeleton className="h-40 w-full rounded-xl" />
          ) : similar.isError || !similar.data ? (
            <div className="sticker-card p-4 flex items-center justify-between gap-3">
              <span className="text-body-sm font-bold">没查出来，请再试一次</span>
              <button type="button" className="btn-ghost min-h-[36px] text-caption" onClick={() => void similar.refetch()}>
                重试
              </button>
            </div>
          ) : (
            <Result
              data={similar.data}
              hasColor={hasColor}
              onOpen={(id) => navigate(`/items/${id}`)}
              askingAi={askingAi}
              onAskAi={me.data?.settings?.ai_enabled && caps.data?.assistant_enabled ? () => void askAssistant() : undefined}
            />
          )}
        </div>
      </div>
    </div>
  )
}

function verdict(data: SimilarResult, hasColor: boolean): { title: string; body: string } {
  const { duplicate, similar, related } = data.counts
  if (duplicate || similar) {
    const level = duplicate ? 'duplicate' : 'similar'
    const unworn = data.unworn_counts[level]
    const summary = duplicate ? '件同款型、颜色接近的单品' : '件品类和颜色接近的单品'
    return {
      title: `你有 ${duplicate || similar} ${summary}`,
      body: `其中 ${unworn} 件没有穿着记录。${duplicate ? '再对比一下版型和用途。' : '细分款式可能不同，看看能否替代。'}`,
    }
  }
  if (!hasColor && related) return { title: `你有 ${related} 件同类`, body: '再选个颜色，就能看出有没有撞款' }
  if (related) return { title: `找到 ${related} 件同类单品`, body: '所选条件有差异，或衣橱信息不完整。' }
  return {
    title: '衣橱里没有类似的',
    body: data.same_slot_count ? `同部位有 ${data.same_slot_count} 件，但都不是这一类` : '这个部位还没有录入过衣服',
  }
}

function Result({
  data,
  hasColor,
  onOpen,
  askingAi,
  onAskAi,
}: {
  data: SimilarResult
  hasColor: boolean
  onOpen: (id: string) => void
  askingAi: boolean
  onAskAi?: () => void
}) {
  const { title, body } = verdict(data, hasColor)
  return (
    <section className="space-y-3">
      <div className={`sticker-card p-4 space-y-3 ${data.counts.duplicate ? 'border-accent-violet' : ''}`}>
        <div>
          <h2 className="display-title text-h2">{title}</h2>
          <p className="text-body-sm text-fg-secondary mt-1">{body}</p>
        </div>
        {onAskAi && <button
          type="button"
          disabled={askingAi}
          onClick={onAskAi}
          className="btn-violet w-full min-h-[40px] text-caption"
        >
          <Sparkles size={14} strokeWidth={2.3} />
          {askingAi ? '正在带上信息打开 AI 顾问...' : '让 AI 顾问结合全衣柜帮我参谋 →'}
        </button>}
      </div>
      {data.items.length > 0 && (
        <div className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 md:gap-3">
          {data.items.map((i) => (
            <button key={i.id} type="button" className="text-left min-w-0 pressable" onClick={() => onOpen(i.id)}>
              <ItemThumb
                src={i.image_urls?.thumb}
                alt={i.name}
                className="aspect-[3/4]"
                graffitiSeed={i.id}
                graffitiDensity="compact"
              />
              <div className="text-caption font-bold truncate mt-1.5">{i.name}</div>
              <div className="text-micro text-fg-tertiary truncate">
                {MATCH_LABEL[i.match]} · {i.wear_count ? `穿过 ${i.wear_count} 次` : '没穿过'}
                {i.status === 'stored' ? ' · 收纳中' : ''}
              </div>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
