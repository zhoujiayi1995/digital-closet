import { extractApiError } from '../../lib/apiError'
import { useEffect, useRef, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Check, Pencil, RefreshCw, Shirt, Thermometer } from 'lucide-react'
import { motion } from 'framer-motion'
import { wearApi } from '../../api'
import { collectOutfitPreloadUrls, todayPickQueryOptions } from '../../lib/homeQuery'
import { SLOT_BY_KEY, SLOT_LIST, type SlotDef } from '../../lib/slots'
import type { PlacedLayoutLayer } from '../../lib/outfitLayout'
import { useThemeStore } from '../../stores/themeStore'
import { TodayPickSkeleton } from '../home/HomeSkeletons'
import { OutfitCollagePreview, type CollageItemLike } from '../outfit/OutfitCollagePreview'

interface TodayOutfit {
  key: string
  reason: string
  notes: string[]
  items: CollageItemLike[]
  suggested_background?: string
  suggested_layers?: PlacedLayoutLayer[]
}

interface TodayPick {
  status: 'ok' | 'not_enough_items' | 'no_city' | 'weather_unavailable' | 'no_match'
  occasion: string
  weather: { apparent_temp_min: number; apparent_temp_max: number; temperature_band?: string; temperature_band_text: string } | null
  missing_slots: SlotDef['key'][]
  outfits: TodayOutfit[]
}

const NOTE_TEXT: Record<string, string> = {
  missing_outer: '衣橱里暂缺合适厚薄的外套',
  warmer_outer: '这套可能偏冷，建议换件更厚的外套。',
  warmer_bottom: '腿部可能偏冷，可以加条保暖打底裤。',
  lighter_outer: '叠穿可能偏热，试试薄一点的外套。',
  lighter_outfit: '这套可能偏热，试试轻薄的上衣和下装。',
  lighter_onepiece: '这件可能偏热，试试更轻薄的连衣裙或连体裤。',
  lighter_top: '上身可能偏热，建议换件透气的薄上衣。',
  lighter_bottom: '下装可能偏热，试试轻薄的裤子或裙子。',
}

