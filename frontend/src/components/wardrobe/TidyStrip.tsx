import { useState } from 'react'
import { ChevronDown, Tag } from 'lucide-react'
import { SLOT_LIST } from '../../lib/slots'
import { ItemThumb } from '../ui/primitives'

interface PendingItem {
  id: string
  name: string
  image_urls?: { thumb?: string }
}

/** First-time users can assign a category as soon as processing finishes. */
export function TidyStrip({
  expanded,
  pending,
  busyId,
  onAssign,
}: {
  expanded: boolean
  pending: PendingItem[]
  busyId: string | null
  onAssign: (itemId: string, categoryId: number) => void
}) {
  const [toggled, setToggled] = useState<boolean | null>(null)
  const open = toggled ?? expanded
  const current = pending[0]
  if (!current) return null

  return (
    <div className="sticker-card card-flat">
      <button
        type="button"
        aria-expanded={open}
        className="w-full min-h-[44px] px-3 flex items-center gap-2 text-left rounded-[inherit]"
        onClick={() => setToggled(!open)}
      >
        <Tag size={14} strokeWidth={2.4} className="text-accent-violet shrink-0" aria-hidden />
        <span className="text-body-sm font-bold tabular shrink-0">{pending.length} 件还没选部位</span>
        <span className="min-w-0 flex-1 truncate text-caption text-fg-tertiary tabular">
          {expanded && '选好就能试搭'}
        </span>
        <span className="text-caption font-bold text-fg-secondary shrink-0">{open ? '收起' : '去归类'}</span>
        <ChevronDown
          size={14}
          strokeWidth={2.4}
          className={`text-fg-secondary shrink-0 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
          aria-hidden
        />
      </button>

      {open && (
        <div className="px-3 pb-3 flex items-start gap-3">
          <ItemThumb
            key={current.id}
            src={current.image_urls?.thumb}
            alt={current.name}
            className="w-14 h-[72px] shrink-0"
            flat
          />
          <div className="min-w-0 flex-1">
            <div className="text-caption font-bold truncate mb-1.5">{current.name}</div>
            <div className="flex flex-wrap gap-1.5">
              {SLOT_LIST.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  disabled={Boolean(busyId)}
                  onClick={() => onAssign(current.id, s.categoryId)}
                  className="chip px-2.5 text-caption hover:border-accent-fg disabled:opacity-50"
                >
                  {s.short}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
