import { extractApiError } from '../../lib/apiError'
import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Check, RefreshCw } from 'lucide-react'
import { stylingApi, wearApi } from '../../api'
import { SLOT_BY_KEY, type SlotDef } from '../../lib/slots'
import { formatTempRange } from '../../lib/temperature'
import type { PlacedLayoutLayer } from '../../lib/outfitLayout'
import { OutfitCollagePreview, type CollageItemLike } from '../outfit/OutfitCollagePreview'
import { Skeleton, SortSelect } from '../ui/primitives'
import { BandSticker } from '../weather/BandSticker'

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

const OCCASIONS = [
  { key: 'commute', label: '通勤' },
  { key: 'casual', label: '休闲' },
  { key: 'date', label: '约会' },
  { key: 'formal', label: '正式' },
  { key: 'sport', label: '运动' },
]

const NOTE_TEXT: Record<string, string> = {
  missing_outer: '今天需要外套，衣橱里还没有厚度合适的',
  warmth_stretched: '其中有单品的厚薄和今天的温度略有偏差',
}

export function TodayPickCard({
  date,
  onAdopted,
  onSetCity,
}: {
  date: string
  onSetCity: () => void
  onAdopted: (message: string) => Promise<void> | void
}) {
  const navigate = useNavigate()
  const [occasion, setOccasion] = useState<string | undefined>()
  const [index, setIndex] = useState(0)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  // State updates are async; the ref is what stops a fast double tap from recording twice.
  const savingRef = useRef(false)

  // Lives under ['items'] so every wardrobe change refreshes the recommendation.
  const pick = useQuery<TodayPick>({
    queryKey: ['items', 'today-pick', date, occasion],
    queryFn: () => stylingApi.today(date, occasion),
  })
  const data = pick.data
  const needsStarter = data?.status === 'not_enough_items'

  if (pick.isLoading) return <Skeleton className="h-[300px] w-full rounded-xl" />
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

  const occasionSelect = (
    <SortSelect
      ariaLabel="今天的场合"
      value={data.occasion}
      onChange={(value) => {
        setOccasion(value)
        setIndex(0)
        setError('')
      }}
      options={OCCASIONS}
      align="right"
    />
  )
  const temp = data.weather
    ? formatTempRange(data.weather.apparent_temp_min, data.weather.apparent_temp_max)
    : ''

  if (!data.outfits.length) {
    return (
      <Message
        title={`衣橱里凑不出适合 ${temp} 的一套`}
        body={
          data.missing_slots.length
            ? `没有适合今天温度的${slotNames(data.missing_slots)}。如果已经有了，检查一下厚薄设置`
            : '检查一下单品的部位和厚薄设置'
        }
        action="看看衣橱"
        onAction={() => navigate('/wardrobe')}
      />
    )
  }

  const outfit = data.outfits[index % data.outfits.length]

  async function adopt() {
    if (savingRef.current) return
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
    <article className="sticker-card p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-caption font-bold text-fg-secondary">
          <span className="whitespace-nowrap">按今天</span>
          <BandSticker band={data.weather?.temperature_band} text={data.weather?.temperature_band_text} />
          <span className="hidden min-[360px]:inline">挑的</span>
        </div>
        {occasionSelect}
      </div>
      <div className="flex gap-3.5">
        <OutfitCollagePreview
          key={outfit.key}
          items={outfit.items}
          background={outfit.suggested_background}
          layers={outfit.suggested_layers}
          occasions={[data.occasion]}
          className="w-[46%] shrink-0 self-start"
        />
        <div className="min-w-0 flex-1 space-y-2.5">
          <p className="text-body-sm font-bold leading-snug">{outfit.reason}</p>
          <ul className="space-y-1">
            {outfit.items.map((i) => (
              <li key={i.id}>
                <button
                  type="button"
                  className="max-w-full truncate text-left text-caption text-fg-secondary hover:text-accent-fg"
                  onClick={() => navigate(`/items/${i.id}`)}
                >
                  {i.name}
                </button>
              </li>
            ))}
          </ul>
          {outfit.notes.map((n) =>
            NOTE_TEXT[n] ? (
              <p key={n} className="text-micro text-fg-tertiary">
                {NOTE_TEXT[n]}
              </p>
            ) : null,
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="text-caption font-bold text-danger">
          {error}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          className="btn-ghost min-h-[44px]"
          disabled={saving || data.outfits.length < 2}
          onClick={() => setIndex((i) => (i + 1) % data.outfits.length)}
        >
          <RefreshCw size={15} strokeWidth={2.2} />
          {data.outfits.length < 2 ? '只有这一套' : '换一套'}
        </button>
        <button type="button" className="btn-primary min-h-[44px]" disabled={saving} onClick={() => void adopt()}>
          <Check size={16} strokeWidth={2.5} />
          {saving ? '记录中' : '就穿这套'}
        </button>
      </div>
    </article>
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
