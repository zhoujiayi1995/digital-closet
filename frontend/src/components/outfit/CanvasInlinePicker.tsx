import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Check, Search, Thermometer, X } from 'lucide-react'
import { weatherApi } from '../../api'
import { useMe } from '../../hooks/useMe'
import { usePickerItems, type PickerItem } from '../../hooks/usePickerItems'
import { useSuitableItemIds, type WeatherSuitableFilter } from '../../hooks/useSuitableItemIds'
import {
  MAX_CANVAS_LAYERS,
  countResultingCanvasLayers,
  layersToInitialPickerItems,
  reconcileCanvasLayers,
  type CanvasPickerItemLike,
} from '../../lib/canvasPicker'
import { SLOT_LIST } from '../../lib/slots'
import {
  WEAR_PICKER_SORTS,
  countSelectedBySlot,
  filterAndSortPickerItems,
  itemSlotKey,
  itemThumbUrl,
  type WearPickerSort,
} from '../../lib/wearPicker'
import type { CanvasLayer } from '../../stores/canvasStore'
import { ItemThumb, SkeletonGrid, SortSelect } from '../ui/primitives'

export function CanvasInlinePicker({
  layers,
  selectedLayerId,
  onApply,
}: {
  layers: readonly CanvasLayer[]
  selectedLayerId: string | null
  onApply: (nextLayers: CanvasLayer[], nextSelectedId: string | null) => void
}) {
  const navigate = useNavigate()
  const { data: me } = useMe()
  const hasCity = me?.profile?.latitude != null && me?.profile?.longitude != null
  const weather = useQuery({
    queryKey: ['weather'],
    queryFn: weatherApi.current,
    retry: false,
    enabled: hasCity,
  })
  const advice = hasCity ? weather.data?.advice : undefined
  const warmth = advice?.warmth_range
  const weatherFilter = useMemo<WeatherSuitableFilter | null>(
    () =>
      warmth
        ? {
            warmth_min: warmth.min,
            warmth_max: warmth.max,
            avoid_suede: advice?.avoid_suede,
          }
        : null,
    [warmth, advice?.avoid_suede],
  )

  const wardrobe = usePickerItems(true, true)
  const suitable = useSuitableItemIds(weatherFilter, true)

  const [search, setSearch] = useState('')
  const [slot, setSlot] = useState('')
  const [sort, setSort] = useState<WearPickerSort>('frequent')
  const [onlySuitable, setOnlySuitable] = useState(false)
  const [error, setError] = useState('')

  const allItems = useMemo(() => (wardrobe.data?.items || []) as PickerItem[], [wardrobe.data])
  const byId = useMemo(() => new Map(allItems.map((it) => [it.id, it])), [allItems])

  const currentItems = useMemo<CanvasPickerItemLike[]>(
    () =>
      layersToInitialPickerItems(layers).map((it) => {
        const full = byId.get(it.id)
        return full ? { ...it, ...full } : it
      }),
    [layers, byId],
  )

  const selectedIds = useMemo(() => new Set(currentItems.map((it) => it.id)), [currentItems])
  const selectedBySlot = useMemo(() => countSelectedBySlot(currentItems), [currentItems])

  const availableSlots = useMemo(() => {
    const present = new Set<string>()
    for (const it of allItems) {
      const key = itemSlotKey(it)
      if (key) present.add(key)
    }
    for (const it of currentItems) {
      const key = itemSlotKey(it)
      if (key) present.add(key)
    }
    return SLOT_LIST.filter((s) => present.has(s.key))
  }, [allItems, currentItems])

  const showSuitableChip =
    suitable.hasFilter && (suitable.isLoading || Boolean(suitable.ids && suitable.ids.size > 0))
  const effectiveOnlySuitable = onlySuitable && showSuitableChip

  const filtered = useMemo(
    () =>
      filterAndSortPickerItems(allItems, {
        slot,
        search,
        sort,
        onlySuitable: effectiveOnlySuitable,
        suitableIds: suitable.ids ?? null,
      }),
    [allItems, slot, search, sort, effectiveOnlySuitable, suitable.ids],
  )

  function toggleItem(item: PickerItem) {
    const exists = selectedIds.has(item.id)
    let nextItems: CanvasPickerItemLike[]
    if (exists) {
      setError('')
      nextItems = currentItems.filter((it) => it.id !== item.id)
    } else {
      const nextIds = [...currentItems.map((it) => it.id), item.id]
      if (countResultingCanvasLayers(layers, nextIds) > MAX_CANVAS_LAYERS) {
        setError(`单个搭配最多 ${MAX_CANVAS_LAYERS} 件单品`)
        return
      }
      setError('')
      nextItems = [...currentItems, item]
    }
    const { layers: nextLayers, selectedId: nextSelectedId } = reconcileCanvasLayers(
      layers,
      nextItems,
      Date.now(),
      selectedLayerId,
    )
    onApply(nextLayers, nextSelectedId)
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="px-4 pt-4 pb-3 border-b border-line space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="display-title text-[15px] truncate">衣橱选衣</h2>
            <span className="sticker-badge sticker-badge-dark tabular shrink-0">
              {currentItems.length}/{MAX_CANVAS_LAYERS}
            </span>
          </div>
          <span className="text-[11px] font-semibold text-fg-tertiary shrink-0">点选即上画布</span>
        </div>

        {error && (
          <p role="alert" className="text-caption font-bold text-danger">
            {error}
          </p>
        )}

        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search
              size={14}
              strokeWidth={2}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-tertiary pointer-events-none"
              aria-hidden
            />
            <input
              type="search"
              aria-label="搜索衣橱单品"
              className="input block h-[34px] py-0 pl-8 pr-7 placeholder-shown:pr-2 text-caption [&::-webkit-search-cancel-button]:hidden"
              placeholder="单品名或品牌"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-tertiary hover:text-fg"
              >
                <X size={13} strokeWidth={2.2} aria-hidden />
              </button>
            )}
          </div>
          <SortSelect
            ariaLabel="单品排序方式"
            value={sort}
            onChange={(value) => setSort(value as WearPickerSort)}
            options={WEAR_PICKER_SORTS}
            align="right"
          />
        </div>

        {(availableSlots.length > 0 || showSuitableChip) && (
          <div className="flex flex-wrap gap-1.5">
            {showSuitableChip && (
              <button
                type="button"
                aria-pressed={effectiveOnlySuitable}
                className={`chip min-h-[28px] px-2 text-[11px] ${effectiveOnlySuitable ? 'chip-on' : ''}`}
                onClick={() => setOnlySuitable((v) => !v)}
              >
                <Thermometer size={11} strokeWidth={2.4} aria-hidden />
                适温
              </button>
            )}
            <button
              type="button"
              aria-pressed={slot === ''}
              className={`chip min-h-[28px] px-2 text-[11px] ${slot === '' ? 'chip-on' : ''}`}
              onClick={() => setSlot('')}
            >
              全部
            </button>
            {availableSlots.map((s) => {
              const active = slot === s.key
              const count = selectedBySlot[s.key] || 0
              return (
                <button
                  key={s.key}
                  type="button"
                  aria-pressed={active}
                  className={`chip min-h-[28px] px-2 text-[11px] ${active ? 'chip-on' : ''}`}
                  onClick={() => setSlot(active ? '' : s.key)}
                >
                  <span>{s.short}</span>
                  {count > 0 && (
                    <span
                      className={`inline-flex items-center justify-center min-w-[14px] h-[14px] px-1 rounded-full font-mono text-[9px] font-bold tabular leading-none ${
                        active ? 'bg-[#0b0c0f] text-[#c8ff2e]' : 'bg-accent text-[#0b0c0f]'
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain no-scrollbar p-3">
        {wardrobe.isError ? (
          <div className="py-10 text-center space-y-2.5">
            <p className="text-caption text-fg-secondary">衣橱单品加载失败</p>
            <button type="button" className="btn-ghost min-h-[34px] px-3 text-caption" onClick={() => void wardrobe.refetch()}>
              重试
            </button>
          </div>
        ) : wardrobe.isLoading || (effectiveOnlySuitable && suitable.isLoading) ? (
          <SkeletonGrid count={9} className="grid grid-cols-2 2xl:grid-cols-3 gap-2" />
        ) : !allItems.length ? (
          <div className="py-10 text-center space-y-2.5">
            <p className="text-caption text-fg-secondary">衣橱还没有可选单品</p>
            <button type="button" className="btn-text text-caption" onClick={() => navigate('/wardrobe')}>
              去上传单品 →
            </button>
          </div>
        ) : !filtered.length ? (
          <div className="py-8 text-center space-y-2">
            <p className="text-caption text-fg-secondary">没有符合条件的单品</p>
            <button
              type="button"
              className="btn-ghost min-h-[32px] px-3 text-caption"
              onClick={() => {
                setSearch('')
                setSlot('')
                setOnlySuitable(false)
              }}
            >
              清空筛选
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 2xl:grid-cols-3 gap-2 pb-2">
            {filtered.map((item) => {
              const on = selectedIds.has(item.id)
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={on}
                  aria-label={on ? `从画布移除${item.name}` : `添加${item.name}到画布`}
                  className="text-left min-w-0 pressable"
                  onClick={() => toggleItem(item)}
                >
                  <div className={`relative rounded-sm ${on ? 'ring-2 ring-accent' : ''}`}>
                    <ItemThumb
                      src={itemThumbUrl(item)}
                      alt=""
                      className="aspect-[3/4]"
                      flat
                      graffitiSeed={item.id}
                      graffitiDensity="compact"
                    />
                    {on && (
                      <span
                        className="absolute top-1.5 right-1.5 w-5 h-5 rounded-md bg-accent text-[#0b0c0f] border border-[#0b0c0f] flex items-center justify-center shadow-hard-sm"
                        aria-hidden="true"
                      >
                        <Check size={12} strokeWidth={3} />
                      </span>
                    )}
                  </div>
                  <div
                    className={`text-[11px] font-semibold mt-1 truncate ${
                      on ? 'text-accent-fg' : 'text-fg-secondary'
                    }`}
                  >
                    {item.name}
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
