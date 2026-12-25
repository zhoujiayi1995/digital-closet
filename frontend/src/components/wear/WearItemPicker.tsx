import { matchesItem } from '../../lib/pickerPages'
import { extractApiError } from '../../lib/apiError'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check } from 'lucide-react'
import { wearApi } from '../../api'
import { ItemThumb, SkeletonGrid } from '../ui/primitives'

export interface WearPickItem {
  id: string
  name: string
  image_urls?: { thumb?: string }
}

export function WearItemPicker({
  items,
  loading,
  retry,
  wornDate,
  logType,
  submitLabel = '记入这天',
  onRecorded,
}: {
  items: WearPickItem[]
  loading?: boolean
  retry?: () => void
  wornDate: string
  logType: 'actual' | 'planned'
  submitLabel?: string
  onRecorded?: (count: number) => void
}) {
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const filtered = items.filter((it) => matchesItem(it, search))
  const [picked, setPicked] = useState<WearPickItem[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  function toggle(item: WearPickItem) {
    if (saving) return
    setError('')
    setPicked((cur) => (cur.some((x) => x.id === item.id) ? cur.filter((x) => x.id !== item.id) : [...cur, item]))
  }

  async function submit() {
    if (!picked.length || saving) return
    setSaving(true)
    setError('')
    const count = picked.length
    try {
      await wearApi.create({ worn_date: wornDate, log_type: logType, item_ids: picked.map((it) => it.id) })
      setPicked([])
      onRecorded?.(count)
    } catch (err) {
      setError(extractApiError(err, '记录失败，请重试'))
    } finally {
      setSaving(false)
    }
  }

  if (retry) return <button className="btn-text" onClick={retry}>衣橱加载失败，点此重试</button>
  if (loading) {
    return <SkeletonGrid count={6} className="grid grid-cols-3 gap-2.5" />
  }

  if (!items.length) {
    return (
      <div className="py-4 text-center space-y-2">
        <p className="text-fg-secondary text-body-sm">衣橱还没有可记录的单品</p>
        <button type="button" className="btn-text" onClick={() => navigate('/wardrobe')}>
          去传单品 →
        </button>
      </div>
    )
  }

  return (
    <div>
      {(items.length > 6 || search) && (
        <input type="search" aria-label="搜索单品" className="input mb-3" placeholder="搜索名称、品牌或品类"
          value={search} onChange={(event) => setSearch(event.target.value)} />
      )}
      {!filtered.length && <p className="text-caption py-4 text-center">没有匹配的单品，请换个关键词</p>}
      <div className="grid grid-cols-3 gap-2.5 max-h-[45dvh] overflow-y-auto p-1">
        {filtered.map((item) => {
          const on = picked.some((x) => x.id === item.id)
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={on}
              aria-label={item.name}
              className="text-left min-w-0 pressable"
              onClick={() => toggle(item)}
            >
              <div className={`relative rounded-sm ${on ? 'ring-2 ring-accent' : ''}`}>
                <ItemThumb
                  src={item.image_urls?.thumb}
                  alt=""
                  className="aspect-[3/4]"
                  flat
                  graffitiSeed={item.id}
                  graffitiDensity="compact"
                />
                {on && (
                  <span
                    className="absolute top-1 right-1 w-5 h-5 rounded-md bg-accent text-[#0b0c0f] border border-[#0b0c0f] flex items-center justify-center"
                    aria-hidden
                  >
                    <Check size={12} strokeWidth={3} />
                  </span>
                )}
              </div>
              <div className={`text-[11px] font-semibold mt-1.5 truncate ${on ? 'text-accent-fg' : 'text-fg-secondary'}`}>
                {item.name}
              </div>
            </button>
          )
        })}
      </div>

      {error && (
        <p role="alert" className="text-danger text-caption font-bold mt-3">
          {error}
        </p>
      )}

      {picked.length > 0 && (
        <div className="sticky bottom-[calc(88px+env(safe-area-inset-bottom))] bg-elevated rounded-xl mt-2 p-2">
          <div className="flex gap-2 overflow-x-auto pb-2">
            {picked.map((it) => <button key={it.id} type="button" className="chip shrink-0 text-caption"
              aria-label={`移除${it.name}`} onClick={() => toggle(it)}>{it.name} ×</button>)}
          </div>
          <div className="flex items-center gap-2.5">
          <button
            type="button"
            className="btn-primary flex-1 min-h-[42px] text-body-sm"
            disabled={saving}
            onClick={() => void submit()}
          >
            {saving ? '记录中' : `${submitLabel}（${picked.length} 件）`}
          </button>
          <button
            type="button"
            className="btn-ghost min-h-[42px] px-3.5 text-caption"
            disabled={saving}
            onClick={() => setPicked([])}
          >
            清空
          </button>
          </div>
        </div>
      )}
    </div>
  )
}
