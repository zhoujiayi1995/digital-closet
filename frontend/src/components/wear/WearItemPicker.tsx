import { useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Check, Search, Thermometer, X } from 'lucide-react'
import { SLOT_LIST } from '../../lib/slots'
import {
  WEAR_PICKER_SORTS,
  countSelectedBySlot,
  filterAndSortPickerItems,
  itemSlotKey,
  itemThumbUrl,
  type WearPickerItemLike,
  type WearPickerSort,
} from '../../lib/wearPicker'
import type { SheetDragProps } from '../ui/BottomSheet'
import { ItemThumb, SkeletonGrid, SortSelect } from '../ui/primitives'

export type WearPickItem = WearPickerItemLike

export function ItemPickerSheetFrame({
  titleId,
  title,
  badge,
  drag,
  banner,
  error,
  submitLabel,
  submitDisabled,
  submitting,
  closeDisabled,
  onClose,
  onSubmit,
  children,
}: {
  titleId: string
  title: string
  badge?: string
  drag: SheetDragProps
  banner?: ReactNode
  error?: string
  submitLabel: string
  submitDisabled?: boolean
  submitting?: boolean
  closeDisabled?: boolean
  onClose: () => void
  onSubmit: () => void
  children: ReactNode
}) {
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* 顶部可拖拽标题栏 */}
      <motion.div
        {...drag}
        className="px-4 pb-3 pt-1 md:px-5 md:py-4 bg-elevated border-b-2 border-line-hard flex items-center justify-between gap-2 shrink-0 touch-none"
      >
        <div className="min-w-0 flex items-center gap-2">
          <h2 id={titleId} className="display-title text-h2 truncate">
            {title}
          </h2>
          {badge && (
            <span className="sticker-badge sticker-badge-dark shrink-0 tabular">{badge}</span>
          )}
        </div>
        <button
          type="button"
          className="btn-icon min-w-[36px] min-h-[36px] shrink-0"
          aria-label="关闭"
          disabled={closeDisabled}
          onClick={onClose}
        >
          <X size={17} strokeWidth={2.2} />
        </button>
      </motion.div>

      {banner}

      {children}

      {/* 底部提交栏 */}
      <div className="px-4 pt-3 pb-[max(14px,env(safe-area-inset-bottom))] bg-elevated border-t-2 border-line-hard shrink-0 space-y-2">
        {error && (
          <p role="alert" className="text-caption font-bold text-danger">
            {error}
          </p>
        )}
        <button
          type="button"
          className="btn-primary w-full min-h-[44px] text-body-sm"
          disabled={submitDisabled}
          aria-busy={submitting || undefined}
          onClick={onSubmit}
        >
          <Check size={16} strokeWidth={2.5} aria-hidden />
          {submitLabel}
        </button>
      </div>
    </div>
  )
}

