import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { stylingApi } from '../../api'
import { ItemThumb, SectionHead } from '../../components/ui/primitives'
import { useCanvasStore } from '../../stores/canvasStore'
import { SLOT_PLACEMENT } from '../../lib/image'

export default function StylingPage() {
  const [occasion, setOccasion] = useState('commute')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [data, setData] = useState<null | {
    generation_mode: string
    outfits: { id: string; title: string; reason: string; items: { id: string; name: string; slot: string; image_urls?: { thumb?: string } }[] }[]
    id: string
  }>(null)
  const navigate = useNavigate()
  const add = useCanvasStore((s) => s.addLayer)
  const reset = useCanvasStore((s) => s.reset)

  async function generate() {
    setLoading(true)
    setError('')
    try {
      const res = await stylingApi.suggest({ occasion, count: 3 })
      const detail = await stylingApi.get(res.suggestion_id)
      setData(detail)
    } catch (e: unknown) {
      const err = e as { response?: { data?: { error?: { message?: string; details?: { current?: number; required?: number } } } } }
      const d = err.response?.data?.error
      if (d?.details?.required) setError(`再录入 ${(d.details.required || 8) - (d.details.current || 0)} 件即可使用智能搭配`)
      else setError(d?.message || '生成失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="px-5 pt-10 max-w-3xl mx-auto lg:px-12 pb-16">
      <SectionHead en="STYLING" zh="帮我搭配今天" />
      <div className="flex flex-wrap gap-2 mb-8">
        {['commute', 'casual', 'formal', 'date', 'sport'].map((k) => (
          <button key={k} className={`chip ${occasion === k ? 'chip-on' : ''}`} onClick={() => setOccasion(k)}>
            {{ commute: '通勤', casual: '休闲', formal: '正式', date: '约会', sport: '运动' }[k]}
          </button>
        ))}
      </div>
      <button className="btn-primary w-full" disabled={loading} onClick={generate}>
        {loading ? '处理中' : '生成搭配'}
      </button>
      {error && <p className="text-accent-alt mt-4">{error}</p>}
      {data?.generation_mode === 'rule' && <p className="label mt-8">基础推荐</p>}
      {(data?.outfits || []).map((o) => (
        <article key={o.id} className="mt-10">
          <h3 className="serif-display text-[22px]">{o.title}</h3>
          <p className="text-[13px] text-fg-secondary mt-2 mb-4">{o.reason}</p>
          <div className="flex gap-2 overflow-x-auto">
            {o.items.map((it) => (
              <ItemThumb key={it.id} src={it.image_urls?.thumb} alt={it.name} className="w-20 h-24 shrink-0" />
            ))}
          </div>
          <div className="flex gap-6 mt-4">
            <button
              className="btn-text"
              onClick={() => {
                reset()
                o.items.forEach((it, i) => {
                  const p = SLOT_PLACEMENT[it.slot] || SLOT_PLACEMENT.top
                  add({
                    clientId: `${it.id}-${i}`,
                    item_id: it.id,
                    name: it.name,
                    image: it.image_urls?.thumb,
                    z_index: i + 1,
                    pos_x: p.x,
                    pos_y: p.y,
                    width: p.w,
                    height: p.h,
                    rotation: 0,
                    flip_h: false,
                  })
                })
                navigate('/canvas')
              }}
            >
              推入画布
            </button>
            <button className="btn-text" onClick={() => stylingApi.adopt(data!.id, o.id, { action: 'save', name: o.title })}>
              保存
            </button>
          </div>
        </article>
      ))}
    </div>
  )
}
