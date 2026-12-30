import { pollInterval } from '../../lib/jobPolling'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type Konva from 'konva'
import { Stage, Layer, Image as KImage, Line, Rect, Transformer } from 'react-konva'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Pencil,
  Plus,
  Redo2,
  RotateCcw,
  Sparkles,
  Trash2,
  Undo2,
  Wand2,
  X,
} from 'lucide-react'
import { dictApi, itemsApi, meApi, outfitsApi } from '../../api'
import { currentSession } from '../../api/client'
import { useClosetDay } from '../../hooks/useClosetDay'
import { useMe } from '../../hooks/useMe'
import { useViewportMode } from '../../hooks/useViewportMode'
import { CanvasDesktopStudio } from './CanvasDesktopStudio'
import { fallbackDefaultOutfitName, isDefaultOutfitName } from '../../lib/outfitName'
import { isJobActive, useAiJobStore, type JobRecord } from '../../stores/aiJobStore'
import { AiImageScanOverlay, AiRenderPreviewStage, AiSpinner } from '../../components/ui/AiLoading'
import { canRenderOutfit, canvasContent, hasCanvasChanges, useCanvasStore, type CanvasLayer } from '../../stores/canvasStore'
import { useThemeStore } from '../../stores/themeStore'
import { SLOT_PLACEMENT } from '../../lib/image'
import {
  BACKDROP_GROUPS,
  backdropUrl,
  composeOutfitLayout,
  createBackdropSyncQueue,
  fitAspectBox,
  getBackdropForGroupAndTone,
  getBackdropInfo,
  readCanvasBackdropPref,
  readSessionUserId,
  resolveInitialCanvasBackdrop,
  syncBackdropToTheme,
  writeCanvasBackdropPref,
  type BackdropTone,
} from '../../lib/outfitLayout'
import { ItemThumb } from '../../components/ui/primitives'
import { BottomSheet, type SheetDragProps } from '../../components/ui/BottomSheet'
import { CanvasItemPickerSheet } from '../../components/outfit/CanvasItemPickerSheet'
import {
  filterVisibleRenders,
  readRenderModePref,
  readUsePortraitPref,
  resolveAdjacentRenderId,
  resolveInitialRenderMode,
  resolveInitialUsePortrait,
  resolveNextPreviewIdAfterDelete,
  resolvePreviewRender,
  resolveRenderScenePresets,
  writeRenderModePref,
  writeUsePortraitPref,
  type RenderMode,
} from '../../lib/renderScenes'

const CW = 1080
const CH = 1440
const SNAP_THRESHOLD = 10
const ROTATION_SNAPS = [
  0, 15, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165, 180, -15, -30, -45, -60, -75, -90, -105, -120, -135, -150, -165,
]
const backdropSyncQueue = createBackdropSyncQueue((key) => meApi.patchSettings({ canvas_background: key }))