export function WearItemPicker({
  items,
  selected,
  onToggle,
  loading,
  retry,
  hasWeatherFilter = false,
  suitableIds,
  suitableLoading = false,
  disabled = false,
  emptySelectedText = '已清空，请从下方至少选择 1 件单品',
}: {
  items: WearPickItem[]
  selected: WearPickItem[]
  onToggle: (item: WearPickItem) => void
  loading?: boolean
  retry?: () => void
  hasWeatherFilter?: boolean
  suitableIds?: ReadonlySet<string> | null
  suitableLoading?: boolean
  disabled?: boolean
  emptySelectedText?: string
}) {
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [slot, setSlot] = useState('')
  const [sort, setSort] = useState<WearPickerSort>('frequent')
  const [onlySuitable, setOnlySuitable] = useState(false)

  const selectedIds = useMemo(() => new Set(selected.map((it) => it.id)), [selected])
  const selectedBySlot = useMemo(() => countSelectedBySlot(selected), [selected])

  const availableSlots = useMemo(() => {
    const present = new Set<string>()
    for (const it of items) {
      const key = itemSlotKey(it)
      if (key) present.add(key)
    }
    for (const it of selected) {
      const key = itemSlotKey(it)
      if (key) present.add(key)
    }
    return SLOT_LIST.filter((s) => present.has(s.key))
  }, [items, selected])

  const showSuitableChip = hasWeatherFilter && (suitableLoading || Boolean(suitableIds && suitableIds.size > 0))
  const effectiveOnlySuitable = onlySuitable && showSuitableChip

  const filtered = useMemo(
    () =>
      filterAndSortPickerItems(items, {
        slot,
        search,
        sort,
        onlySuitable: effectiveOnlySuitable,
        suitableIds: suitableIds ?? null,
      }),
    [items, slot, search, sort, effectiveOnlySuitable, suitableIds],
  )

  function jumpToSlot(item: WearPickItem) {
    const targetSlot = itemSlotKey(item)
    if (!targetSlot) {
      setSlot('')
      return
    }
    const exists = availableSlots.some((s) => s.key === targetSlot)
    setSlot(exists ? targetSlot : '')
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* 已选单品置顶条：点缩略图直达该部位，点 × 移除 */}
      <div className="px-4 py-2.5 bg-elevated border-b border-line shrink-0">
        <div className="flex items-center justify-between gap-2 mb-0.5">
          <div className="flex items-center gap-1.5">
            <span className="text-caption font-bold text-fg">已选单品</span>
            <span className="sticker-badge sticker-badge-acid tabular">{selected.length} 件</span>
          </div>
          {selected.length > 0 && (
            <span className="text-micro text-fg-tertiary">点单品可切到对应部位</span>
          )}
        </div>

        {selected.length > 0 ? (
          <div className="flex gap-3 overflow-x-auto no-scrollbar pt-2.5 pb-0.5 -mx-4 px-4">
            {selected.map((it) => {
              const targetSlot = itemSlotKey(it)
              const activeSlot = Boolean(targetSlot && slot === targetSlot)
              return (
                <div key={it.id} className="relative w-[56px] shrink-0">
                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={`切换到${it.name}所属部位`}
                    onClick={() => jumpToSlot(it)}
                    className="w-full text-left block pressable"
                  >
                    <ItemThumb
                      src={itemThumbUrl(it)}
                      alt={it.name}
                      className={`w-[56px] aspect-[3/4] ${activeSlot ? 'ring-2 ring-accent border-accent' : ''}`}
                      flat
                    />
                    <div className="text-[10px] font-semibold text-fg-secondary truncate mt-1 text-center">
                      {it.name}
                    </div>
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={`移除${it.name}`}
                    onClick={() => onToggle(it)}
                    className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-elevated text-fg border border-line-hard shadow-hard-sm flex items-center justify-center hover:text-danger"
                  >
                    <X size={11} strokeWidth={2.6} aria-hidden />
                  </button>
                </div>
              )
            })}
          </div>
        ) : (
          <p className="text-caption text-fg-tertiary py-1">{emptySelectedText}</p>
        )}
      </div>

      {/* 搜索 + 排序 + 部位分栏 & 全量适温开关 */}
      <div className="px-4 py-2.5 space-y-2 border-b border-line bg-base shrink-0">
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search
              size={15}
              strokeWidth={2}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-tertiary pointer-events-none"
              aria-hidden
            />
            <input
              type="search"
              aria-label="搜索单品"
              className="input block h-[34px] py-0 pl-9 pr-8 text-body-sm"
              placeholder="搜索名称、品牌或品类"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {search && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-fg-tertiary hover:text-fg"
              >
                <X size={14} strokeWidth={2.2} aria-hidden />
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
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar -mx-4 px-4 py-0.5 pb-1">
            {showSuitableChip && (
              <>
                <button
                  type="button"
                  aria-pressed={effectiveOnlySuitable}
                  className={`chip min-h-[30px] px-2.5 text-caption shrink-0 ${effectiveOnlySuitable ? 'chip-on' : ''}`}
                  onClick={() => setOnlySuitable((v) => !v)}
                >
                  <Thermometer size={12} strokeWidth={2.4} aria-hidden />
                  适温
                </button>
                <span className="w-px h-4 bg-line shrink-0" aria-hidden />
              </>
            )}

            <button
              type="button"
              aria-pressed={slot === ''}
              className={`chip min-h-[30px] px-2.5 text-caption shrink-0 ${slot === '' ? 'chip-on' : ''}`}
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
                  className={`chip min-h-[30px] px-2.5 text-caption shrink-0 ${active ? 'chip-on' : ''}`}
                  onClick={() => setSlot(active ? '' : s.key)}
                >
                  <span>{s.short}</span>
                  {count > 0 && (
                    <span
                      className={`inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full font-mono text-[10px] font-bold tabular leading-none ${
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

      {/* 单品浏览网格 */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3">
        {retry ? (
          <div className="py-10 text-center space-y-2.5">
            <p className="text-body-sm text-fg-secondary">衣橱单品加载失败</p>
            <button type="button" className="btn-ghost min-h-[38px] px-4 text-caption" onClick={retry}>
              重新加载
            </button>
          </div>
        ) : loading || (effectiveOnlySuitable && suitableLoading) ? (
          <SkeletonGrid count={9} className="grid grid-cols-3 md:grid-cols-4 gap-2.5" />
        ) : !items.length ? (
          <div className="py-10 text-center space-y-2.5">
            <p className="text-fg-secondary text-body-sm">衣橱还没有可选的单品</p>
            <button type="button" className="btn-text text-caption" onClick={() => navigate('/wardrobe')}>
              去传单品 →
            </button>
          </div>
        ) : !filtered.length ? (
          <div className="py-10 text-center space-y-3">
            <p className="text-body-sm text-fg-secondary">
              {effectiveOnlySuitable
                ? '当前筛选下没有适合今日温度的单品'
                : search.trim()
                  ? `没有匹配「${search.trim()}」的单品`
                  : '这个部位暂时没有单品'}
            </p>
            <div className="flex items-center justify-center gap-2 flex-wrap">
              {effectiveOnlySuitable && (
                <button
                  type="button"
                  className="btn-ghost min-h-[36px] px-3.5 text-caption"
                  onClick={() => setOnlySuitable(false)}
                >
                  关闭适温
                </button>
              )}
              {search.trim() && (
                <button
                  type="button"
                  className="btn-ghost min-h-[36px] px-3.5 text-caption"
                  onClick={() => setSearch('')}
                >
                  清空搜索
                </button>
              )}
              {slot && (
                <button
                  type="button"
                  className="btn-ghost min-h-[36px] px-3.5 text-caption"
                  onClick={() => setSlot('')}
                >
                  查看全部部位
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-3 md:grid-cols-4 gap-2.5 pb-2">
            {filtered.map((item) => {
              const on = selectedIds.has(item.id)
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={disabled}
                  aria-pressed={on}
                  aria-label={item.name}
                  className="text-left min-w-0 pressable"
                  onClick={() => onToggle(item)}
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
                        aria-hidden
                      >
                        <Check size={12} strokeWidth={3} />
                      </span>
                    )}
                  </div>
                  <div
                    className={`text-[11px] font-semibold mt-1.5 truncate ${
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
