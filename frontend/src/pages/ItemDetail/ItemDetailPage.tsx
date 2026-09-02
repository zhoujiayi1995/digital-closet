import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { useMemo, useState } from 'react'
import { dictApi, itemsApi } from '../../api'
import { ItemThumb, SectionHead } from '../../components/ui/primitives'

interface CategoryNode {
  id: number
  name_zh: string
  level: number
  children?: CategoryNode[]
}

export default function ItemDetailPage() {
  const { id } = useParams()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const q = useQuery({ queryKey: ['item', id], queryFn: () => itemsApi.get(id!), enabled: Boolean(id) })
  const cats = useQuery({ queryKey: ['categories'], queryFn: dictApi.categories })
  const item = q.data
  const [confirm, setConfirm] = useState(false)
  const [l1, setL1] = useState<number | null>(null)
  const [categoryId, setCategoryId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const tree = (cats.data || []) as CategoryNode[]
  const l1Nodes = tree.filter((n) => n.id < 900)
  const l3 = useMemo(() => {
    const parent = l1Nodes.find((n) => n.id === l1)
    if (!parent) return []
    const leaves: { id: number; name: string }[] = []
    for (const l2 of parent.children || []) {
      for (const leaf of l2.children || []) {
        if (leaf.level === 3 && leaf.id !== 997) leaves.push({ id: leaf.id, name: leaf.name_zh })
      }
    }
    return leaves
  }, [l1, l1Nodes])

  if (!item) return <div className="px-5 pt-10">加载中</div>

  async function saveField(patch: object) {
    await itemsApi.patch(item.id, patch)
    qc.invalidateQueries({ queryKey: ['item', id] })
    qc.invalidateQueries({ queryKey: ['items'] })
  }

  async function confirmItem() {
    const chosen = categoryId || (item.category?.id !== 997 ? item.category?.id : null)
    if (!chosen) {
      setError('请先选择品类')
      return
    }
    setSaving(true)
    setError('')
    try {
      await saveField({ category_id: chosen })
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message
      setError(msg || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="px-5 pt-10 max-w-3xl mx-auto lg:px-12 pb-16">
      <SectionHead en="ITEM" zh={item.name} extra={<button className="btn-text" onClick={() => navigate(-1)}>返回</button>} />
      <ItemThumb src={item.image_urls?.large || item.image_urls?.medium} alt={item.name} className="aspect-[3/4] max-h-[70vh]" />
      <dl className="mt-10 space-y-4 text-[15px]">
        <Row label="品类" value={item.category?.path} />
        <Row label="主色" value={item.primary_color?.name_zh} />
        <Row label="材质" value={item.material} />
        <Row label="保暖" value={item.warmth_level} />
        <Row label="穿着" value={`${item.wear_count} 次`} />
        <Row label="每次成本" value={item.cost_per_wear ? `¥${item.cost_per_wear}` : '尚未穿着'} />
        <Row label="状态" value={statusLabel(item.status)} />
      </dl>

      {item.status === 'pending_review' && (
        <section className="mt-10">
          <div className="label mb-3">确认品类后加入衣柜</div>
          <div className="flex flex-wrap gap-2 mb-4">
            {l1Nodes.map((n) => (
              <button key={n.id} className={`chip ${l1 === n.id ? 'chip-on' : ''}`} onClick={() => { setL1(n.id); setCategoryId(null) }}>
                {n.name_zh}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 mb-6">
            {l3.map((n) => (
              <button key={n.id} className={`chip ${categoryId === n.id ? 'chip-on' : ''}`} onClick={() => setCategoryId(n.id)}>
                {n.name}
              </button>
            ))}
          </div>
          {error && <p className="text-accent-alt text-[13px] mb-3">{error}</p>}
          <button className="btn-primary w-full" disabled={saving} onClick={confirmItem}>
            {saving ? '处理中' : '确认并加入衣柜'}
          </button>
        </section>
      )}

      <div className="flex gap-6 mt-8">
        <button className="btn-text" onClick={() => navigate(`/canvas?add=${item.id}`)}>加入画布</button>
        {item.segmentation_status === 'failed' && (
          <button className="btn-text" onClick={() => itemsApi.skipSeg(item.id).then(() => q.refetch())}>使用原图</button>
        )}
        <button className="text-accent-alt" onClick={() => setConfirm(true)}>删除</button>
      </div>
      {confirm && (
        <div className="mt-6">
          <p className="text-[13px] mb-3">确认删除这件单品？</p>
          <button
            className="btn-primary"
            onClick={async () => {
              const res = await itemsApi.remove(item.id)
              navigate(`/wardrobe?undo=${item.id}&token=${res.undo_token}`)
            }}
          >
            确认删除
          </button>
        </div>
      )}
    </div>
  )
}

function statusLabel(status: string) {
  return (
    {
      processing: '处理中',
      pending_review: '待确认',
      review_failed: '处理失败',
      active: '在柜',
      stored: '收纳',
    }[status] || status
  )
}

function Row({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="flex justify-between hairline py-3">
      <dt className="text-fg-tertiary">{label}</dt>
      <dd>{String(value ?? '—')}</dd>
    </div>
  )
}
