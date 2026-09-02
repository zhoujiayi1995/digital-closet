import { useEffect, useRef, useState } from 'react'
import { Stage, Layer, Image as KImage, Rect } from 'react-konva'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { itemsApi, outfitsApi } from '../../api'
import { useCanvasStore, type CanvasLayer } from '../../stores/canvasStore'
import { CANVAS_BG, SLOT_PLACEMENT } from '../../lib/image'
import { ItemThumb } from '../../components/ui/primitives'

const CW = 1080
const CH = 1440

export default function CanvasPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const store = useCanvasStore()
  const containerRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(360)
  const [drawer, setDrawer] = useState(false)
  const [images, setImages] = useState<Record<string, HTMLImageElement>>({})
  const scale = width / CW

  useEffect(() => {
    const ro = new ResizeObserver(() => setWidth(containerRef.current?.clientWidth || 360))
    if (containerRef.current) ro.observe(containerRef.current)
    return () => ro.disconnect()
  }, [])

  const addId = params.get('add')
  const addedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!addId || addedRef.current === addId) return
    addedRef.current = addId
    itemsApi.get(addId).then((item) => {
      const p = SLOT_PLACEMENT[item.category?.slot || 'top'] || SLOT_PLACEMENT.top
      const current = useCanvasStore.getState()
      current.addLayer({
        clientId: `${item.id}-${Date.now()}`,
        item_id: item.id,
        name: item.name,
        image: item.image_urls?.medium || item.image_urls?.thumb,
        z_index: current.layers.length + 1,
        pos_x: p.x,
        pos_y: p.y,
        width: p.w,
        height: p.h,
        rotation: 0,
        flip_h: false,
      })
    })
  }, [addId])

  const outfitId = params.get('outfit')
  useEffect(() => {
    if (!outfitId) return
    outfitsApi.get(outfitId).then((o) => {
      store.setMeta({ outfitId: o.id, name: o.name, background: o.canvas_background })
      store.setLayers(
        (o.layers || []).map((l: CanvasLayer & { item?: { name: string; image_urls?: { medium?: string } } }, i: number) => ({
          clientId: `${l.item_id}-${i}`,
          item_id: l.item_id,
          name: l.item?.name || '已删除',
          image: l.item?.image_urls?.medium,
          missing: l.missing,
          z_index: l.z_index,
          pos_x: l.pos_x,
          pos_y: l.pos_y,
          width: l.width,
          height: l.height,
          rotation: l.rotation,
          flip_h: l.flip_h,
        })),
        false,
      )
    })
  }, [outfitId])

  useEffect(() => {
    store.layers.forEach((l) => {
      if (!l.image || images[l.clientId]) return
      const img = new window.Image()
      img.crossOrigin = 'anonymous'
      img.onload = () => setImages((m) => ({ ...m, [l.clientId]: img }))
      img.src = l.image
    })
  }, [store.layers, images])

  async function save() {
    if (!store.layers.length) return
    const body = {
      name: store.name || undefined,
      canvas_background: store.background,
      layers: store.layers.map((l, i) => ({
        item_id: l.item_id,
        z_index: i + 1,
        pos_x: l.pos_x,
        pos_y: l.pos_y,
        width: l.width,
        height: l.height,
        rotation: l.rotation,
        flip_h: l.flip_h,
      })),
    }
    if (store.outfitId) await outfitsApi.put(store.outfitId, body)
    else await outfitsApi.create(body)
    store.reset()
    navigate('/wardrobe?tab=outfits')
  }

  const bg = CANVAS_BG[store.background] || CANVAS_BG.kinari
  const selected = store.layers.find((l) => l.clientId === store.selectedId)

  return (
    <div className="px-4 pt-4 pb-28 max-w-[720px] mx-auto">
      <div className="flex items-center justify-between mb-3">
        <button className="min-w-[44px] min-h-[44px]" onClick={() => {
          if (store.dirty && !confirm('有未保存的改动，确定离开？')) return
          store.reset()
          navigate(-1)
        }}>✕</button>
        <div className="flex gap-4 text-[13px]">
          <button onClick={store.undo}>撤销</button>
          <button onClick={store.redo}>重做</button>
          <button className="btn-text" onClick={save}>保存</button>
        </div>
      </div>
      <div ref={containerRef} className="w-full border border-line">
        <Stage width={width} height={width * (CH / CW)} scaleX={scale} scaleY={scale} onMouseDown={(e) => {
          if (e.target === e.target.getStage()) store.select(null)
        }}>
          <Layer>
            <Rect x={0} y={0} width={CW} height={CH} fill={bg} />
            {store.layers.map((l) => (
              <KImage
                key={l.clientId}
                image={images[l.clientId]}
                x={l.pos_x}
                y={l.pos_y}
                offsetX={l.width / 2}
                offsetY={l.height / 2}
                width={l.width}
                height={l.height}
                rotation={l.rotation}
                scaleX={l.flip_h ? -1 : 1}
                draggable
                onClick={() => store.select(l.clientId)}
                onTap={() => store.select(l.clientId)}
                onDragEnd={(e) => store.updateLayer(l.clientId, { pos_x: e.target.x(), pos_y: e.target.y() })}
              />
            ))}
          </Layer>
        </Stage>
      </div>
      {selected && (
        <div className="flex justify-around py-3 hairline mt-2">
          <button className="min-w-[44px]" onClick={() => store.updateLayer(selected.clientId, { z_index: selected.z_index + 1 })}>上移</button>
          <button className="min-w-[44px]" onClick={() => store.updateLayer(selected.clientId, { flip_h: !selected.flip_h })}>翻转</button>
          <button className="min-w-[44px] text-accent-alt" onClick={() => store.removeLayer(selected.clientId)}>删除</button>
        </div>
      )}
      <div className="flex items-center justify-between mt-4">
        <button className="btn-text" onClick={() => setDrawer(true)}>+ 添加单品</button>
        <div className="flex gap-2">
          {Object.entries(CANVAS_BG).map(([k, hex]) => (
            <button
              key={k}
              className={`w-8 h-8 ${store.background === k ? 'outline outline-1 outline-fg outline-offset-2' : ''}`}
              style={{ background: hex }}
              onClick={() => store.setMeta({ background: k })}
            />
          ))}
        </div>
      </div>
      {drawer && <ItemDrawer onClose={() => setDrawer(false)} />}
    </div>
  )
}