export function TodayPickCard({
  date,
  onAdopted,
  onCustomize,
  onSetCity,
}: {
  date: string
  onSetCity: () => void
  onCustomize?: (draft: { items: CollageItemLike[]; occasions: string[] }) => void
  onAdopted: (message: string) => Promise<void> | void
}) {
  const navigate = useNavigate()
  const effectiveTheme = useThemeStore((s) => s.effectiveTheme)
  const [index, setIndex] = useState(0)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  // State updates are async; the ref is what stops a fast double tap from recording twice.
  const savingRef = useRef(false)

  // Lives under ['items'] so every wardrobe change refreshes the recommendation.
  const pick = useQuery<TodayPick>({
    ...todayPickQueryOptions(date),
    placeholderData: keepPreviousData,
  })
  const hadCachedPickRef = useRef(Boolean(pick.data))
  const data = pick.data
  const isRefreshing = pick.isPlaceholderData
  const needsStarter = data?.status === 'not_enough_items'

  // Preload alternate outfits during idle time so tapping "换一套" swaps instantaneously.
  useEffect(() => {
    if (!data || data.status !== 'ok' || data.outfits.length <= 1) return
    const urls = collectOutfitPreloadUrls(data.outfits, index, effectiveTheme, [data.occasion])
    if (!urls.length) return
    let cancelled = false
    const preload = () => {
      if (cancelled) return
      for (const url of urls) {
        const img = new Image()
        img.decoding = 'async'
        img.src = url
      }
    }
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(preload, { timeout: 600 })
      return () => {
        cancelled = true
        win.cancelIdleCallback?.(idleId)
      }
    }
    const timer = window.setTimeout(preload, 120)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [data, index, effectiveTheme])

  if (pick.isLoading) return <TodayPickSkeleton />
  if (pick.isError || !data) {
    return (
      <Message
        title="推荐没加载出来"
        body="检查一下网络，再试一次"
        action="重新加载"
        onAction={() => void pick.refetch()}
      />
    )
  }

  if (needsStarter) {
    return (
      <Message
        title="还差一点就能推荐"
        body={`衣橱里还缺${slotNames(data.missing_slots)}`}
        action="去录衣服"
        onAction={() => navigate('/wardrobe')}
      />
    )
  }
  if (data.status === 'no_city') {
    return (
      <Message
        title="设好城市，每天推荐一套"
        body="知道当天温度，才能挑出合适的衣服"
        action="设城市"
        onAction={onSetCity}
      />
    )
  }
  if (data.status === 'weather_unavailable') {
    return (
      <Message
        title="暂时取不到天气"
        body="没有今天的温度，就先不乱推荐了"
        action="重新加载"
        onAction={() => void pick.refetch()}
      />
    )
  }

  if (!data.outfits.length) {
    return (
      <Message
        title="衣橱里暂时凑不出一套"
        body={
          data.missing_slots.length
            ? `还缺合适厚薄的${slotNames(data.missing_slots)}，可检查一下厚薄设置`
            : '检查一下单品的部位和厚薄设置'
        }
        action="看看衣橱"
        onAction={() => navigate('/wardrobe')}
      />
    )
  }

  const outfit = data.outfits[index % data.outfits.length]
  const activeNotes = outfit.notes.filter((n) => NOTE_TEXT[n])
  const copyMotion = {
    initial: hadCachedPickRef.current && index === 0 ? false : { opacity: 0.45 },
    animate: { opacity: isRefreshing ? 0.55 : 1 },
    transition: { duration: 0.16, ease: [0.16, 1, 0.3, 1] },
  } as const
  const busy = saving || isRefreshing

  async function adopt() {
    if (savingRef.current || isRefreshing) return
    savingRef.current = true
    setSaving(true)
    setError('')
    try {
      await wearApi.create({
        worn_date: date,
        log_type: 'actual',
        item_ids: outfit.items.map((i) => i.id),
        occasions: [data!.occasion],
      })
      await onAdopted('已记入今天的穿搭')
    } catch (err) {
      setError(extractApiError(err, '没记上，请再试一次'))
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return (
    <motion.article
      initial={hadCachedPickRef.current ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      aria-busy={isRefreshing || undefined}
      className="sticker-card p-3.5 space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="sticker-badge sticker-badge-acid -rotate-2 shrink-0">
          <Shirt size={12} strokeWidth={2.5} aria-hidden />
          <span>今日推荐</span>
        </span>
        {data.outfits.length > 1 && (
          <span
            className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-sunken border border-line-strong font-mono text-[11px] font-bold tabular shrink-0"
            aria-label={`第 ${(index % data.outfits.length) + 1} 套，共 ${data.outfits.length} 套`}
          >
            <span className="text-fg font-extrabold">{(index % data.outfits.length) + 1}</span>
            <span className="text-fg-secondary">/</span>
            <span className="text-fg-secondary">{data.outfits.length}</span>
          </span>
        )}
      </div>
      <div className="today-pick-body">
        <OutfitCollagePreview
          key={`collage-${outfit.key}`}
          items={outfit.items}
          background={outfit.suggested_background}
          layers={outfit.suggested_layers}
          occasions={[data.occasion]}
          priority
          refreshing={isRefreshing}
          className="w-full self-start md:row-span-2"
        />
        <motion.div
          key={`copy-${outfit.key}`}
          {...copyMotion}
          className="min-w-0 flex flex-col gap-1.5 md:gap-2.5 pt-0.5 [container-type:inline-size]"
        >
          <p className="text-body-sm md:text-[15px] md:leading-[22px] font-extrabold tracking-[-0.015em] text-fg break-words">
            {renderReason(outfit.reason)}
          </p>
          <ul className="today-pick-list">
            {outfit.items.map((item) => {
              const slot = item.slot || item.category?.slot
              const label = SLOT_LIST.find((s) => s.key === slot)?.label
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    className="group today-pick-row-btn"
                    onClick={() => navigate(`/items/${item.id}`)}
                  >
                    <span className="today-pick-item flex-1">
                      {label && <span className="today-pick-slot">{label}</span>}
                      <span className="min-w-0 flex-1 truncate text-body-sm font-bold text-fg transition-colors duration-150 group-hover:text-accent-fg">
                        {item.name}
                      </span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </motion.div>
        {activeNotes.length > 0 && (
          <motion.div key={`notes-${outfit.key}`} {...copyMotion} className="today-pick-notes space-y-1.5">
            {activeNotes.map((n) => (
              <p key={n} className="today-pick-note">
                <Thermometer size={14} strokeWidth={2.4} className="today-pick-note-icon" aria-hidden />
                <span>{NOTE_TEXT[n]}</span>
              </p>
            ))}
          </motion.div>
        )}
      </div>
      {error && (
        <p role="alert" className="text-caption font-bold text-danger">
          {error}
        </p>
      )}
      <div
        className={onCustomize
          ? 'grid grid-cols-[3fr_3fr_4fr] gap-2 max-sm:[&>button]:px-0'
          : 'flex items-center gap-2'}
      >
        <button
          type="button"
          className="btn-ghost min-h-[44px] px-3 shrink-0"
          aria-label={data.outfits.length < 2 ? '只有这一套，暂无其他推荐' : '换一套推荐'}
          disabled={busy || data.outfits.length < 2}
          onClick={() => setIndex((i) => (i + 1) % data.outfits.length)}
        >
          <RefreshCw size={15} strokeWidth={2.2} aria-hidden />
          <span>换一套</span>
        </button>
        {onCustomize && (
          <button
            type="button"
            className="btn-ghost min-h-[44px] px-3"
            disabled={busy}
            onClick={() => onCustomize({ items: outfit.items, occasions: [data.occasion] })}
          >
            <Pencil size={15} strokeWidth={2.2} aria-hidden />
            <span>微调</span>
          </button>
        )}
        <button
          type="button"
          className="btn-primary flex-1 min-h-[44px] px-3"
          disabled={busy}
          onClick={() => void adopt()}
        >
          <Check size={16} strokeWidth={2.5} aria-hidden />
          <span>{saving ? '记录中' : '就穿这套'}</span>
        </button>
      </div>
    </motion.article>
  )
}

function renderReason(reason: string) {
  const parts = reason.split(/(「[^」]+」)/g)
  return parts.map((part, idx) =>
    part.startsWith('「') && part.endsWith('」') ? (
      <span key={idx} className="today-pick-anchor">
        {part}
      </span>
    ) : (
      part
    ),
  )
}

function slotNames(slots: SlotDef['key'][]) {
  return slots.map((s) => SLOT_BY_KEY[s]?.label || s).join('和')
}

function Message({
  title,
  body,
  action,
  onAction,
}: {
  title: string
  body: string
  action: string
  onAction: () => void
}) {
  return (
    <div className="sticker-card p-4 flex items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="text-body-sm font-bold">{title}</div>
        <p className="text-caption text-fg-secondary mt-0.5">{body}</p>
      </div>
      <button type="button" className="btn-primary min-h-[38px] px-3.5 text-caption shrink-0" onClick={onAction}>
        {action}
      </button>
    </div>
  )
}
