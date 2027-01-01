import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Lock,
  LockOpen,
  Palette,
  Save,
  Shuffle,
} from 'lucide-react'
import { outfitsApi, wearApi } from '../../api'
import { useClosetDay } from '../../hooks/useClosetDay'
import { usePickerItems } from '../../hooks/usePickerItems'
import { EmptyState, ItemThumb, Skeleton } from '../../components/ui/primitives'
import { useCanvasStore } from '../../stores/canvasStore'
import { useThemeStore } from '../../stores/themeStore'
import { extractApiError } from '../../lib/apiError'
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  backdropUrl,
  composeOutfitLayout,
  getBackdropInfo,
  selectBackdropForOutfit,
} from '../../lib/outfitLayout'
import { SLOT_BY_KEY, isStylableItem, isUncategorized, type StylingSlotDef } from '../../lib/slots'
import { SPRING_CARD, SPRING_SNAPPY, SPRING_STAMP } from '../../lib/motion'

interface WardrobeItem {
  id: string
  name: string
  category?: { id: number; name_zh: string; slot: string }
  primary_color?: string | { key?: string | null } | null
  material?: string | null
  occasions?: string[]
  seasons?: string[]
  tags?: Array<{ id: string; name: string }>
  image_dimensions?: { w?: number; h?: number } | null
  image_urls?: { thumb?: string; medium?: string }
  status: string
}

const OPTIONAL_SLOTS: StylingSlotDef['key'][] = ['outer', 'shoes', 'bag', 'accessory']

export default function StylingPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const origin = location.state?.guideFrom
  const returnPath = origin === '/' || origin === '/wardrobe' ? origin : '/outfits'
  const focusItemId = params.get('item') || ''

  return (
    <div className="max-w-[var(--workspace-max-w)] mx-auto px-4 md:px-6 lg:px-8 pt-5 md:pt-7">
      <header className="flex items-center justify-between gap-2 mb-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            className="btn-icon min-w-[38px] min-h-[38px]"
            aria-label={returnPath === '/outfits' ? '返回搭配' : '返回衣橱引导'}
            onClick={() => navigate(returnPath, { replace: true })}
          >
            <ArrowLeft size={18} strokeWidth={2} />
          </button>
          <div className="min-w-0">
            <h1 className="display-title whitespace-nowrap text-h1 leading-tight">灵感试搭</h1>
          </div>
        </div>
      </header>

      <MixRoulette focusItemId={focusItemId} />
    </div>
  )
}