export default function CanvasPage() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const qc = useQueryClient()
  const store = useCanvasStore()

  const stageWrapRef = useRef<HTMLDivElement>(null)
  const titleInputRef = useRef<HTMLInputElement>(null)
  const imageNodeRefs = useRef<Record<string, Konva.Image | null>>({})
  const trRef = useRef<Konva.Transformer | null>(null)

  const { isWide, isDesktop } = useViewportMode()
  const aiRenderParam = params.get('ai_render') === '1'
  const [stageWidth, setStageWidth] = useState(340)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [backdropOpen, setBackdropOpen] = useState(false)
  const [titleFocused, setTitleFocused] = useState(false)
  const [savedDefaultName, setSavedDefaultName] = useState('')
  const [renderOpen, setRenderOpen] = useState(aiRenderParam)
  const [leaveOpen, setLeaveOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [missingCount, setMissingCount] = useState(0)
  const [images, setImages] = useState<Record<string, HTMLImageElement>>({})
  const [bgImages, setBgImages] = useState<Record<string, HTMLImageElement>>({})
  const [guides, setGuides] = useState<{ v: boolean; h: boolean }>({ v: false, h: false })
  const [dragOutside, setDragOutside] = useState(false)
  const [bgToast, setBgToast] = useState<string | null>(null)
  const bgToastTimerRef = useRef<number | null>(null)

  const me = useMe()
  const activeUserId = me.data?.id ?? readSessionUserId()
  const serverBackdropPref = me.data?.settings?.canvas_background as string | undefined
  const effectiveTheme: BackdropTone = useThemeStore((s) => s.effectiveTheme)
  const activeBgKey = syncBackdropToTheme(store.background, effectiveTheme)
  const activeBgInfo = getBackdropInfo(activeBgKey, effectiveTheme)
  const isDarkBg = activeBgInfo.tone === 'dark'

  const today = useClosetDay()
  const dicts = useQuery({ queryKey: ['dictionaries'], queryFn: dictApi.dictionaries })
  const nextDefaultNameQuery = useQuery({
    queryKey: ['outfit-next-default-name', today],
    queryFn: outfitsApi.nextDefaultName,
    enabled: !store.outfitId,
    staleTime: 0,
  })
  const occasionsDict = (dicts.data?.occasions || []) as { key: string; name_zh: string }[]
  const jobsById = useAiJobStore((s) => s.jobsById)
  const hasActiveRenderForOutfit = useMemo(() => {
    if (!store.outfitId) return false
    return Object.values(jobsById).some(
      (j) =>
        j.job_type === 'outfit_ai_render' &&
        j.target_id === store.outfitId &&
        isJobActive(j.status),
    )
  }, [jobsById, store.outfitId])

  const scale = stageWidth / CW
  const handleAccent = '#0B0C0F'
  const transformerBorder = isDarkBg ? '#C8FF2E' : '#0B0C0F'
  const handleFill = '#C8FF2E'
  const guideColor = isDarkBg ? '#00F0FF' : '#A855F7'

  useEffect(() => {
    if (!aiRenderParam) return
    setRenderOpen(true)
    const next = new URLSearchParams(params)
    next.delete('ai_render')
    setParams(next, { replace: true })
  }, [aiRenderParam, params, setParams])

  useEffect(() => {
    return () => {
      if (bgToastTimerRef.current) window.clearTimeout(bgToastTimerRef.current)
    }
  }, [])

  // 画布底板深浅始终跟随全局界面主题，保留用户当前所选风格套系
  useEffect(() => {
    store.syncBackgroundTone(effectiveTheme)
  }, [effectiveTheme])

  // 打开已有搭配前的空白新画布自动沿用用户上次选中的背景偏好（本地缓存 + 服务端设置）
  const outfitId = params.get('outfit')
  useEffect(() => {
    if (outfitId) return
    const localPref = readCanvasBackdropPref(activeUserId)
    if (me.data?.id && serverBackdropPref && !backdropSyncQueue.isBusy()) {
      writeCanvasBackdropPref(me.data.id, serverBackdropPref)
    }
    const preferred = resolveInitialCanvasBackdrop(
      backdropSyncQueue.isBusy() ? localPref : serverBackdropPref || localPref,
      serverBackdropPref,
      effectiveTheme,
    )
    useCanvasStore.getState().applyPreferredBackground(preferred, effectiveTheme)
  }, [outfitId, activeUserId, me.data?.id, serverBackdropPref, effectiveTheme])

  function getPreferredBackdropForReset() {
    const localPref = readCanvasBackdropPref(activeUserId)
    return resolveInitialCanvasBackdrop(
      localPref ?? useCanvasStore.getState().preferredBackground,
      serverBackdropPref,
      effectiveTheme,
    )
  }

  function showCanvasToast(message: string, durationMs = 1400) {
    setBgToast(message)
    if (bgToastTimerRef.current) window.clearTimeout(bgToastTimerRef.current)
    bgToastTimerRef.current = window.setTimeout(() => setBgToast(null), durationMs)
  }

  function selectBackdrop(nextKey: string) {
    const syncedKey = syncBackdropToTheme(nextKey, effectiveTheme)
    const info = getBackdropInfo(syncedKey, effectiveTheme)
    store.setMeta({ background: info.key })
    store.rememberPreferredBackground(info.key)
    writeCanvasBackdropPref(activeUserId, info.key)
    qc.setQueryData(['me'], (prev: Record<string, unknown> | undefined) => {
      if (!prev || typeof prev !== 'object') return prev
      const prevSettings = (prev.settings as Record<string, unknown> | undefined) ?? {}
      return {
        ...prev,
        settings: { ...prevSettings, canvas_background: info.key },
      }
    })
    const isValid = currentSession()
    void backdropSyncQueue.enqueue(info.key, isValid)
    showCanvasToast(info.label)
  }

  // 自适应画布尺寸：手机端按 430px 壳适配首屏，宽屏端同时按中栏宽高放大至最优 3:4 比例
  useEffect(() => {
    const measure = () => {
      const el = stageWrapRef.current
      if (!el) return
      const availW = el.clientWidth || 340
      if (isWide) {
        const availH = el.clientHeight || Math.max(380, window.innerHeight - 112)
        const maxWByH = Math.floor(Math.max(320, availH - 12) * (CW / CH))
        setStageWidth(Math.max(280, Math.min(availW - 12, maxWByH, 680)))
        return
      }
      const maxH = Math.max(320, window.innerHeight - 245)
      const maxWByH = Math.floor(maxH * (CW / CH))
      setStageWidth(Math.max(250, Math.min(availW, maxWByH)))
    }
    measure()
    const ro = new ResizeObserver(measure)
    if (stageWrapRef.current) ro.observe(stageWrapRef.current)
    window.addEventListener('resize', measure)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [isWide, isDesktop])

  // 从单品页「用它自由搭配」进入
  const addId = params.get('add')
  const addedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!addId || addedRef.current === addId) return
    addedRef.current = addId
    itemsApi.get(addId).then((item) => {
      const slotKey = item.category?.slot || 'top'
      const p = SLOT_PLACEMENT[slotKey] || SLOT_PLACEMENT.top
      const [w, h] = fitAspectBox(p.w, p.h, item.image_dimensions?.w, item.image_dimensions?.h, slotKey)
      const current = useCanvasStore.getState()
      current.addLayer({
        clientId: `${item.id}-${Date.now()}`,
        item_id: item.id,
        name: item.name,
        slot: slotKey,
        naturalWidth: item.image_dimensions?.w,
        naturalHeight: item.image_dimensions?.h,
        image: item.image_urls?.medium || item.image_urls?.thumb,
        z_index: current.layers.length + 1,
        pos_x: p.x,
        pos_y: p.y,
        width: w,
        height: h,
        rotation: 0,
        flip_h: false,
      })
    })
  }, [addId])

  // 打开已有搭配编辑
  const loadedOutfitRef = useRef<string | null>(null)
  useEffect(() => {
    if (!outfitId) {
      loadedOutfitRef.current = null
      setMissingCount(0)
      setSavedDefaultName('')
      return
    }
    if (loadedOutfitRef.current === outfitId) return
    loadedOutfitRef.current = outfitId
    outfitsApi.get(outfitId).then((o) => {
      if (loadedOutfitRef.current !== outfitId) return
      const s = useCanvasStore.getState()
      const loadedName = (o.name || '').trim()
      const usesDefault = isDefaultOutfitName(loadedName)
      setSavedDefaultName(usesDefault ? loadedName : '')
      s.setMeta(
        {
          outfitId: o.id,
          name: usesDefault ? '' : loadedName,
          background: syncBackdropToTheme(o.canvas_background, effectiveTheme),
          occasions: o.occasions || [],
          seasons: o.seasons || [],
        },
        false,
      )
      const ordered = [...(o.layers || [])].sort(
        (a: { z_index: number }, b: { z_index: number }) => a.z_index - b.z_index,
      )
      // 已从衣橱删除的单品不上画布，只提示数量；保存时后端会按剩余图层重写
      const valid = ordered.filter((l: { missing?: boolean }) => !l.missing)
      setMissingCount(ordered.length - valid.length)
      s.setLayers(
        valid.map(
          (
            l: CanvasLayer & {
              item?: {
                name: string
                category?: { slot?: string }
                image_dimensions?: { w?: number; h?: number }
                image_urls?: { medium?: string; thumb?: string }
              }
            },
            i: number,
          ) => {
            const slotKey = l.item?.category?.slot || 'top'
            const nw = l.item?.image_dimensions?.w
            const nh = l.item?.image_dimensions?.h
            const [fitW, fitH] = nw && nh ? fitAspectBox(l.width, l.height, nw, nh, slotKey) : [l.width, l.height]
            return {
              clientId: `${l.item_id}-${i}`,
              item_id: l.item_id,
              name: l.item?.name || '已删除单品',
              slot: slotKey,
              naturalWidth: nw,
              naturalHeight: nh,
              image: l.item?.image_urls?.medium || l.item?.image_urls?.thumb,
              missing: l.missing,
              z_index: i + 1,
              pos_x: l.pos_x,
              pos_y: l.pos_y,
              width: fitW,
              height: fitH,
              rotation: l.rotation,
              flip_h: l.flip_h,
            }
          },
        ),
        false,
      )
      s.select(null)
    })
  }, [outfitId])

  useEffect(() => {
    if (bgImages[activeBgKey]) return
    const img = new window.Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => setBgImages((m) => ({ ...m, [activeBgKey]: img }))
    img.src = backdropUrl(activeBgKey)
  }, [activeBgKey, bgImages])

  useEffect(() => {
    store.layers.forEach((l) => {
      if (!l.image || images[l.clientId]) return
      const img = new window.Image()
      img.crossOrigin = 'anonymous'
      img.onload = () => setImages((m) => ({ ...m, [l.clientId]: img }))
      img.src = l.image
    })
  }, [store.layers, images])

  useEffect(() => {
    const tr = trRef.current
    if (!tr) return
    const node = store.selectedId ? imageNodeRefs.current[store.selectedId] : null
    if (node) {
      tr.nodes([node])
      tr.getLayer()?.batchDraw()
    } else {
      tr.nodes([])
      tr.getLayer()?.batchDraw()
    }
  }, [store.selectedId, store.layers, images, stageWidth])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (leaveOpen) {
        if (e.key === 'Escape') setLeaveOpen(false)
        return
      }
      if (deleteOpen) {
        if (e.key === 'Escape') setDeleteOpen(false)
        return
      }
      if (drawerOpen || renderOpen) {
        return
      }
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      const s = useCanvasStore.getState()
      if (e.key === 'Escape') {
        if (backdropOpen) setBackdropOpen(false)
        s.select(null)
      }
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) s.redo()
        else s.undo()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && s.selectedId) {
        e.preventDefault()
        s.removeLayer(s.selectedId)
      } else if (e.key === ']' && s.selectedId) {
        e.preventDefault()
        s.moveLayer(s.selectedId, 'up')
      } else if (e.key === '[' && s.selectedId) {
        e.preventDefault()
        s.moveLayer(s.selectedId, 'down')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [leaveOpen, deleteOpen, drawerOpen, renderOpen, backdropOpen])

  async function save() {
    if (!store.layers.length || saving) return
    setSaving(true)
    setSaveError('')
    try {
      const body = { ...canvasContent(store), canvas_background: activeBgKey }
      if (!body.layers.length) {
        setSaveError('画布中没有有效单品')
        return
      }
      if (store.outfitId) await outfitsApi.put(store.outfitId, body)
      else await outfitsApi.create(body)
      await qc.invalidateQueries({ queryKey: ['outfits'] })
      await qc.invalidateQueries({ queryKey: ['outfit-next-default-name'] })
      await qc.invalidateQueries({ queryKey: ['wear-suggestions'] })
      store.reset(getPreferredBackdropForReset())
      navigate('/outfits')
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message
      setSaveError(msg || '保存失败，请重试')
    } finally {
      setSaving(false)
    }
  }

  async function duplicateCurrent() {
    if (!store.outfitId || saving) return
    setSaving(true)
    setSaveError('')
    try {
      const copy = await outfitsApi.duplicate(store.outfitId)
      await qc.invalidateQueries({ queryKey: ['outfits'] })
      store.reset(getPreferredBackdropForReset())
      navigate(`/canvas?outfit=${copy.id}`, { replace: true })
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message
      setSaveError(msg || '复制搭配失败，请重试')
    } finally {
      setSaving(false)
    }
  }

  async function deleteCurrent() {
    if (!store.outfitId || saving) return
    setSaving(true)
    setSaveError('')
    try {
      await outfitsApi.remove(store.outfitId)
      await qc.invalidateQueries({ queryKey: ['outfits'] })
      store.reset(getPreferredBackdropForReset())
      setDeleteOpen(false)
      navigate('/outfits')
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message
      setDeleteOpen(false)
      setSaveError(msg || '删除搭配失败，请重试')
    } finally {
      setSaving(false)
    }
  }

  function exitCanvas() {
    store.reset(getPreferredBackdropForReset())
    setLeaveOpen(false)
    if (location.key === 'default') navigate('/outfits')
    else navigate(-1)
  }

  function requestLeave() {
    if (hasCanvasChanges(store)) {
      setLeaveOpen(true)
      return
    }
    exitCanvas()
  }

  function toggleOccasion(key: string) {
    const cur = store.occasions
    store.setMeta({ occasions: cur.includes(key) ? cur.filter((x) => x !== key) : [...cur, key] })
  }

  function autoArrange() {
    const active = store.layers.filter((l) => !l.missing)
    if (!active.length) return
    const composed = composeOutfitLayout(
      active.map((l) => {
        const imgEl = images[l.clientId]
        return {
          item_id: l.clientId,
          slot: l.slot || 'top',
          width: l.naturalWidth || imgEl?.naturalWidth || l.width,
          height: l.naturalHeight || imgEl?.naturalHeight || l.height,
        }
      }),
    )
    const byClient = new Map(active.map((l) => [l.clientId, l]))
    const nextLayers: CanvasLayer[] = []
    for (const placed of composed) {
      const orig = byClient.get(placed.item_id)
      if (!orig) continue
      nextLayers.push({
        ...orig,
        pos_x: placed.pos_x,
        pos_y: placed.pos_y,
        width: placed.width,
        height: placed.height,
        rotation: placed.rotation,
        flip_h: placed.flip_h,
        z_index: placed.z_index,
      })
    }
    if (nextLayers.length) {
      store.setLayers(nextLayers, true)
      store.select(null)
    }
  }

  const bg = activeBgInfo.fallbackHex
  const bgImg = bgImages[activeBgKey]
  const selectedIndex = store.layers.findIndex((l) => l.clientId === store.selectedId)
  const selected = selectedIndex >= 0 ? store.layers[selectedIndex] : undefined
  const isAtBottom = selectedIndex <= 0
  const isAtTop = selectedIndex >= store.layers.length - 1
  const hair = 1 / scale
  const namePlaceholder = store.outfitId
    ? savedDefaultName || fallbackDefaultOutfitName(today)
    : nextDefaultNameQuery.data?.name || fallbackDefaultOutfitName(today)

  const sharedOverlays = (
    <>
      <CanvasItemPickerSheet
        open={drawerOpen}
        layers={store.layers}
        selectedLayerId={store.selectedId}
        onClose={() => setDrawerOpen(false)}
        onApply={(nextLayers, nextSelectedId) => {
          store.setLayers(nextLayers, true)
          store.select(nextSelectedId)
        }}
      />

      {leaveOpen && createPortal(
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center px-5" onClick={() => setLeaveOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="leave-canvas-title"
            className="w-full max-w-[380px] safe-dialog overlay-surface rounded-2xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="leave-canvas-title" className="display-title text-h2 mb-2">
              还有没保存的改动
            </h2>
            <p className="text-fg-secondary text-body-sm mb-5">离开会丢失当前拼贴布局。</p>
            <div className="grid grid-cols-2 gap-2.5">
              <button type="button" className="btn-ghost" onClick={() => setLeaveOpen(false)}>
                继续搭
              </button>
              <button type="button" className="btn-primary" onClick={exitCanvas}>
                直接离开
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {deleteOpen && createPortal(
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center px-5" onClick={() => setDeleteOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-outfit-title"
            className="w-full max-w-[380px] safe-dialog overlay-surface rounded-2xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="delete-outfit-title" className="display-title text-h2 mb-2">
              确认删除这套搭配？
            </h2>
            <p className="text-fg-secondary text-body-sm mb-5">单品本身不会被删掉。</p>
            <div className="grid grid-cols-2 gap-2.5">
              <button type="button" className="btn-ghost" onClick={() => setDeleteOpen(false)}>
                取消
              </button>
              <button type="button" className="btn-danger btn-danger-muted pressable" disabled={saving} onClick={() => void deleteCurrent()}>
                {saving ? '处理中' : '确认删除'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {outfitId && store.outfitId === outfitId && (
        <OutfitAiRenderSheet
          open={renderOpen}
          outfitId={store.outfitId}
          onSubmitted={() => showCanvasToast('已开始后台生图', 2200)}
          onClose={() => setRenderOpen(false)}
        />
      )}
    </>
  )

  if (isWide) {
    return (
      <>
        <CanvasDesktopStudio
          stageWrapRef={stageWrapRef}
          titleInputRef={titleInputRef}
          imageNodeRefs={imageNodeRefs}
          trRef={trRef}
          stageWidth={stageWidth}
          scale={scale}
          layers={store.layers}
          selectedId={store.selectedId}
          outfitId={store.outfitId}
          routeOutfitId={outfitId}
          name={store.name}
          namePlaceholder={namePlaceholder}
          titleFocused={titleFocused}
          occasions={store.occasions}
          occasionsDict={occasionsDict}
          activeBgInfo={activeBgInfo}
          effectiveTheme={effectiveTheme}
          bg={bg}
          bgImg={bgImg}
          images={images}
          guides={guides}
          dragOutside={dragOutside}
          bgToast={bgToast}
          saveError={saveError}
          missingCount={missingCount}
          saving={saving}
          hasActiveRenderForOutfit={hasActiveRenderForOutfit}
          canUndo={store.history.length > 0}
          canRedo={store.future.length > 0}
          onSetTitleFocused={setTitleFocused}
          onChangeName={(val) => store.setMeta({ name: val })}
          onRequestLeave={requestLeave}
          onOpenRender={() => setRenderOpen(true)}
          onOpenPickerModal={() => setDrawerOpen(true)}
          onSave={() => void save()}
          onAutoArrange={autoArrange}
          onSelectBackdrop={selectBackdrop}
          onToggleOccasion={toggleOccasion}
          onDuplicate={() => void duplicateCurrent()}
          onOpenDelete={() => setDeleteOpen(true)}
          onUndo={store.undo}
          onRedo={store.redo}
          onSelectLayer={store.select}
          onMoveLayer={store.moveLayer}
          onRemoveLayer={store.removeLayer}
          onUpdateLayer={store.updateLayer}
          onApplyPickerLayers={(nextLayers, nextSelectedId) => {
            store.setLayers(nextLayers, true)
            store.select(nextSelectedId)
          }}
          onSetGuides={setGuides}
          onSetDragOutside={setDragOutside}
        />
        {sharedOverlays}
      </>
    )
  }

  return (
    <div className="px-4 pt-5 pb-6 min-h-[calc(100dvh-env(safe-area-inset-top)-max(16px,env(safe-area-inset-bottom)))] flex flex-col space-y-3.5">
      {/* 顶部栏（对齐主界面简洁返回 + 操作按钮风格） */}
      <header className="flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          className="btn-icon min-w-[38px] min-h-[38px] shrink-0"
          aria-label="关闭画布"
          onClick={requestLeave}
        >
          <ArrowLeft size={18} strokeWidth={2.2} />
        </button>

        <div className="flex items-center gap-2 shrink-0">
          {outfitId && store.outfitId === outfitId && (
            <button
              type="button"
              className="btn-violet min-h-[38px] px-3 text-caption whitespace-nowrap shrink-0"
              onClick={() => setRenderOpen(true)}
            >
              {hasActiveRenderForOutfit ? (
                <AiSpinner size={14} />
              ) : (
                <Sparkles size={14} strokeWidth={2.2} />
              )}
              {hasActiveRenderForOutfit ? '渲染中' : 'AI 效果图'}
            </button>
          )}
          <button
            type="button"
            className="btn-primary min-h-[38px] px-4 text-body-sm whitespace-nowrap shrink-0"
            disabled={!store.layers.length || saving}
            onClick={() => void save()}
          >
            {saving ? '保存中' : '保存'}
          </button>
        </div>
      </header>

      {/* 搭配名称展示型直编标题行（默认名作为 placeholder 呈现） */}
      <div className="shrink-0">
        <div
          className="canvas-title-bar"
          data-title={store.name || namePlaceholder}
          onClick={() => titleInputRef.current?.focus()}
        >
          <input
            ref={titleInputRef}
            type="text"
            className="canvas-title-input"
            placeholder={namePlaceholder}
            aria-label="搭配名称"
            maxLength={50}
            value={store.name}
            onFocus={() => setTitleFocused(true)}
            onBlur={() => setTitleFocused(false)}
            onChange={(e) => store.setMeta({ name: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
            }}
          />
          {titleFocused && store.name ? (
            <button
              type="button"
              aria-label="清空搭配名称"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation()
                store.setMeta({ name: '' })
                titleInputRef.current?.focus()
              }}
              className="w-7 h-7 rounded-md inline-flex items-center justify-center text-fg-tertiary hover:text-fg hover:bg-sunken shrink-0 transition-colors"
            >
              <X size={15} strokeWidth={2.2} />
            </button>
          ) : (
            <Pencil
              size={15}
              strokeWidth={2.2}
              className={`shrink-0 pointer-events-none transition-colors ${
                titleFocused ? 'text-accent-fg' : 'text-fg-tertiary'
              }`}
              aria-hidden
            />
          )}
        </div>
      </div>

      {saveError && (
        <p role="alert" className="px-3.5 py-2.5 rounded-xl border-2 border-danger bg-elevated text-danger text-caption font-bold">
          {saveError}
        </p>
      )}

      {missingCount > 0 && (
        <p role="status" className="px-3.5 py-2.5 rounded-xl border-2 border-line-hard bg-elevated text-fg-secondary text-caption font-semibold">
          有 {missingCount} 件单品已从衣橱删除，保存后将移出此穿搭
        </p>
      )}

      {/* 画布舞台（全站统一 .sticker-card 硬描边与硬阴影，内置撤销/重做胶囊） */}
      <div ref={stageWrapRef} className="w-full flex justify-center">
        <div
          className="sticker-card relative overflow-hidden transition-colors"
          style={{
            width: stageWidth,
            borderColor: dragOutside ? 'var(--semantic-danger)' : undefined,
          }}
        >
          <Stage
            width={stageWidth}
            height={Math.round(stageWidth * (CH / CW))}
            scaleX={scale}
            scaleY={scale}
            onMouseDown={(e) => {
              if (e.target === e.target.getStage() || e.target.name() === 'canvas-bg') store.select(null)
            }}
            onTouchStart={(e) => {
              if (e.target === e.target.getStage() || e.target.name() === 'canvas-bg') store.select(null)
            }}
          >
            <Layer>
              <Rect name="canvas-bg" x={0} y={0} width={CW} height={CH} fill={bg} />
              {bgImg && (
                <KImage name="canvas-bg" image={bgImg} x={0} y={0} width={CW} height={CH} />
              )}

              {store.layers.map((l) => {
                if (l.missing) return null
                const isDraggingSelected = dragOutside && l.clientId === store.selectedId
                return (
                  <KImage
                    key={l.clientId}
                    ref={(node) => {
                      imageNodeRefs.current[l.clientId] = node
                    }}
                    image={images[l.clientId]}
                    x={l.pos_x}
                    y={l.pos_y}
                    offsetX={l.width / 2}
                    offsetY={l.height / 2}
                    width={l.width}
                    height={l.height}
                    rotation={l.rotation}
                    scaleX={l.flip_h ? -1 : 1}
                    scaleY={1}
                    shadowColor={isDarkBg ? 'rgba(0, 0, 0, 0.78)' : 'rgba(14, 16, 22, 0.28)'}
                    shadowBlur={isDarkBg ? 28 : 24}
                    shadowOffsetX={isDarkBg ? 6 : 8}
                    shadowOffsetY={16}
                    shadowOpacity={isDarkBg ? 0.94 : 0.85}
                    opacity={isDraggingSelected ? 0.45 : 1}
                    draggable
                    onClick={() => store.select(l.clientId)}
                    onTap={() => store.select(l.clientId)}
                    onDragStart={() => store.select(l.clientId)}
                    onDragMove={(e) => {
                      const node = e.target
                      let nx = node.x()
                      let ny = node.y()
                      const snapV = Math.abs(nx - CW / 2) <= SNAP_THRESHOLD
                      const snapH = Math.abs(ny - CH / 2) <= SNAP_THRESHOLD
                      if (snapV) {
                        nx = CW / 2
                        node.x(nx)
                      }
                      if (snapH) {
                        ny = CH / 2
                        node.y(ny)
                      }
                      setGuides({ v: snapV, h: snapH })
                      setDragOutside(nx < -50 || nx > CW + 50 || ny < -50 || ny > CH + 50)
                    }}
                    onDragEnd={(e) => {
                      const node = e.target
                      const nx = node.x()
                      const ny = node.y()
                      setGuides({ v: false, h: false })
                      setDragOutside(false)
                      if (nx < -50 || nx > CW + 50 || ny < -50 || ny > CH + 50) {
                        store.removeLayer(l.clientId)
                        return
                      }
                      const cx = clamp(nx, 0, CW)
                      const cy = clamp(ny, 0, CH)
                      node.x(cx)
                      node.y(cy)
                      store.updateLayer(l.clientId, { pos_x: Math.round(cx), pos_y: Math.round(cy) })
                    }}
                    onTransformEnd={(e) => {
                      const node = e.target
                      const sx = Math.abs(node.scaleX())
                      const sy = Math.abs(node.scaleY())
                      const nextW = clamp(l.width * sx, 80, CW * 1.4)
                      const nextH = clamp(l.height * sy, 80, CH * 1.4)
                      node.scaleX(l.flip_h ? -1 : 1)
                      node.scaleY(1)
                      const cx = clamp(node.x(), 0, CW)
                      const cy = clamp(node.y(), 0, CH)
                      node.x(cx)
                      node.y(cy)
                      store.updateLayer(l.clientId, {
                        pos_x: Math.round(cx),
                        pos_y: Math.round(cy),
                        width: Math.round(nextW),
                        height: Math.round(nextH),
                        rotation: Math.round(node.rotation()),
                      })
                    }}
                  />
                )
              })}

              {guides.v && <Line points={[CW / 2, 0, CW / 2, CH]} stroke={guideColor} strokeWidth={hair * 1.5} listening={false} />}
              {guides.h && <Line points={[0, CH / 2, CW, CH / 2]} stroke={guideColor} strokeWidth={hair * 1.5} listening={false} />}

              <Transformer
                ref={trRef}
                rotateEnabled
                keepRatio
                enabledAnchors={['top-left', 'top-right', 'bottom-left', 'bottom-right']}
                rotationSnaps={ROTATION_SNAPS}
                rotationSnapTolerance={5}
                rotateAnchorOffset={26}
                borderStroke={transformerBorder}
                borderStrokeWidth={1.5}
                anchorFill={handleFill}
                anchorStroke={handleAccent}
                anchorStrokeWidth={1.5}
                anchorSize={12}
                anchorCornerRadius={2}
                padding={2}
                boundBoxFunc={(oldBox, newBox) => {
                  if (Math.abs(newBox.width) < 40 || Math.abs(newBox.height) < 40) return oldBox
                  return newBox
                }}
              />
            </Layer>
          </Stage>

          {bgToast && (
            <div className="pointer-events-none absolute top-2.5 right-2.5 z-20">
              <span className="sticker-badge sticker-badge-dark bg-[#0C0D10]/90 text-[#F6F7F2] border-line-strong">
                {bgToast}
              </span>
            </div>
          )}

          {dragOutside && (
            <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
              <span className="sticker-badge bg-danger text-white border-[#0b0c0f]">松手删除单品</span>
            </div>
          )}

          {store.layers.length === 0 && (
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className={`absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 transition-colors ${
                isDarkBg ? 'text-[#F6F7F2]/90' : 'text-[#0b0c0f]/80'
              }`}
            >
              <span
                className={`w-12 h-12 rounded-xl bg-accent border-2 border-[#0b0c0f] shadow-hard-sm flex items-center justify-center text-[#0b0c0f] ${
                  isDarkBg ? 'ring-1 ring-white/20' : ''
                }`}
              >
                <Plus size={22} strokeWidth={2.5} />
              </span>
              <span
                className={`text-body-sm font-bold px-2.5 py-0.5 rounded-md ${
                  isDarkBg ? 'bg-[#0C0D10]/55 text-[#F6F7F2]' : 'text-[#0b0c0f]/80'
                }`}
              >
                点这里选衣服开始拼贴
              </span>
            </button>
          )}

          {/* 画布内置撤销/重做胶囊（悬浮右下角，拖出删除时自动渐隐） */}
          <div
            role="group"
            aria-label="画布撤销与重做"
            onMouseDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            className={`canvas-history-pill absolute bottom-2.5 right-2.5 z-20 transition-opacity duration-150 ${
              dragOutside ? 'opacity-0 pointer-events-none' : 'opacity-100'
            }`}
          >
            <button
              type="button"
              className="canvas-history-btn"
              aria-label="撤销"
              disabled={!store.history.length}
              onClick={store.undo}
            >
              <Undo2 size={15} strokeWidth={2.2} />
            </button>
            <span className="w-px h-4 bg-line shrink-0" aria-hidden />
            <button
              type="button"
              className="canvas-history-btn"
              aria-label="重做"
              disabled={!store.future.length}
              onClick={store.redo}
            >
              <Redo2 size={15} strokeWidth={2.2} />
            </button>
          </div>
        </div>
      </div>

      {/* 选中单品图层操作条 */}
      {selected && (
        <div className="w-full grid grid-cols-3 gap-1.5 p-1.5 rounded-xl bg-elevated border-2 border-line-hard shadow-hard-sm">
          <button
            type="button"
            className="btn-ghost border-0 shadow-none bg-transparent hover:bg-sunken min-h-[36px] px-2 text-caption disabled:opacity-35"
            aria-label="下移一层"
            disabled={isAtBottom}
            onClick={() => store.moveLayer(selected.clientId, 'down')}
          >
            <ChevronDown size={16} strokeWidth={2.2} aria-hidden />
            下移
          </button>
          <button
            type="button"
            className="btn-ghost border-0 shadow-none bg-transparent hover:bg-sunken min-h-[36px] px-2 text-caption disabled:opacity-35"
            aria-label="上移一层"
            disabled={isAtTop}
            onClick={() => store.moveLayer(selected.clientId, 'up')}
          >
            <ChevronUp size={16} strokeWidth={2.2} aria-hidden />
            上移
          </button>
          <button
            type="button"
            className="btn-ghost border-0 shadow-none bg-transparent hover:bg-danger/10 min-h-[36px] px-2 text-caption text-danger"
            aria-label="删除元素"
            onClick={() => store.removeLayer(selected.clientId)}
          >
            <Trash2 size={15} strokeWidth={2.2} aria-hidden />
            删除
          </button>
        </div>
      )}

      {/* 底部主控区（画布创作工具 + 适用场合 + 搭配管理） */}
      <div className="space-y-3.5">
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            data-tone="lime"
            className="btn-ghost min-h-[44px] px-2 text-caption min-[380px]:text-body-sm whitespace-nowrap"
            onClick={() => setDrawerOpen(true)}
          >
            <Plus size={15} strokeWidth={2.6} className="text-accent-fg shrink-0" aria-hidden />
            选衣服
          </button>

          <button
            type="button"
            title="一键智能整理构图"
            aria-label="自动排版"
            disabled={!store.layers.length}
            className="btn-ghost min-h-[44px] px-2 text-caption min-[380px]:text-body-sm whitespace-nowrap disabled:opacity-35"
            onClick={autoArrange}
          >
            <Wand2 size={14} strokeWidth={2.2} className="shrink-0" aria-hidden />
            自动排版
          </button>

          <button
            type="button"
            aria-label={`画布背景，当前：${activeBgInfo.label}`}
            aria-expanded={backdropOpen}
            className={`btn-ghost min-h-[44px] px-1.5 min-[380px]:px-2 text-caption whitespace-nowrap min-w-0 ${
              backdropOpen ? 'border-[var(--line-focus)] bg-accent-weak text-fg' : ''
            }`}
            onClick={() => setBackdropOpen((v) => !v)}
          >
            <span
              className="w-3.5 h-3.5 rounded-[4px] border border-line-strong shrink-0"
              style={{
                backgroundColor: activeBgInfo.fallbackHex,
                backgroundImage: activeBgInfo.swatchBackground,
                backgroundSize: activeBgInfo.swatchBackgroundSize || '100% 100%',
                backgroundPosition: 'center',
              }}
              aria-hidden
            />
            <span className="truncate">背景·{activeBgInfo.shortLabel}</span>
          </button>
        </div>

        {/* 原地展开：仅含 5 套画布影棚底板 */}
        <AnimatePresence initial={false}>
          {backdropOpen && (
            <motion.div
              key="canvas-backdrop-picker"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="sticker-card p-3.5 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="display-title text-[14px]">画布背景风格</span>
                <span className="font-mono text-[11px] font-bold text-fg-tertiary">{activeBgInfo.label}</span>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {BACKDROP_GROUPS.map((g) => {
                  const key = getBackdropForGroupAndTone(g.group, effectiveTheme)
                  const info = getBackdropInfo(key, effectiveTheme)
                  const on = activeBgInfo.group === g.group
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={on}
                      onClick={() => selectBackdrop(key)}
                      className={`flex flex-col items-center gap-1 p-1 rounded-lg border-2 transition-colors ${
                        on
                          ? 'border-[var(--line-focus)] bg-accent-weak'
                          : 'border-line bg-sunken hover:border-line-strong'
                      }`}
                    >
                      <span
                        className="w-full aspect-[4/3] rounded-[5px] border border-line-strong block"
                        style={{
                          backgroundColor: info.fallbackHex,
                          backgroundImage: info.swatchBackground,
                          backgroundSize: info.swatchBackgroundSize || '100% 100%',
                          backgroundPosition: 'center',
                        }}
                      />
                      <span
                        className={`text-[10px] leading-tight font-bold truncate max-w-full ${
                          on ? 'text-fg' : 'text-fg-secondary'
                        }`}
                      >
                        {g.label}
                      </span>
                    </button>
                  )
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 常驻：适用场合贴纸卡（与单品详情属性卡视觉统一） */}
        {occasionsDict.length > 0 && (
          <section aria-label="适用场合" className="sticker-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="display-title text-[15px]">适用场合</h2>
              {store.occasions.length > 0 ? (
                <span className="sticker-badge sticker-badge-acid tabular">已选 {store.occasions.length}</span>
              ) : (
                <span className="text-caption font-semibold text-fg-tertiary">选填</span>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {occasionsDict.map((o) => {
                const on = store.occasions.includes(o.key)
                return (
                  <button
                    key={o.key}
                    type="button"
                    aria-pressed={on}
                    className={`chip min-h-[34px] px-3 text-caption ${on ? 'chip-on' : ''}`}
                    onClick={() => toggleOccasion(o.key)}
                  >
                    {o.name_zh}
                  </button>
                )
              })}
            </div>
          </section>
        )}

        {/* 底部独立搭配管理区（仅编辑已有搭配时展示） */}
        {store.outfitId && (
          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              disabled={saving}
              className="btn-ghost min-h-[42px] px-3 text-caption"
              onClick={() => void duplicateCurrent()}
            >
              <Copy size={14} strokeWidth={2.2} aria-hidden />
              复制这套搭配
            </button>
            <button
              type="button"
              disabled={saving}
              className="btn-danger btn-danger-muted pressable min-h-[42px] px-3 text-caption bg-elevated"
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2 size={14} strokeWidth={2.2} aria-hidden />
              删除搭配
            </button>
          </div>
        )}
      </div>

      {/* 底部统一单品选择窗 */}
      <CanvasItemPickerSheet
        open={drawerOpen}
        layers={store.layers}
        selectedLayerId={store.selectedId}
        onClose={() => setDrawerOpen(false)}
        onApply={(nextLayers, nextSelectedId) => {
          store.setLayers(nextLayers, true)
          store.select(nextSelectedId)
        }}
      />

      {leaveOpen && createPortal(
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center px-5" onClick={() => setLeaveOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="leave-canvas-title"
            className="w-full max-w-[380px] safe-dialog overlay-surface rounded-2xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="leave-canvas-title" className="display-title text-h2 mb-2">
              还有没保存的改动
            </h2>
            <p className="text-fg-secondary text-body-sm mb-5">离开会丢失当前拼贴布局。</p>
            <div className="grid grid-cols-2 gap-2.5">
              <button type="button" className="btn-ghost" onClick={() => setLeaveOpen(false)}>
                继续搭
              </button>
              <button type="button" className="btn-primary" onClick={exitCanvas}>
                直接离开
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {deleteOpen && createPortal(
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center px-5" onClick={() => setDeleteOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-outfit-title"
            className="w-full max-w-[380px] safe-dialog overlay-surface rounded-2xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="delete-outfit-title" className="display-title text-h2 mb-2">
              确认删除这套搭配？
            </h2>
            <p className="text-fg-secondary text-body-sm mb-5">单品本身不会被删掉。</p>
            <div className="grid grid-cols-2 gap-2.5">
              <button type="button" className="btn-ghost" onClick={() => setDeleteOpen(false)}>
                取消
              </button>
              <button type="button" className="btn-danger btn-danger-muted pressable" disabled={saving} onClick={() => void deleteCurrent()}>
                {saving ? '处理中' : '确认删除'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {outfitId && store.outfitId === outfitId && (
        <OutfitAiRenderSheet
          open={renderOpen}
          outfitId={store.outfitId}
          onSubmitted={() => showCanvasToast('已开始后台生图', 2200)}
          onClose={() => setRenderOpen(false)}
        />
      )}
    </div>
  )
}

interface OutfitRenderEntry {
  id: string
  mode: 'flatlay' | 'model'
  scene_preset?: string | null
  scene_label?: string | null
  used_portrait?: boolean
  status: string
  is_featured: boolean
  error_message?: string | null
  image_urls?: { thumb?: string; medium?: string; large?: string } | null
}

function OutfitAiRenderSheet({
  open,
  outfitId,
  onSubmitted,
  onClose,
}: {
  open: boolean
  outfitId: string
  onSubmitted?: () => void
  onClose: () => void
}) {
  const jobsById = useAiJobStore((s) => s.jobsById)
  const outfitRenderJobs = useMemo(
    () =>
      Object.values(jobsById)
        .filter((j) => j.job_type === 'outfit_ai_render' && j.target_id === outfitId)
        .sort((a, b) => (Date.parse(b.created_at || '') || 0) - (Date.parse(a.created_at || '') || 0)),
    [jobsById, outfitId],
  )
  const activeRenderJobs = useMemo(
    () => outfitRenderJobs.filter((j) => isJobActive(j.status)),
    [outfitRenderJobs],
  )
  const primaryActiveJob = activeRenderJobs[0] || null

  const rendersQuery = useQuery({
    queryKey: ['outfit-renders', outfitId],
    queryFn: () => outfitsApi.listAiRenders(outfitId),
    enabled: Boolean(outfitId),
    refetchInterval: (query) => {
      if (!open) return false
      const list = (query.state.data?.renders || []) as OutfitRenderEntry[]
      const pending = list.filter((r) => r.status === 'queued' || r.status === 'processing')
      const hasActiveJob = Object.values(useAiJobStore.getState().jobsById).some(
        (j) => j.job_type === 'outfit_ai_render' && j.target_id === outfitId && isJobActive(j.status),
      )
      return pollInterval(query, pending.map((r) => r.id).join(',') || (hasActiveJob ? outfitId : ''), 2000)
    },
  })
  const renders = useMemo(
    () => filterVisibleRenders((rendersQuery.data?.renders || []) as OutfitRenderEntry[]),
    [rendersQuery.data?.renders],
  )
  const pendingRender = renders.find((r) => r.status === 'queued' || r.status === 'processing')
  const hasActiveRender = Boolean(primaryActiveJob) || Boolean(pendingRender)
  const hasStageContent = hasActiveRender || renders.length > 0

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      ariaLabelledBy="ai-render-sheet-title"
      sizing="auto"
      desktopMaxWidthClass={
        hasStageContent ? 'md:max-w-[860px] lg:max-w-[960px]' : 'md:max-w-[520px]'
      }
      zClassName="z-50"
    >
      {({ drag }) => (
        <OutfitAiRenderContent
          open={open}
          outfitId={outfitId}
          renders={renders}
          pendingRender={pendingRender}
          hasActiveRender={hasActiveRender}
          hasStageContent={hasStageContent}
          primaryActiveJob={primaryActiveJob}
          outfitRenderJobs={outfitRenderJobs}
          activeRenderJobs={activeRenderJobs}
          onSubmitted={onSubmitted}
          onClose={onClose}
          drag={drag}
        />
      )}
    </BottomSheet>
  )
}

function OutfitAiRenderContent({
  open,
  outfitId,
  renders,
  pendingRender,
  hasActiveRender,
  hasStageContent,
  primaryActiveJob,
  outfitRenderJobs,
  activeRenderJobs,
  onSubmitted,
  onClose,
  drag,
}: {
  open: boolean
  outfitId: string
  renders: OutfitRenderEntry[]
  pendingRender?: OutfitRenderEntry
  hasActiveRender: boolean
  hasStageContent: boolean
  primaryActiveJob: JobRecord | null
  outfitRenderJobs: JobRecord[]
  activeRenderJobs: JobRecord[]
  onSubmitted?: () => void
  onClose: () => void
  drag: SheetDragProps
}) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { data: me } = useMe()
  const dicts = useQuery({ queryKey: ['dictionaries'], queryFn: dictApi.dictionaries })
  const [mode, setMode] = useState<RenderMode>(() => readRenderModePref(me?.id) ?? 'flatlay')
  const touchedModeRef = useRef(false)
  const [presetByMode, setPresetByMode] = useState<Record<RenderMode, string>>({
    flatlay: 'auto',
    model: 'auto',
  })
  const [setAsCover, setSetAsCover] = useState(true)
  const [usePortrait, setUsePortrait] = useState<boolean>(() => readUsePortraitPref(me?.id) ?? false)
  const touchedPortraitRef = useRef(false)
  const mountedRef = useRef(true)
  const [submitting, setSubmitting] = useState(false)
  const [coverBusy, setCoverBusy] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [previewId, setPreviewId] = useState<string | null>(null)
  const prevJobsRef = useRef<Record<string, JobRecord>>({})

  const modePresets = useMemo(
    () => resolveRenderScenePresets(dicts.data, mode),
    [dicts.data, mode],
  )
  const activePresetKey = presetByMode[mode] || 'auto'
  const activePreset = useMemo(
    () => modePresets.find((p) => p.key === activePresetKey) || null,
    [modePresets, activePresetKey],
  )

  const profile = me?.profile
  const hasPortrait = Boolean(profile?.portrait_image_id && profile?.portrait_urls?.thumb)

  const trackJob = useAiJobStore((s) => s.trackJob)
  const dismissToast = useAiJobStore((s) => s.dismissToast)
  const setActiveRenderSheetOutfitId = useAiJobStore((s) => s.setActiveRenderSheetOutfitId)

  useEffect(() => {
    mountedRef.current = true
    if (open) {
      setActiveRenderSheetOutfitId(outfitId)
    } else if (useAiJobStore.getState().activeRenderSheetOutfitId === outfitId) {
      setActiveRenderSheetOutfitId(null)
    }
    return () => {
      mountedRef.current = false
      if (useAiJobStore.getState().activeRenderSheetOutfitId === outfitId) {
        setActiveRenderSheetOutfitId(null)
      }
    }
  }, [open, outfitId, setActiveRenderSheetOutfitId])

  useEffect(() => {
    setPreviewId(null)
    setConfirmDeleteId(null)
    setError('')
  }, [outfitId])

  const canRender = useCanvasStore((s) => canRenderOutfit(s, outfitId))
  const running = submitting || hasActiveRender

  // 沿用该账号上次的平铺/上身模式选择；若本机尚无记录，则回退参考最近一次渲染记录
  useEffect(() => {
    if (touchedModeRef.current) return
    const saved = readRenderModePref(me?.id)
    setMode(resolveInitialRenderMode(saved, renders))
  }, [me?.id, renders])

  function handleSelectMode(next: RenderMode) {
    touchedModeRef.current = true
    setMode(next)
    writeRenderModePref(me?.id, next)
  }

  // 沿用该账号上次的肖像开关状态；若本机尚无记录，则回退参考最近一次上身图记录
  useEffect(() => {
    if (touchedPortraitRef.current) return
    const saved = readUsePortraitPref(me?.id)
    setUsePortrait(resolveInitialUsePortrait(saved, renders))
  }, [me?.id, renders])

  function handleTogglePortrait(next: boolean) {
    touchedPortraitRef.current = true
    setUsePortrait(next)
    writeUsePortraitPref(me?.id, next)
  }

  async function invalidateCoverQueries() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['outfit-renders', outfitId] }),
      qc.invalidateQueries({ queryKey: ['outfits'] }),
      qc.invalidateQueries({ queryKey: ['calendar'] }),
      qc.invalidateQueries({ queryKey: ['wear-suggestions'] }),
      qc.invalidateQueries({ queryKey: ['item'] }),
    ])
  }

  useEffect(() => {
    const prev = prevJobsRef.current
    for (const j of outfitRenderJobs) {
      if (prev[j.id] && !isJobActive(j.status)) {
        dismissToast(j.id)
        void invalidateCoverQueries()
        if (j.status === 'failed' || j.status === 'timeout') {
          setError(j.error_message || 'AI 效果图生成失败，请检查生图配置或稍后重试')
        } else if (j.status === 'succeeded') {
          const rid = j.result && typeof j.result.render_id === 'string' ? j.result.render_id : null
          if (rid) {
            setPreviewId(rid)
            setConfirmDeleteId(null)
          }
        }
      }
    }
    const nextPrev: Record<string, JobRecord> = {}
    for (const j of activeRenderJobs) nextPrev[j.id] = j
    prevJobsRef.current = nextPrev
  }, [outfitRenderJobs, activeRenderJobs, outfitId, qc, dismissToast])

  async function triggerRender() {
    if (running || !canRenderOutfit(useCanvasStore.getState(), outfitId)) return
    setSubmitting(true)
    setError('')
    setPreviewId(null)
    setConfirmDeleteId(null)
    let closed = false
    try {
      writeRenderModePref(me?.id, mode)
      const effectiveUsePortrait = mode === 'model' ? hasPortrait && usePortrait : false
      if (mode === 'model' && hasPortrait) {
        writeUsePortraitPref(me?.id, usePortrait)
      }
      const res = await outfitsApi.createAiRender(outfitId, {
        mode,
        scene_preset: activePreset ? activePreset.key : undefined,
        set_as_cover: setAsCover,
        use_portrait: effectiveUsePortrait,
      })
      if (res.job_id) {
        trackJob(res.job_id, {
          job_type: 'outfit_ai_render',
          status: res.status === 'processing' ? 'processing' : 'queued',
          progress: 8,
          target_type: 'outfit',
          target_id: outfitId,
        })
      }
      void qc.invalidateQueries({ queryKey: ['outfit-renders', outfitId] })
      if (mountedRef.current) {
        closed = true
        onSubmitted?.()
        onClose()
      }
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message
      if (mountedRef.current) {
        setError(msg || '无法发起 AI 生图')
      }
    } finally {
      if (!closed && mountedRef.current) {
        setSubmitting(false)
      }
    }
  }

  async function applyCover(renderId: string | null) {
    if (coverBusy || deletingId) return
    setCoverBusy(true)
    setError('')
    try {
      await outfitsApi.setCoverMode(outfitId, renderId)
      await invalidateCoverQueries()
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message
      if (mountedRef.current) {
        setError(msg || '切换封面失败，请稍后重试')
      }
    } finally {
      if (mountedRef.current) {
        setCoverBusy(false)
      }
    }
  }

  async function confirmDeleteRender(renderId: string) {
    if (deletingId || coverBusy) return
    setDeletingId(renderId)
    setError('')
    const nextPreviewId = resolveNextPreviewIdAfterDelete(renders, renderId)
    try {
      await outfitsApi.deleteAiRender(outfitId, renderId)
      if (mountedRef.current) {
        setConfirmDeleteId(null)
        setPreviewId(nextPreviewId)
      }
      await invalidateCoverQueries()
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message
      if (mountedRef.current) {
        setError(msg || '删除 AI 效果图失败，请稍后重试')
      }
    } finally {
      if (mountedRef.current) {
        setDeletingId(null)
      }
    }
  }

  const explicitlySelected = previewId ? renders.find((r) => r.id === previewId) : undefined
  const showLiveStage =
    hasActiveRender &&
    (!explicitlySelected ||
      explicitlySelected.status === 'queued' ||
      explicitlySelected.status === 'processing')
  const previewRender = resolvePreviewRender(renders, previewId, showLiveStage)
  const activeMode: 'flatlay' | 'model' =
    (pendingRender?.mode === 'model' || pendingRender?.mode === 'flatlay' ? pendingRender.mode : mode)
  const previewIdx = previewRender ? renders.findIndex((r) => r.id === previewRender.id) : -1
  const activeStageRenderId = showLiveStage ? pendingRender?.id ?? null : previewRender?.id ?? null
  const prevRenderId = resolveAdjacentRenderId(renders, activeStageRenderId, -1)
  const nextRenderId = resolveAdjacentRenderId(renders, activeStageRenderId, 1)

  function stepRender(nextId: string | null) {
    if (!nextId) return
    setPreviewId(nextId)
    setConfirmDeleteId(null)
  }

  useEffect(() => {
    if (!open || renders.length < 2 || confirmDeleteId) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return
      const target = e.target as HTMLElement | null
      if (target) {
        if (target.isContentEditable) return
        if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return
        if (target instanceof HTMLInputElement && target.type !== 'checkbox') return
      }
      if (e.key === 'ArrowLeft') {
        const nextId = resolveAdjacentRenderId(renders, activeStageRenderId, -1)
        if (nextId) {
          e.preventDefault()
          stepRender(nextId)
        }
      } else if (e.key === 'ArrowRight') {
        const nextId = resolveAdjacentRenderId(renders, activeStageRenderId, 1)
        if (nextId) {
          e.preventDefault()
          stepRender(nextId)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, renders, activeStageRenderId, confirmDeleteId])

  return (
    <div className="flex-auto min-h-0 flex flex-col">
      <motion.header
        {...drag}
        className="px-4 pb-3 md:px-5 md:py-4 border-b-2 border-line-hard bg-elevated flex items-center justify-between gap-2 shrink-0 touch-none select-none"
      >
        <div className="min-w-0">
          <h2 id="ai-render-sheet-title" className="display-title text-h2 leading-tight">
            AI 搭配效果图
          </h2>
        </div>
        <button
          type="button"
          className="btn-icon min-w-[36px] min-h-[36px] shrink-0"
          aria-label="关闭"
          onClick={onClose}
        >
          <X size={17} strokeWidth={2.2} />
        </button>
      </motion.header>

      <div
        className={
          hasStageContent
            ? 'flex-auto min-h-0 overflow-y-auto overscroll-contain px-4 py-4 pb-[max(24px,env(safe-area-inset-bottom))] space-y-4 md:p-0 md:space-y-0 md:h-[min(calc(86dvh-64px),740px)] md:overflow-hidden md:flex md:flex-row'
            : 'flex-auto min-h-0 overflow-y-auto overscroll-contain px-4 py-4 pb-[max(24px,env(safe-area-inset-bottom))] md:px-5 md:py-5 space-y-4'
        }
      >
        <div
          className={
            hasStageContent
              ? 'space-y-4 md:space-y-0 md:w-[300px] lg:w-[348px] md:shrink-0 md:flex md:flex-col md:gap-4 md:overflow-y-auto overscroll-contain md:border-r-2 md:border-line-hard md:bg-elevated md:p-5'
              : 'space-y-4'
          }
        >
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="效果图模式">
            <button
              type="button"
              aria-pressed={mode === 'flatlay'}
              className={`chip min-h-[44px] px-3 text-body-sm font-extrabold ${mode === 'flatlay' ? 'chip-violet-on' : ''}`}
              onClick={() => handleSelectMode('flatlay')}
            >
              AI 平铺大片
            </button>
            <button
              type="button"
              aria-pressed={mode === 'model'}
              className={`chip min-h-[44px] px-3 text-body-sm font-extrabold ${mode === 'model' ? 'chip-violet-on' : ''}`}
              onClick={() => handleSelectMode('model')}
            >
              AI 上身效果
            </button>
          </div>

          {mode === 'model' &&
            (hasPortrait ? (
              <label className="flex items-center justify-between gap-3 text-caption font-semibold text-fg-secondary cursor-pointer">
                使用我的个人肖像
                <input
                  type="checkbox"
                  role="switch"
                  className="settings-switch" data-tone="violet"
                  checked={usePortrait}
                  onChange={(e) => handleTogglePortrait(e.target.checked)}
                />
              </label>
            ) : (
              <div className="flex items-center justify-between gap-2 text-caption font-semibold text-fg-secondary">
                <span>想用本人照片上身？</span>
                <button
                  type="button"
                  className="btn-text text-caption text-accent-violet shrink-0"
                  onClick={() => {
                    onClose()
                    navigate('/me?edit=profile')
                  }}
                >
                  去「我的」上传 →
                </button>
              </div>
            ))}

          <label className="flex items-center justify-between gap-3 text-caption font-semibold text-fg-secondary cursor-pointer">
            生成完成后自动设为画册展示封面
            <input
              type="checkbox"
              role="switch"
              className="settings-switch" data-tone="violet"
              checked={setAsCover}
              onChange={(e) => setSetAsCover(e.target.checked)}
            />
          </label>

          <div className="space-y-2">
            <div className="label">场景氛围</div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="快捷场景预设">
              <button
                type="button"
                aria-pressed={!activePreset}
                className={`chip min-h-[30px] px-2.5 text-caption ${!activePreset ? 'chip-violet-on' : ''}`}
                onClick={() => {
                  setPresetByMode((prev) => ({ ...prev, [mode]: 'auto' }))
                }}
              >
                智能匹配
              </button>
              {modePresets.map((preset) => {
                const selected = activePreset?.key === preset.key
                return (
                  <button
                    key={preset.key}
                    type="button"
                    aria-pressed={selected}
                    className={`chip min-h-[30px] px-2.5 text-caption ${selected ? 'chip-violet-on' : ''}`}
                    onClick={() =>
                      setPresetByMode((prev) => ({
                        ...prev,
                        [mode]: selected ? 'auto' : preset.key,
                      }))
                    }
                  >
                    {preset.label_zh}
                  </button>
                )
              })}
            </div>
          </div>

          <div className={hasStageContent ? 'space-y-2 md:mt-auto md:pt-4 md:border-t md:border-line' : 'space-y-2'}>
            {me?.settings?.ai_enabled === false && (
              <p className="text-caption text-fg-secondary">
                云端 AI 已关闭，可在「我的」中开启。
              </p>
            )}
            <button
              type="button"
              className="btn-violet w-full"
              disabled={!canRender || running || me?.settings?.ai_enabled === false}
              onClick={() => void triggerRender()}
            >
              {running ? <AiSpinner size={15} /> : <Sparkles size={15} strokeWidth={2.2} />}
              {!canRender ? '请先保存画布修改再生成' : submitting
                ? '提交渲染任务...'
                : running
                  ? 'AI渲染中'
                  : '生成 AI 效果图'}
            </button>

            {error && (
              <p role="alert" className="text-danger text-caption font-bold">
                {error}
              </p>
            )}
          </div>
        </div>

        {(hasStageContent || showLiveStage || previewRender?.image_urls?.large) && (
          <div className="rounded-xl border-2 border-line-hard bg-elevated overflow-hidden shadow-hard-sm md:rounded-none md:border-0 md:shadow-none md:bg-base md:flex-1 md:min-w-0 md:min-h-0 md:flex md:flex-col">
            <div className="md:flex-1 md:min-h-0 md:bg-grid-mat md:px-3 md:py-4 lg:px-4 md:flex md:items-center md:justify-center md:gap-2.5">
              {renders.length > 1 && (
                <button
                  type="button"
                  className="hidden md:inline-flex btn-icon min-w-[36px] min-h-[36px] shrink-0 disabled:opacity-35 disabled:cursor-not-allowed"
                  aria-label="上一张效果图"
                  disabled={!prevRenderId}
                  onClick={() => stepRender(prevRenderId)}
                >
                  <ChevronLeft size={18} strokeWidth={2.2} />
                </button>
              )}

              <div className="ai-render-stage-viewport w-full md:flex-1 md:min-w-0 md:h-full md:flex md:items-center md:justify-center">
                <div className="ai-render-stage-frame w-full md:rounded-xl md:border-2 md:border-line-hard md:shadow-hard-sm md:overflow-hidden md:bg-elevated">
                  {showLiveStage ? (
                    <AiRenderPreviewStage
                      borderless
                      mode={activeMode}
                      usedPortrait={
                        pendingRender
                          ? Boolean(pendingRender.used_portrait)
                          : activeMode === 'model' && hasPortrait && usePortrait
                      }
                      progress={primaryActiveJob?.progress}
                      status={primaryActiveJob?.status || pendingRender?.status}
                      queuePosition={primaryActiveJob?.queue_position}
                      startedAt={primaryActiveJob?.started_at || primaryActiveJob?.created_at}
                    />
                  ) : previewRender?.image_urls?.large ? (
                    <div className="relative w-full h-full">
                      <ItemThumb
                        src={previewRender.image_urls.large || previewRender.image_urls.medium}
                        alt="AI 搭配效果图"
                        className="aspect-[3/4] w-full h-full"
                        borderless
                        fit="cover"
                      />
                      {renders.length > 1 && previewIdx >= 0 && (
                        <span className="absolute top-2.5 left-2.5 z-10 px-2 py-0.5 rounded-md bg-[#0b0c0f]/75 text-[#f6f7f2] font-mono text-[10px] font-bold tabular">
                          {previewIdx + 1} / {renders.length}
                        </span>
                      )}
                      {previewRender.is_featured && (
                        <span className="absolute top-2.5 right-2.5 z-10 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-accent-violet text-accent-violet-ink border border-[#0b0c0f] shadow-hard-sm text-[11px] font-extrabold">
                          <Check size={12} strokeWidth={3} aria-hidden="true" />
                          当前封面
                        </span>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>

              {renders.length > 1 && (
                <button
                  type="button"
                  className="hidden md:inline-flex btn-icon min-w-[36px] min-h-[36px] shrink-0 disabled:opacity-35 disabled:cursor-not-allowed"
                  aria-label="下一张效果图"
                  disabled={!nextRenderId}
                  onClick={() => stepRender(nextRenderId)}
                >
                  <ChevronRight size={18} strokeWidth={2.2} />
                </button>
              )}
            </div>

            {renders.length > 1 && (
              <div className="bg-sunken border-t border-line px-3 md:px-4 py-2 shrink-0">
                <div className="overflow-x-auto no-scrollbar -mx-3 px-3 md:-mx-4 md:px-4">
                  <div
                    role="listbox"
                    aria-label="已生成效果图切换"
                    className="flex items-center gap-2.5 w-max md:mx-auto py-1.5"
                  >
                    {renders.map((r, idx) => {
                      const isSelected = activeStageRenderId === r.id
                      const isPendingTile = r.status === 'queued' || r.status === 'processing'
                      return (
                        <button
                          key={r.id}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          aria-label={`查看第 ${idx + 1} 张效果图${r.is_featured ? '（当前封面）' : ''}`}
                          onClick={() => {
                            setPreviewId(r.id)
                            setConfirmDeleteId(null)
                          }}
                          className={`relative w-[58px] shrink-0 rounded-lg overflow-hidden text-left transition-all ${
                            isSelected
                              ? 'border-2 border-accent-violet shadow-[2px_2px_0_var(--accent-violet)] -translate-y-0.5 opacity-100'
                              : 'border-[1.5px] border-line-strong opacity-60 hover:opacity-95'
                          }`}
                        >
                          <ItemThumb
                            src={r.image_urls?.thumb}
                            alt=""
                            className="aspect-[3/4]"
                            borderless
                            fit="cover"
                          />
                          {r.is_featured && (
                            <span className="absolute bottom-1 right-1 z-10 inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-accent-violet text-accent-violet-ink border border-[#0b0c0f] text-[8px] font-extrabold leading-none">
                              <Check size={8} strokeWidth={3} aria-hidden="true" />
                              封面
                            </span>
                          )}
                          {isPendingTile && (
                            <AiImageScanOverlay
                              compact
                              label={r.status === 'queued' ? '排队中' : '渲染中'}
                              progress={primaryActiveJob?.progress}
                              tone="violet"
                            />
                          )}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}

            {!showLiveStage && previewRender?.image_urls?.large && (
              confirmDeleteId === previewRender.id ? (
                <div
                  role="alert"
                  className="shrink-0 px-3 md:px-4 py-2.5 border-t-2 border-line-hard bg-[color-mix(in_srgb,var(--semantic-danger)_10%,var(--bg-elevated))] flex items-center justify-between gap-2 min-h-[62px]"
                >
                  <span className="text-caption font-bold text-danger leading-snug">
                    {previewRender.is_featured
                      ? '删除后将恢复拼贴封面，确认？'
                      : '确认删除这张效果图？无法恢复'}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      className="btn-ghost min-h-[36px] px-3 text-caption"
                      disabled={Boolean(deletingId)}
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      className="btn-danger pressable min-h-[36px] px-3 text-caption"
                      disabled={Boolean(deletingId)}
                      onClick={() => void confirmDeleteRender(previewRender.id)}
                    >
                      {deletingId === previewRender.id ? '删除中...' : '确认删除'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="shrink-0 p-2.5 md:px-4 border-t-2 border-line-hard bg-elevated flex items-center gap-2 min-h-[62px]">
                  {previewRender.is_featured ? (
                    <button
                      type="button"
                      className="btn-ghost flex-1 min-h-[42px] px-3.5 text-body-sm"
                      disabled={coverBusy || Boolean(deletingId)}
                      onClick={() => void applyCover(null)}
                    >
                      <RotateCcw size={15} strokeWidth={2.2} className="text-fg-secondary shrink-0" aria-hidden="true" />
                      {coverBusy ? '切换中...' : '恢复拼贴封面'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-tone="violet"
                      className="btn-ghost flex-1 min-h-[42px] px-3.5 text-body-sm"
                      disabled={coverBusy || Boolean(deletingId)}
                      onClick={() => void applyCover(previewRender.id)}
                    >
                      <Check size={15} strokeWidth={2.5} className="text-accent-violet shrink-0" aria-hidden="true" />
                      {coverBusy ? '切换中...' : '设为画册封面'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-ghost shrink-0 min-h-[42px] px-3.5 text-body-sm text-fg-secondary hover:text-danger hover:border-danger"
                    aria-label="删除当前效果图"
                    disabled={coverBusy || Boolean(deletingId)}
                    onClick={() => setConfirmDeleteId(previewRender.id)}
                  >
                    <Trash2 size={15} strokeWidth={2.2} aria-hidden="true" />
                    删除
                  </button>
                </div>
              )
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v))
}