function ItemDrawer({ onClose }: { onClose: () => void }) {
  const items = useQuery({ queryKey: ['items-drawer'], queryFn: () => itemsApi.list({ status: 'active', limit: 60 }) })
  const add = useCanvasStore((s) => s.addLayer)
  return (
    <div className="fixed inset-0 z-50 bg-black/40" onClick={onClose}>
      <div className="absolute bottom-0 inset-x-0 bg-elevated max-h-[70vh] overflow-y-auto p-4" onClick={(e) => e.stopPropagation()}>
        <div className="label mb-4">ADD ITEM</div>
        <div className="grid grid-cols-4 gap-2">
          {(items.data?.items || []).map((item: { id: string; name: string; category?: { slot: string }; image_urls?: { thumb?: string; medium?: string } }) => (
            <button
              key={item.id}
              onClick={() => {
                const p = SLOT_PLACEMENT[item.category?.slot || 'top'] || SLOT_PLACEMENT.top
                add({
                  clientId: `${item.id}-${Date.now()}`,
                  item_id: item.id,
                  name: item.name,
                  image: item.image_urls?.medium || item.image_urls?.thumb,
                  z_index: 1,
                  pos_x: p.x,
                  pos_y: p.y,
                  width: p.w,
                  height: p.h,
                  rotation: 0,
                  flip_h: false,
                })
                onClose()
              }}
            >
              <ItemThumb src={item.image_urls?.thumb} alt={item.name} className="aspect-square" />
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