function MixRoulette({ focusItemId }: { focusItemId: string }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const addLayer = useCanvasStore((s) => s.addLayer)
  const setMeta = useCanvasStore((s) => s.setMeta)
  const resetCanvas = useCanvasStore((s) => s.reset)
  const today = useClosetDay()

  const wardrobe = usePickerItems(true, true)
  const rawItems = useMemo(() => (wardrobe.data?.items || []) as WardrobeItem[], [wardrobe.data])
  const allUsable = useMemo(
    () => rawItems.filter((i) => i.status === 'active' && isStylableItem(i)),
    [rawItems],
  )
  const uncategorizedCount = useMemo(() => rawItems.filter(isUncategorized).length, [rawItems])

  const bySlot = useMemo(() => {
    const map: Record<string, WardrobeItem[]> = {
      top: [],
      bottom: [],
      outer: [],
      onepiece: [],
      shoes: [],
      bag: [],
      accessory: [],
    }
    for (const item of allUsable) {
      const slot = item.category?.slot
      if (slot && map[slot]) map[slot].push(item)
    }
    return map
  }, [allUsable])

  const [bodyType, setBodyType] = useState<'separates' | 'onepiece'>('separates')
  const [enabledExtras, setEnabledExtras] = useState<StylingSlotDef['key'][]>(['outer', 'shoes'])
  const [indices, setIndices] = useState<Record<string, number>>({})
  const [locked, setLocked] = useState<Record<string, boolean>>({})
  const [directions, setDirections] = useState<Record<string, number>>({})
  const [shuffleTick, setShuffleTick] = useState(0)
  const [busy, setBusy] = useState<'save' | 'wear' | null>(null)
  const [notice, setNotice] = useState('')
  const initFocusDone = useRef<string | null>(null)

  // 从单品页「用它灵感试搭」进入时自动定位并锁定该单品
  useEffect(() => {
    if (!allUsable.length) return
    if (focusItemId && initFocusDone.current !== focusItemId) {
      const target = allUsable.find((i) => i.id === focusItemId)
      if (target) {
        initFocusDone.current = focusItemId
        const slot = (target.category?.slot || 'top') as StylingSlotDef['key']
        const list = bySlot[slot] || []
        const idx = Math.max(0, list.findIndex((i) => i.id === focusItemId))
        setIndices((prev) => ({ ...prev, [slot]: idx }))
        setLocked((prev) => ({ ...prev, [slot]: true }))
        if (slot === 'onepiece') {
          setBodyType('onepiece')
        } else if (OPTIONAL_SLOTS.includes(slot)) {
          setEnabledExtras((prev) => (prev.includes(slot) ? prev : [...prev, slot]))
        }
      }
    }
  }, [focusItemId, allUsable, bySlot])

  // 默认自动开启有单品的附加部位（如用户只有外套+上装+下装时，外套默认亮起）
  useEffect(() => {
    if (!allUsable.length) return
    if ((!bySlot.top.length || !bySlot.bottom.length) && bySlot.onepiece.length > 0) {
      setBodyType('onepiece')
    }
    const available = OPTIONAL_SLOTS.filter((s) => (bySlot[s]?.length || 0) > 0)
    setEnabledExtras((prev) => {
      const kept = prev.filter((s) => available.includes(s))
      if (kept.length) return kept
      return available.slice(0, 2)
    })
  }, [allUsable.length, bySlot])

  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(''), 3200)
    return () => window.clearTimeout(t)
  }, [notice])

  const activeSlots: StylingSlotDef['key'][] = useMemo(() => {
    const core: StylingSlotDef['key'][] =
      bodyType === 'onepiece' ? ['onepiece'] : (['top', 'bottom'] as StylingSlotDef['key'][])
    const ordered: StylingSlotDef['key'][] = []
    if (enabledExtras.includes('outer') && (bySlot.outer?.length || 0) > 0) ordered.push('outer')
    for (const c of core) {
      if ((bySlot[c]?.length || 0) > 0) ordered.push(c)
    }
    for (const extra of ['shoes', 'bag', 'accessory'] as StylingSlotDef['key'][]) {
      if (enabledExtras.includes(extra) && (bySlot[extra]?.length || 0) > 0) ordered.push(extra)
    }
    return ordered
  }, [bodyType, enabledExtras, bySlot])

  const currentItems = useMemo(() => {
    return activeSlots
      .map((slot) => {
        const list = bySlot[slot] || []
        if (!list.length) return null
        const idx = ((indices[slot] || 0) % list.length + list.length) % list.length
        return { slot, item: list[idx], idx, total: list.length }
      })
      .filter(Boolean) as { slot: StylingSlotDef['key']; item: WardrobeItem; idx: number; total: number }[]
  }, [activeSlots, bySlot, indices])

  function stepSlot(slot: StylingSlotDef['key'], delta: number) {
    const list = bySlot[slot] || []
    if (list.length <= 1) return
    setDirections((d) => ({ ...d, [slot]: delta }))
    setIndices((prev) => {
      const cur = prev[slot] || 0
      return { ...prev, [slot]: (cur + delta + list.length) % list.length }
    })
  }

  const canSwap = activeSlots.some((slot) => !locked[slot] && bySlot[slot].length > 1)
  const hasBoth = Boolean(bySlot.top.length && bySlot.bottom.length && bySlot.onepiece.length)
  const canSwitch = hasBoth && !activeSlots.some((slot) => locked[slot] && !OPTIONAL_SLOTS.includes(slot))
  const switchBody = () => setBodyType(bodyType === 'onepiece' ? 'separates' : 'onepiece')

  function shuffleAll() {
    setShuffleTick((t) => t + 1)
    setIndices((prev) => {
      const next = { ...prev }
      for (const slot of activeSlots) {
        if (locked[slot]) continue
        const list = bySlot[slot] || []
        if (list.length <= 1) continue
        const cur = (prev[slot] || 0) % list.length
        let pick = Math.floor(Math.random() * list.length)
        if (pick === cur) pick = (cur + 1) % list.length
        next[slot] = pick
      }
      return next
    })
  }

  function toggleLock(slot: StylingSlotDef['key']) {
    setLocked((prev) => ({ ...prev, [slot]: !prev[slot] }))
  }

  function toggleExtra(slot: StylingSlotDef['key']) {
    setEnabledExtras((prev) => (prev.includes(slot) ? prev.filter((x) => x !== slot) : [...prev, slot]))
  }

  const mixLayoutInputs = useMemo(
    () =>
      currentItems.map(({ slot, item }) => ({
        item_id: item.id,
        slot,
        width: item.image_dimensions?.w,
        height: item.image_dimensions?.h,
        primary_color: item.primary_color,
        material: item.material,
        occasions: item.occasions,
        seasons: item.seasons,
        tags: item.tags,
      })),
    [currentItems],
  )

  const effectiveTheme = useThemeStore((s) => s.effectiveTheme)
  const mixBg = useMemo(
    () => selectBackdropForOutfit(mixLayoutInputs, undefined, undefined, effectiveTheme),
    [mixLayoutInputs, effectiveTheme],
  )
  const mixBgInfo = getBackdropInfo(mixBg, effectiveTheme)
  const mixGarmentShadow =
    mixBgInfo.tone === 'dark'
      ? 'drop-shadow(0 0 1px rgba(255, 255, 255, 0.24)) drop-shadow(0 8px 18px rgba(0, 0, 0, 0.65))'
      : 'drop-shadow(1px 3px 4px rgba(14, 16, 22, 0.20)) drop-shadow(4px 8px 12px rgba(14, 16, 22, 0.14))'
  const mixPlaced = useMemo(() => composeOutfitLayout(mixLayoutInputs), [mixLayoutInputs])
  const mixItemById = useMemo(
    () => new Map(currentItems.map(({ slot, item }) => [item.id, { slot, item }])),
    [currentItems],
  )

  function pushToCanvas() {
    if (!currentItems.length) return
    resetCanvas()
    setMeta({ name: '', background: mixBg })
    mixPlaced.forEach((layer, i) => {
      const entry = mixItemById.get(layer.item_id)
      if (!entry) return
      addLayer({
        clientId: `${entry.item.id}-${Date.now()}-${i}`,
        item_id: entry.item.id,
        name: entry.item.name,
        slot: entry.slot,
        naturalWidth: entry.item.image_dimensions?.w,
        naturalHeight: entry.item.image_dimensions?.h,
        image: entry.item.image_urls?.medium || entry.item.image_urls?.thumb,
        z_index: layer.z_index,
        pos_x: layer.pos_x,
        pos_y: layer.pos_y,
        width: layer.width,
        height: layer.height,
        rotation: layer.rotation,
        flip_h: layer.flip_h,
      })
    })
    navigate('/canvas')
  }

  async function saveDirect() {
    if (!currentItems.length || busy) return
    setBusy('save')
    try {
      await outfitsApi.create({
        canvas_background: mixBg,
        layers: mixPlaced,
      })
      await qc.invalidateQueries({ queryKey: ['outfits'] })
      await qc.invalidateQueries({ queryKey: ['outfit-next-default-name'] })
      await qc.invalidateQueries({ queryKey: ['wear-suggestions'] })
      setNotice('已保存到搭配画册')
    } finally {
      setBusy(null)
    }
  }

  async function wearDirect() {
    if (!currentItems.length || busy) return
    setBusy('wear')
    try {
      await wearApi.create({
        worn_date: today,
        log_type: 'actual',
        item_ids: currentItems.map((x) => x.item.id),
      })
      setNotice(`已记入今日穿搭（${currentItems.length} 件）`)
    } catch (err) {
      setNotice(extractApiError(err, '记录失败，请重试'))
    } finally {
      setBusy(null)
    }
  }

  if (wardrobe.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-[260px] w-full rounded-xl" />
        <Skeleton className="h-12 w-full rounded-xl" />
        <Skeleton className="h-20 w-full rounded-xl" />
      </div>
    )
  }

  if (wardrobe.isError) return <button className="btn-text" onClick={() => void wardrobe.refetch()}>衣橱加载失败，重试</button>
  if (!allUsable.length) {
    return uncategorizedCount > 0 ? (
      <EmptyState
        title={`还有 ${uncategorizedCount} 件单品还没选部位`}
        body="先去衣橱选好部位，就可以开始快速试搭。"
        action="去衣橱归类 →"
        onAction={() => navigate('/wardrobe')}
      />
    ) : (
      <EmptyState
        title="衣橱里还没有单品"
        body="上传一件连体装，或一件上装和一件下装，就能快速试搭。"
        action="去传第一件衣服 →"
        onAction={() => navigate('/wardrobe')}
      />
    )
  }

  const lockedCount = activeSlots.filter((s) => locked[s]).length

  return (
    <div className="space-y-4">
      {notice && (
        <motion.div
          role="status"
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          className="px-3.5 py-2.5 rounded-xl bg-accent text-[#0b0c0f] border-2 border-[#0b0c0f] shadow-hard-sm text-body-sm font-bold flex items-center justify-between gap-2"
        >
          <span>{notice}</span>
          {notice.includes('画册') && <button type="button" className="text-caption underline" onClick={() => navigate('/outfits')}>
            去画册看 →
          </button>}
        </motion.div>
      )}

      {/* 宽屏左右双栏试搭台 */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-5 md:gap-6 items-start">
        <div className="md:col-span-5 md:sticky md:top-6 space-y-3.5 min-w-0">
          {/* 实时拼贴舞台 */}
          <div className="sticker-card card-hero p-3">
            <div
              className="relative flex items-center justify-center [container-type:size] h-[clamp(190px,32dvh,320px)] md:h-[clamp(360px,54dvh,520px)] w-full rounded-xl border-2 border-line-hard overflow-hidden"
              style={{ backgroundColor: mixBgInfo.fallbackHex }}
            >
              <img
                src={backdropUrl(mixBg)}
                alt=""
                aria-hidden
                className="absolute inset-0 w-full h-full object-cover pointer-events-none"
              />
              <div className="absolute top-2.5 left-2.5 z-20 flex items-center gap-1.5">
                <span className="sticker-badge sticker-badge-dark">MIX STAGE · {currentItems.length} PCS</span>
                {lockedCount > 0 && (
                  <motion.span
                    key={lockedCount}
                    initial={{ scale: 0.75, rotate: -6 }}
                    animate={{ scale: 1, rotate: -2 }}
                    transition={SPRING_STAMP}
                    className="sticker-badge sticker-badge-acid"
                  >
                    <Lock size={10} strokeWidth={2.5} />
                    锁定 {lockedCount}
                  </motion.span>
                )}
              </div>

              {/* Fit the 3:4 layout inside both stage dimensions, even in a tall, narrow column. */}
              <div className="relative w-[min(100%,75cqh)] aspect-[3/4]">
                <AnimatePresence mode="popLayout">
                  {mixPlaced.map((layer, idx) => {
                    const entry = mixItemById.get(layer.item_id)
                    if (!entry) return null
                    const { slot, item } = entry
                    // Position by the top-left corner: framer-motion owns `transform`, so centring there is lost.
                    const leftPct = ((layer.pos_x - layer.width / 2) / CANVAS_WIDTH) * 100
                    const topPct = ((layer.pos_y - layer.height / 2) / CANVAS_HEIGHT) * 100
                    const widthPct = (layer.width / CANVAS_WIDTH) * 100
                    const heightPct = (layer.height / CANVAS_HEIGHT) * 100
                    return (
                      <motion.div
                        key={`${slot}-${item.id}-${shuffleTick}`}
                        initial={{ opacity: 0, scale: 0.88, y: 10 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.88, y: -10 }}
                        transition={{ ...SPRING_CARD, delay: idx * 0.03 }}
                        style={{
                          position: 'absolute',
                          left: `${leftPct}%`,
                          top: `${topPct}%`,
                          width: `${widthPct}%`,
                          height: `${heightPct}%`,
                          rotate: layer.rotation,
                          zIndex: layer.z_index,
                        }}
                        className="pointer-events-none flex items-center justify-center"
                      >
                        {item.image_urls?.medium || item.image_urls?.thumb ? (
                          <img
                            src={item.image_urls?.medium || item.image_urls?.thumb}
                            alt={item.name}
                            className="w-full h-full object-contain"
                            style={{ filter: mixGarmentShadow }}
                          />
                        ) : null}
                      </motion.div>
                    )
                  })}
                </AnimatePresence>
              </div>
            </div>

            {/* 洗牌按钮 */}
            <div className="mt-3 flex gap-2">
              {canSwap || (canSwitch && !lockedCount) ? <motion.button
                type="button"
                whileTap={{ x: 2, y: 2 }}
                transition={SPRING_SNAPPY}
                onClick={canSwap ? shuffleAll : switchBody}
                className="btn-primary flex-1"
              >
                <motion.span
                  key={shuffleTick}
                  initial={{ rotate: -180 }}
                  animate={{ rotate: 0 }}
                  transition={SPRING_SNAPPY}
                  className="inline-flex"
                >
                  <Shuffle size={17} strokeWidth={2.5} />
                </motion.span>
                {canSwap ? '随机换一套' : bodyType === 'onepiece' ? '改搭上下装' : '改搭连体装'}
              </motion.button> : lockedCount ? (
                <p className="text-caption py-2">先解锁想换的单品，或到衣橱添加同类衣物。</p>
              ) : (
                <button type="button" className="btn-ghost w-full text-caption" onClick={() => navigate('/wardrobe')}>
                  {bodyType === 'onepiece' ? '再加一件连体装，试试换搭' : '再加一件上装或下装，试试换搭'}
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <button type="button" className="btn-ghost px-2 text-body-sm" onClick={pushToCanvas}>
              <Palette size={15} strokeWidth={2.2} className="text-accent-fg" />
              进画布
            </button>
            <button
              type="button"
              className="btn-ghost px-2 text-body-sm"
              disabled={busy === 'save'}
              onClick={() => void saveDirect()}
            >
              <Save size={15} strokeWidth={2} />
              {busy === 'save' ? '保存中' : '存画册'}
            </button>
            <button
              type="button"
              className="btn-ghost px-2 text-body-sm"
              disabled={busy === 'wear'}
              onClick={() => void wearDirect()}
            >
              <Check size={15} strokeWidth={2.3} className="text-accent-fg" />
              {busy === 'wear' ? '记录中' : '今天穿'}
            </button>
          </div>
        </div>

        <div className="md:col-span-7 space-y-3.5 min-w-0">
          {/* 叠穿槽位开关 */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar md:flex-wrap pb-0.5 empty:hidden">
            {hasBoth && (
              <div
                role="group"
                aria-label="搭配版型"
                className="inline-flex shrink-0 items-center p-0.5 min-h-[36px] rounded-[var(--radius-md)] bg-sunken border-[1.5px] border-line-strong"
              >
                {(
                  [
                    { key: 'separates', label: '上下装' },
                    { key: 'onepiece', label: '连体装' },
                  ] as const
                ).map((opt) => {
                  const active = bodyType === opt.key
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setBodyType(opt.key)}
                      className={`min-h-[30px] px-2.5 rounded-[calc(var(--radius-md)-3px)] text-body-sm whitespace-nowrap transition-colors border ${
                        active
                          ? 'bg-accent-violet text-accent-violet-ink border-[#0b0c0f] font-extrabold shadow-[1.5px_1.5px_0_#000000]'
                          : 'text-fg-secondary border-transparent font-semibold hover:text-fg'
                      }`}
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>
            )}
            {OPTIONAL_SLOTS.map((slot) => {
              const count = bySlot[slot]?.length || 0
              if (!count) return null
              const on = enabledExtras.includes(slot)
              return (
                <button
                  key={slot}
                  type="button"
                  className={`chip shrink-0 ${on ? 'chip-on' : ''}`}
                  onClick={() => toggleExtra(slot)}
                >
                  {on ? '✓ ' : '+ '}
                  {SLOT_BY_KEY[slot].short}
                </button>
              )
            })}
          </div>

          {/* 部位轮盘行 */}
          <div className="space-y-2.5">
            {currentItems.map(({ slot, item, idx, total }) => {
              const isLocked = Boolean(locked[slot])
              const dir = directions[slot] || 1
              return (
                <div
                  key={slot}
                  className={`p-2.5 md:p-3 rounded-xl bg-elevated border-2 transition-colors flex items-center gap-2.5 md:gap-3 ${
                    isLocked ? 'border-accent shadow-[2px_2px_0_var(--accent)]' : 'border-line-hard shadow-hard-sm'
                  }`}
                >
                  <button
                    type="button"
                    aria-label={`上一件${SLOT_BY_KEY[slot].label}`}
                    disabled={total <= 1 || isLocked}
                    onClick={() => stepSlot(slot, -1)}
                    className="btn-icon min-w-[36px] min-h-[36px] shrink-0 disabled:opacity-30"
                  >
                    <ChevronLeft size={18} strokeWidth={2.2} />
                  </button>

                  <div className="flex-1 min-w-0 overflow-hidden">
                    <AnimatePresence mode="wait" initial={false}>
                      <motion.div
                        key={item.id}
                        initial={{ opacity: 0, x: dir * 24 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: dir * -24 }}
                        transition={SPRING_CARD}
                        className="flex items-center gap-2.5 md:gap-3 min-w-0"
                      >
                        <ItemThumb src={item.image_urls?.thumb} alt={item.name} className="w-11 h-14 md:w-14 md:h-[72px] shrink-0" flat />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-sunken text-fg-secondary">
                              {SLOT_BY_KEY[slot].short}
                            </span>
                            <span className="font-mono text-[10px] text-fg-tertiary tabular">
                              {idx + 1}/{total}
                            </span>
                          </div>
                          <div className="text-body-sm font-bold truncate mt-1">{item.name}</div>
                        </div>
                      </motion.div>
                    </AnimatePresence>
                  </div>

                  <button
                    type="button"
                    aria-label={`下一件${SLOT_BY_KEY[slot].label}`}
                    disabled={total <= 1 || isLocked}
                    onClick={() => stepSlot(slot, 1)}
                    className="btn-icon min-w-[36px] min-h-[36px] shrink-0 disabled:opacity-30"
                  >
                    <ChevronRight size={18} strokeWidth={2.2} />
                  </button>

                  <motion.button
                    type="button"
                    aria-label={isLocked ? `解锁${SLOT_BY_KEY[slot].label}` : `锁定${SLOT_BY_KEY[slot].label}`}
                    aria-pressed={isLocked}
                    whileTap={{ scale: 0.88 }}
                    animate={isLocked ? { scale: [1, 1.15, 1] } : { scale: 1 }}
                    transition={SPRING_STAMP}
                    onClick={() => toggleLock(slot)}
                    className={`min-w-[38px] min-h-[38px] rounded-lg border-[1.5px] flex items-center justify-center shrink-0 transition-colors ${
                      isLocked
                        ? 'bg-accent text-[#0b0c0f] border-[#0b0c0f]'
                        : 'bg-sunken text-fg-tertiary border-line-strong hover:text-fg'
                    }`}
                  >
                    {isLocked ? <Lock size={15} strokeWidth={2.4} /> : <LockOpen size={15} strokeWidth={1.8} />}
                  </motion.button>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
