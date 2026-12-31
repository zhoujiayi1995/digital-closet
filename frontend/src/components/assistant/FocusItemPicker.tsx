import { usePickerItems } from '../../hooks/usePickerItems'
import { useVisibleViewport } from '../../hooks/useVisibleViewport'
import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { matchesItem } from '../../lib/pickerPages'
import { Check, Search, X } from 'lucide-react'
import { SLOT_LIST } from '../../lib/slots'
import { ItemThumb, SkeletonGrid } from '../ui/primitives'

export interface PickerItemBrief {
  id: string
  name: string
  thumb_url?: string
  slot?: string
  category?: { name_zh?: string; slot?: string }
  image_urls?: { thumb?: string; medium?: string }
}

export function FocusItemPicker({
  open,
  selected,
  maxSelect = 5,
  onChange,
  onClose,
}: {
  open: boolean
  selected: PickerItemBrief[]
  maxSelect?: number
  onChange: (next: PickerItemBrief[]) => void
  onClose: () => void
}) {
  const [slot, setSlot] = useState('')
  const [q, setQ] = useState('')
  const viewport = useVisibleViewport(open)

  const itemsQ = usePickerItems(open)
  const allItems = (itemsQ.data?.items || []) as PickerItemBrief[]
  const selectedMap = useMemo(() => new Map(selected.map((s) => [s.id, s])), [selected])

  const filtered = useMemo(() => {
    const kw = q.trim().toLowerCase()
    return allItems.filter((it) => {
      const s = it.slot || it.category?.slot || ''
      if (slot && s !== slot) return false
      if (!matchesItem(it, kw)) return false
      return true
    })
  }, [allItems, slot, q])

  if (!open) return null

  function toggle(it: PickerItemBrief) {
    if (selectedMap.has(it.id)) {
      onChange(selected.filter((x) => x.id !== it.id))
      return
    }
    if (selected.length >= maxSelect) return
    onChange([
      ...selected,
      {
        id: it.id,
        name: it.name,
        thumb_url: it.image_urls?.thumb || it.thumb_url,
        slot: it.category?.slot || it.slot,
      },
    ])
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50"
      role="dialog"
      aria-modal="true"
      aria-label="选择焦点单品"
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-black/70 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div
        className="absolute left-0 flex items-end md:items-center justify-center md:p-6 pointer-events-none"
        style={{
          top: viewport.offsetTop
            ? `calc(max(8px, env(safe-area-inset-top, 0px)) + ${viewport.offsetTop}px)`
            : 'max(8px, env(safe-area-inset-top, 0px))',
          right: 'var(--sheet-scrollbar-comp, 0px)',
          bottom: viewport.keyboardInset,
        }}
      >
        <div
          className="pointer-events-auto w-full max-w-[430px] md:max-w-[640px] max-h-[min(82dvh,100%)] bg-base border-t-2 sm:border-x-2 md:border-2 border-line-hard rounded-t-2xl md:rounded-2xl md:shadow-hard flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
        <div className="px-4 py-3 border-b-2 border-line-hard bg-elevated flex items-center justify-between gap-2">
          <div>
            <h2 className="display-title text-h2 leading-tight">选择聚焦单品</h2>
            <p className="font-mono text-[10px] text-fg-tertiary tabular">
              已选 {selected.length}/{maxSelect} 件，AI 将重点围绕它们回答
            </p>
          </div>
          <button type="button" className="btn-primary min-h-[34px] px-3.5 text-caption" onClick={onClose}>
            完成
          </button>
        </div>

        <div className="px-4 py-2.5 space-y-2 border-b border-line shrink-0">
          <div className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-tertiary" />
            <input
              className="input pl-9 pr-8 py-2 text-body-sm"
              placeholder="搜索单品名或品类..."
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            {q && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => setQ('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-fg-tertiary hover:text-fg"
              >
                <X size={14} />
              </button>
            )}
          </div>
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
            <button
              type="button"
              className={`chip min-h-[28px] px-2.5 text-caption shrink-0 ${!slot ? 'chip-on' : ''}`}
              onClick={() => setSlot('')}
            >
              全部
            </button>
            {SLOT_LIST.map((s) => (
              <button
                key={s.key}
                type="button"
                className={`chip min-h-[28px] px-2.5 text-caption shrink-0 ${slot === s.key ? 'chip-on' : ''}`}
                onClick={() => setSlot(slot === s.key ? '' : s.key)}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto no-scrollbar p-4 pb-[max(16px,env(safe-area-inset-bottom))]">
          {itemsQ.isError ? (
            <button className="btn-text" onClick={() => void itemsQ.refetch()}>加载失败，重试</button>
          ) : itemsQ.isLoading ? (
            <SkeletonGrid count={6} className="grid grid-cols-3 md:grid-cols-4 gap-2.5" />
          ) : filtered.length === 0 ? (
            <p className="text-center text-body-sm text-fg-tertiary py-10">没有匹配的单品</p>
          ) : (
            <div className="grid grid-cols-3 md:grid-cols-4 gap-2.5">
              {filtered.map((it) => {
                const on = selectedMap.has(it.id)
                const disabled = !on && selected.length >= maxSelect
                return (
                  <button
                    key={it.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => toggle(it)}
                    className={`relative text-left min-w-0 transition-opacity ${disabled ? 'opacity-40' : ''}`}
                  >
                    <ItemThumb
                      src={it.image_urls?.thumb}
                      alt={it.name}
                      className={`aspect-[3/4] ${on ? 'ring-2 ring-accent border-accent' : ''}`}
                      graffitiSeed={it.id}
                      graffitiDensity="compact"
                    />
                    {on && (
                      <span className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-accent text-[#0b0c0f] border border-[#0b0c0f] flex items-center justify-center shadow-hard-sm">
                        <Check size={13} strokeWidth={3} />
                      </span>
                    )}
                    <div className="text-[11px] font-bold truncate mt-1">{it.name}</div>
                  </button>
                )
              })}
            </div>
          )}
        </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
