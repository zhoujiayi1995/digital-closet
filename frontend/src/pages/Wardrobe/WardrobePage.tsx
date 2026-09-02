import { useEffect, useRef, useState } from 'react'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { itemsApi, outfitsApi } from '../../api'
import { compressImage } from '../../lib/image'
import { useJobPolling } from '../../hooks/useJobPolling'
import { EmptyState, ItemThumb, SectionHead } from '../../components/ui/primitives'

export default function WardrobePage() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'outfits' ? 'outfits' : 'items'
  const compact = params.get('density') === 'compact'
  const navigate = useNavigate()
  const fileRef = useRef<HTMLInputElement>(null)
  const qc = useQueryClient()
  const [jobIds, setJobIds] = useState<string[]>([])
  const [hint, setHint] = useState(false)
  const [q, setQ] = useState(params.get('q') || '')
  const undoId = params.get('undo')
  const undoToken = params.get('token')
  const [undoLeft, setUndoLeft] = useState(10)

  useEffect(() => {
    if (params.get('upload') === '1') fileRef.current?.click()
  }, [params])

  useEffect(() => {
    if (!undoId || !undoToken) return
    setUndoLeft(10)
    const tick = window.setInterval(() => setUndoLeft((s) => s - 1), 1000)
    const expire = window.setTimeout(() => {
      setParams((prev) => {
        const next = new URLSearchParams(prev)
        next.delete('undo')
        next.delete('token')
        return next
      })
    }, 10000)
    return () => {
      window.clearInterval(tick)
      window.clearTimeout(expire)
    }
  }, [undoId, undoToken, setParams])

  const itemsQuery = useInfiniteQuery({
    queryKey: ['items', params.toString()],
    queryFn: ({ pageParam }) =>
      itemsApi.list({
        cursor: pageParam,
        q: params.get('q') || undefined,
        status: params.get('status') || undefined,
        limit: 30,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.has_more ? last.next_cursor : undefined),
    enabled: tab === 'items',
  })
  const outfits = useQuery({ queryKey: ['outfits'], queryFn: () => outfitsApi.list(), enabled: tab === 'outfits' })
  const jobs = useJobPolling(jobIds)
  useEffect(() => {
    if (jobs.data?.jobs?.some((j: { status: string }) => j.status === 'succeeded')) {
      qc.invalidateQueries({ queryKey: ['items'] })
    }
  }, [jobs.data, qc])

  const items = itemsQuery.data?.pages.flatMap((p) => p.items) || []

  async function onFiles(list: FileList | null) {
    if (!list?.length) return
    const files = Array.from(list).slice(0, 9)
    setHint(true)
    const compressed = await Promise.all(files.map((f) => compressImage(f)))
    const res = await itemsApi.upload(compressed)
    setJobIds((res.items || []).map((i: { job_id: string }) => i.job_id))
    qc.invalidateQueries({ queryKey: ['items'] })
  }

  return (
    <div className="px-5 pt-10 max-w-[1280px] mx-auto lg:px-12">
      <SectionHead
        en="WARDROBE"
        zh="衣橱"
        extra={<span className="tabular text-fg-tertiary">{itemsQuery.data?.pages[0]?.total ?? ''} 件</span>}
      />
      {undoId && undoToken && undoLeft > 0 && (
        <div className="flex items-center justify-between py-3 mb-6 hairline">
          <span className="text-[13px]">已删除 · {undoLeft}s 内可撤销</span>
          <button
            className="btn-text"
            onClick={async () => {
              await itemsApi.restore(undoId, undoToken)
              qc.invalidateQueries({ queryKey: ['items'] })
              setParams((prev) => {
                const next = new URLSearchParams(prev)
                next.delete('undo')
                next.delete('token')
                return next
              })
            }}
          >
            撤销
          </button>
        </div>
      )}
      <form
        className="mb-6"
        onSubmit={(e) => {
          e.preventDefault()
          setParams((prev) => {
            const next = new URLSearchParams(prev)
            if (q) next.set('q', q)
            else next.delete('q')
            return next
          })
        }}
      >
        <input className="input" placeholder="搜索名称、品牌或备注" value={q} onChange={(e) => setQ(e.target.value)} />
      </form>
      <div className="flex gap-6 mb-6">
        <button className={tab === 'items' ? 'text-fg' : 'text-fg-tertiary'} onClick={() => setParams({ tab: 'items' })}>
          单品
        </button>
        <button className={tab === 'outfits' ? 'text-fg' : 'text-fg-tertiary'} onClick={() => setParams({ tab: 'outfits' })}>
          搭配
        </button>
        <div className="ml-auto flex gap-3">
          <button className="label" onClick={() => setParams({ ...Object.fromEntries(params), density: compact ? 'comfy' : 'compact' })}>
            {compact ? '舒适' : '紧凑'}
          </button>
          <button className="btn-text" onClick={() => fileRef.current?.click()}>
            添加
          </button>
        </div>
      </div>
      <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => onFiles(e.target.files)} />
      {hint && (
        <p className="text-[13px] text-fg-secondary mb-6">正在逐张处理，可以先去做别的，完成后会自动更新。</p>
      )}

      {tab === 'items' && !items.length && !itemsQuery.isLoading && (
        <EmptyState title="衣橱还是空的" body="拍下第一件衣服，开始数字化你的衣柜" action="添加第一件单品 →" onAction={() => fileRef.current?.click()} />
      )}

      {tab === 'items' && (
        <div className={`grid gap-4 ${compact ? 'grid-cols-3 md:grid-cols-6 xl:grid-cols-8' : 'grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5'}`}>
          {items.map((item: ItemCard) => (
            <button key={item.id} className="text-left" onClick={() => navigate(`/items/${item.id}`)}>
              <div className="relative">
                <ItemThumb src={item.image_urls?.thumb} alt={item.name} className="aspect-[3/4]" />
                {item.status === 'processing' && (
                  <div className="absolute inset-0 bg-image/80 flex items-center justify-center text-[13px] text-fg-secondary">
                    处理中
                  </div>
                )}
                {item.status === 'pending_review' && (
                  <div className="absolute top-2 left-2 text-[10px] tracking-widest text-fg-secondary">待确认</div>
                )}
              </div>
              {!compact && (
                <>
                  <div className="text-[13px] mt-2 truncate">{item.name}</div>
                  <div className="text-[12px] text-fg-tertiary">穿过 {item.wear_count} 次</div>
                </>
              )}
            </button>
          ))}
        </div>
      )}

      {tab === 'outfits' && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
          {(outfits.data?.items || []).map((o: { id: string; name: string; cover_url?: string }) => (
            <button key={o.id} className="text-left" onClick={() => navigate(`/canvas?outfit=${o.id}`)}>
              <ItemThumb src={o.cover_url} alt={o.name} className="aspect-[3/4]" />
              <div className="text-[13px] mt-2">{o.name}</div>
            </button>
          ))}
          {!outfits.isLoading && !outfits.data?.items?.length && (
            <EmptyState title="还没有搭配" body="把衣服摊开在画布上，像整理床铺一样试穿" action="创建第一套搭配 →" onAction={() => navigate('/canvas')} />
          )}
        </div>
      )}
    </div>
  )
}

interface ItemCard {
  id: string
  name: string
  status: string
  wear_count: number
  image_urls?: { thumb?: string }
}
