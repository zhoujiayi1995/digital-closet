import { pollInterval } from '../../lib/jobPolling'
import { wearForDate } from '../../lib/closetDate'
import { useClosetDay } from '../../hooks/useClosetDay'
import { matchesItem } from '../../lib/pickerPages'
import { extractApiError } from '../../lib/apiError'
import { usePickerItems } from '../../hooks/usePickerItems'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { addDays, format } from 'date-fns'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  Lock,
  LockOpen,
  Palette,
  RefreshCw,
  Save,
  Shuffle,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react'
import { dictApi, meApi, outfitsApi, stylingApi, wearApi, weatherApi } from '../../api'
import { useMe } from '../../hooks/useMe'
import { isJobActive, useAiJobStore } from '../../stores/aiJobStore'
import { AiSpinner, AiStylingLoadingStage } from '../../components/ui/AiLoading'
import { EmptyState, ItemThumb, SegmentedTabs, Skeleton } from '../../components/ui/primitives'
import { CityPickerModal } from '../../components/settings/CityPickerModal'
import { WeatherCard } from '../../components/weather/WeatherCard'
import { useCanvasStore } from '../../stores/canvasStore'
import { useThemeStore } from '../../stores/themeStore'
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  backdropUrl,
  composeOutfitLayout,
  getBackdropInfo,
  selectBackdropForOutfit,
  type PlacedLayoutLayer,
} from '../../lib/outfitLayout'
import { OutfitCollagePreview } from '../../components/outfit/OutfitCollagePreview'
import { SLOT_BY_KEY, isStylableItem, isUncategorized, type SlotDef } from '../../lib/slots'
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

const OCCASIONS = [
  { key: 'commute', label: '通勤' },
  { key: 'casual', label: '休闲' },
  { key: 'date', label: '约会' },
  { key: 'formal', label: '正式' },
  { key: 'sport', label: '运动' },
  { key: 'vacation', label: '度假' },
]

const OPTIONAL_SLOTS: SlotDef['key'][] = ['outer', 'shoes', 'bag', 'accessory']

export default function StylingPage() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const origin = location.state?.guideFrom
  const returnPath = origin === '/' || origin === '/wardrobe' ? origin : '/outfits'
  const mode = params.get('mode') === 'ai' || params.get('suggestion') ? 'ai' : 'mix'
  const focusItemId = params.get('item') || ''

  function switchMode(next: 'mix' | 'ai') {
    setParams((prev) => {
      const p = new URLSearchParams(prev)
      if (next === 'ai') p.set('mode', 'ai')
      else {
        p.delete('mode')
        p.delete('suggestion')
      }
      return p
    }, { replace: true, state: location.state })
  }

  return (
    <div className="px-4 pt-5">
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
            <h1 className="display-title whitespace-nowrap text-h1 max-[380px]:text-[18px] leading-tight">灵感<span className="max-[349px]:hidden">搭配</span></h1>
          </div>
        </div>
        <SegmentedTabs
          value={mode}
          onChange={switchMode}
          layoutId="styling-mode"
          options={[
            { key: 'mix', label: '快速试搭' },
            { key: 'ai', label: '搭配推荐' },
          ]}
        />
      </header>

      {mode === 'mix' ? (
        <MixRoulette focusItemId={focusItemId} />
      ) : (
        <AiStylingPanel focusItemId={focusItemId} onSwitchToMix={() => switchMode('mix')} />
      )}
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
  const [enabledExtras, setEnabledExtras] = useState<SlotDef['key'][]>(['outer', 'shoes'])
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
        const slot = (target.category?.slot || 'top') as SlotDef['key']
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

  const activeSlots: SlotDef['key'][] = useMemo(() => {
    const core: SlotDef['key'][] =
      bodyType === 'onepiece' ? ['onepiece'] : (['top', 'bottom'] as SlotDef['key'][])
    const ordered: SlotDef['key'][] = []
    if (enabledExtras.includes('outer') && (bySlot.outer?.length || 0) > 0) ordered.push('outer')
    for (const c of core) {
      if ((bySlot[c]?.length || 0) > 0) ordered.push(c)
    }
    for (const extra of ['shoes', 'bag', 'accessory'] as SlotDef['key'][]) {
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
      .filter(Boolean) as { slot: SlotDef['key']; item: WardrobeItem; idx: number; total: number }[]
  }, [activeSlots, bySlot, indices])

  function stepSlot(slot: SlotDef['key'], delta: number) {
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

  function toggleLock(slot: SlotDef['key']) {
    setLocked((prev) => ({ ...prev, [slot]: !prev[slot] }))
  }

  function toggleExtra(slot: SlotDef['key']) {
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

      {/* 实时拼贴舞台 */}
      <div className="sticker-card card-hero p-3">
        <div
          className="relative h-[clamp(190px,32dvh,320px)] w-full rounded-xl border-2 border-line-hard overflow-hidden"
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

          {/* The layout is computed for a 3:4 canvas; the backdrop alone fills the wider stage. */}
          <div className="relative h-full aspect-[3/4] mx-auto">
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
            {canSwap ? '随机换一套' : bodyType === 'onepiece' ? '换成上装和下装' : '换成连体装'}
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

      {/* 叠穿槽位开关 */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5 empty:hidden">
        {hasBoth && (
          <button
            type="button"
            className={`chip shrink-0 ${bodyType === 'onepiece' ? 'chip-violet-on' : ''}`}
            onClick={switchBody}
          >
            {bodyType === 'onepiece' ? '切上装和下装' : '切连体装'}
          </button>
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
              className={`p-2.5 rounded-xl bg-elevated border-2 transition-colors flex items-center gap-2.5 ${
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
                    className="flex items-center gap-2.5 min-w-0"
                  >
                    <ItemThumb src={item.image_urls?.thumb} alt={item.name} className="w-11 h-14 shrink-0" flat />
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
  )
}

const DISLIKE_REASONS = [
  { key: 'color_clash', label: '配色不搭' },
  { key: 'temperature_mismatch', label: '温度不对' },
  { key: 'occasion_mismatch', label: '场合不符' },
  { key: 'item_disliked', label: '不喜欢某件单品' },
]

function AiStylingPanel({
  focusItemId,
  onSwitchToMix,
}: {
  focusItemId: string
  onSwitchToMix: () => void
}) {
  const location = useLocation()
  const resultHeading = useRef<HTMLHeadingElement>(null)
  const form = useRef<HTMLDivElement>(null)
  const requested = useRef<string | null>(null)
  const [occasion, setOccasion] = useState('commute')
  const [dayOffset, setDayOffset] = useState<0 | 1>(0)
  const [styleHint, setStyleHint] = useState('')
  const [userNote, setUserNote] = useState('')
  const [mustIds, setMustIds] = useState<string[]>(focusItemId ? [focusItemId] : [])
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [savedOutfits, setSavedOutfits] = useState<Record<string, string>>({})
  const [savingOutfitId, setSavingOutfitId] = useState<string | null>(null)
  const [wearingOutfitId, setWearingOutfitId] = useState<string | null>(null)
  const [recordedIds, setRecordedIds] = useState<string[]>([])
  const [likedIds, setLikedIds] = useState<string[]>([])
  const [dislikedIds, setDislikedIds] = useState<string[]>([])
  const [dislikeOpenId, setDislikeOpenId] = useState<string | null>(null)
  const [dislikeReason, setDislikeReason] = useState('color_clash')
  const [dislikeItemId, setDislikeItemId] = useState<string>('')
  const [cityOpen, setCityOpen] = useState(false)

  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const add = useCanvasStore((s) => s.addLayer)
  const setMeta = useCanvasStore((s) => s.setMeta)
  const reset = useCanvasStore((s) => s.reset)
  const today = useClosetDay()
  const targetDate = format(addDays(new Date(`${today}T12:00:00`), dayOffset), 'yyyy-MM-dd')

  const jobsById = useAiJobStore((s) => s.jobsById)
  const trackJob = useAiJobStore((s) => s.trackJob)
  const lastSuggestionId = useAiJobStore((s) => s.lastSuggestionId)
  const setLastSuggestionId = useAiJobStore((s) => s.setLastSuggestionId)

  const activeStylingJob = useMemo(() => {
    const running = Object.values(jobsById)
      .filter((j) => j.job_type === 'ai_styling' && isJobActive(j.status))
      .sort((a, b) => (Date.parse(b.created_at || '') || 0) - (Date.parse(a.created_at || '') || 0))
    return running[0] || null
  }, [jobsById])

  const urlSuggestionId = params.get('suggestion') || null
  const suggestionId = urlSuggestionId || activeStylingJob?.target_id || lastSuggestionId

  const suggestionQuery = useQuery<{
    id: string
    status: string
    error_code?: string | null
    target_date: string
    context?: { occasion?: string }
    generation_mode: string
    model_name?: string
    warnings?: { code: string; message: string }[]
    outfits: {
      id: string
      adopted_outfit_id?: string | null
      title: string
      reason: string
      suggested_background?: string
      suggested_layers?: PlacedLayoutLayer[]
      items: {
        id: string
        name: string
        slot: string
        primary_color?: string | { key?: string | null } | null
        material?: string | null
        occasions?: string[]
        seasons?: string[]
        tags?: Array<{ id: string; name: string }>
        image_dimensions?: { w?: number; h?: number } | null
        image_urls?: { thumb?: string; medium?: string }
      }[]
    }[]
  }>({
    queryKey: ['styling-suggestion', suggestionId],
    queryFn: () => stylingApi.get(suggestionId!),
    enabled: Boolean(suggestionId),
    retry: false,
    refetchInterval: (query) => {
      const st = query.state.data?.status
      return pollInterval(query, st === 'pending' || st === 'processing' ? suggestionId! : '', 1800)
    },
  })

  const data = suggestionQuery.data?.status === 'succeeded' ? suggestionQuery.data : null
  const resultDate = data?.target_date || targetDate
  const isPlan = resultDate > today
  const dayLabel = resultDate === today ? '今天' : resultDate.slice(5).replace('-', '月') + '日'
  const isGenerating =
    submitting ||
    Boolean(activeStylingJob && activeStylingJob.target_id === suggestionId) ||
    suggestionQuery.data?.status === 'pending' ||
    suggestionQuery.data?.status === 'processing'
  const suggestionFailed = !isGenerating && suggestionQuery.data?.status === 'failed'

  useEffect(() => {
    if (!suggestionId) return
    if (suggestionQuery.isError) {
      const status = (suggestionQuery.error as { response?: { status?: number } })?.response?.status
      if (!status || ![400, 403, 404, 422].includes(status)) return
      if (lastSuggestionId === suggestionId) setLastSuggestionId(null)
      if (urlSuggestionId) {
        const next = new URLSearchParams(params)
        next.delete('suggestion')
        next.set('mode', 'ai')
        setParams(next, { replace: true, state: location.state })
      }
      setError('这条搭配方案已失效，请重新生成')
    } else if (suggestionQuery.data && lastSuggestionId !== suggestionId) {
      setLastSuggestionId(suggestionId)
    }
  }, [suggestionQuery.isError, suggestionQuery.error, suggestionQuery.data, suggestionId,
    lastSuggestionId, urlSuggestionId, params, setParams, location.state, setLastSuggestionId])

  const dicts = useQuery({ queryKey: ['dictionaries'], queryFn: dictApi.dictionaries })
  const styleTags = (dicts.data?.style_tags || []) as { key: string; name_zh: string }[]
  const { data: me } = useMe()
  const hasCity = me?.profile?.latitude != null && me?.profile?.longitude != null
  const weather = useQuery({
    queryKey: ['weather'],
    queryFn: weatherApi.current,
    retry: false,
    enabled: hasCity,
  })
  const activePool = usePickerItems(true, true)
  const [mustSearch, setMustSearch] = useState('')
  const rawItems = useMemo(() => (activePool.data?.items || []) as WardrobeItem[], [activePool.data])
  const items = useMemo(
    () => rawItems.filter((i) => i.status === 'active' && isStylableItem(i)),
    [rawItems],
  )
  const uncategorizedCount = useMemo(() => rawItems.filter(isUncategorized).length, [rawItems])
  const activeCount = items.length
  const caps = useQuery({ queryKey: ['ai-capabilities'], queryFn: dictApi.aiCapabilities })
  const cloud = Boolean(me?.settings.ai_enabled && caps.data?.styling_enabled)
  const minItems = caps.data?.styling_min_items ?? 8
  const needMore = Math.max(0, minItems - activeCount)

  // Only a freshly requested, visible result can complete the guide. A restored
  // suggestion or a failed job must not advance a new user's progress.
  useEffect(() => {
    if (!data?.outfits.length || requested.current !== suggestionId || isGenerating || !resultHeading.current) return
    requested.current = null
    resultHeading.current.focus({ preventScroll: true })
    resultHeading.current.scrollIntoView({ block: 'start' })
    if (me && !me.profile.onboarding_completed) {
      void meApi.patchProfile({ onboarding_completed: true })
        .then(() => qc.invalidateQueries({ queryKey: ['me'] }))
        .catch(() => setError('搭配已生成，入门进度未保存。可返回衣橱手动完成。'))
    }
  }, [data, suggestionId, isGenerating, me, qc])

  function toggleMust(id: string) {
    setMustIds((cur) => {
      if (cur.includes(id)) return cur.filter((x) => x !== id)
      if (cur.length >= 3) return [...cur.slice(1), id]
      return [...cur, id]
    })
  }

  async function generate(forceRefresh = false) {
    if (isGenerating) return
    setSubmitting(true)
    setError('')
    setSavedOutfits({})
    setRecordedIds([])
    setDislikeOpenId(null)
    try {
      const res = await stylingApi.suggest({
        target_date: targetDate,
        occasion,
        count: 3,
        style_hint: styleHint || undefined,
        user_note: cloud ? userNote.trim() || undefined : undefined,
        must_include_item_ids: mustIds.length ? mustIds : undefined,
        force_refresh: forceRefresh,
      })
      const sid = res.suggestion_id as string
      requested.current = sid
      setLastSuggestionId(sid)
      if (params.get('suggestion')) {
        setParams((prev) => {
          const p = new URLSearchParams(prev)
          p.set('suggestion', sid)
          return p
        }, { replace: true, state: location.state })
      }
      if (res.status !== 'succeeded' && res.job_id) {
        trackJob(res.job_id, {
          job_type: 'ai_styling',
          status: res.status === 'processing' ? 'processing' : 'queued',
          progress: 10,
          target_type: 'suggestion',
          target_id: sid,
          queue_position: res.queue_position ?? 0,
          estimated_wait_seconds: res.estimated_wait_seconds ?? 12,
        })
      }
      void qc.invalidateQueries({ queryKey: ['styling-suggestion', sid] })
    } catch (e: unknown) {
      const err = e as {
        response?: { data?: { error?: { message?: string; details?: { current?: number; required?: number } } } }
      }
      const d = err.response?.data?.error
      if (d?.details?.required) {
        setError(`再录入 ${(d.details.required || 8) - (d.details.current || 0)} 件单品即可解锁搭配推荐`)
      } else {
        setError(d?.message || '生成失败，请重试')
      }
    } finally {
      setSubmitting(false)
    }
  }

  async function submitDislike(outfitId: string) {
    await stylingApi.feedback({
      suggestion_outfit_id: outfitId,
      sentiment: 'dislike',
      reason_code: dislikeReason,
      disliked_item_id: dislikeReason === 'item_disliked' && dislikeItemId ? dislikeItemId : undefined,
    })
    setDislikedIds((prev) => (prev.includes(outfitId) ? prev : [...prev, outfitId]))
    setDislikeOpenId(null)
    setDislikeItemId('')
  }

  const w = weather.data

  return (
    <div className="space-y-4">
      {/* 天气上下文卡片 */}
      {hasCity && <WeatherCard
        variant="compact"
        data={w}
        cityName={me?.profile?.city_name}
        hasCity={hasCity}
        isLoading={hasCity && weather.isLoading}
        isFetching={weather.isFetching}
        isError={weather.isError}
        onRetry={() => void weather.refetch()}
        onOpenCityPicker={() => setCityOpen(true)}
      />}

      {suggestionQuery.isError && (
        <button type="button" className="btn-ghost" onClick={() => void suggestionQuery.refetch()}>
          方案加载失败，点击重试
        </button>
      )}
      {error && (
        <p role="alert" className="text-danger text-body-sm font-semibold">
          {error}
        </p>
      )}

      {/* 未满 8 件前置友好引导 */}
      {activePool.isError ? (
        <button className="btn-text" onClick={() => void activePool.refetch()}>衣橱加载失败，重试</button>
      ) : activePool.isLoading ? <Skeleton className="h-40" /> : needMore > 0 ? (
        <div className="sticker-card p-5 text-center space-y-4">
          <span className="sticker-badge sticker-badge-violet -rotate-2">{activeCount} / {minItems} 件</span>
          <h2 className="display-title text-h2">
            {uncategorizedCount > 0 && activeCount + uncategorizedCount >= minItems
              ? `还有 ${uncategorizedCount} 件没选部位，归类后即可推荐`
              : `再录 ${needMore} 件就能生成搭配方案`}
          </h2>
          <p className="text-body-sm text-fg-secondary">
            {uncategorizedCount > 0
              ? `衣橱里还有 ${uncategorizedCount} 件未选部位，选好部位后会计入搭配推荐。`
              : '先用上装和下装，或一件连体装快速试搭。'}
          </p>
          <div className="flex gap-2.5 pt-1">
            <button type="button" className="btn-primary flex-1" onClick={onSwitchToMix}>
              去快速试搭
            </button>
            <button type="button" className="btn-ghost flex-1" onClick={() => navigate('/wardrobe')}>
              {uncategorizedCount > 0 ? '去衣橱归类' : '去传衣服'}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div ref={form} className="sticker-card p-4 space-y-4 scroll-mt-4">
            <div className="flex items-center justify-between gap-2">
              <span className="label">日期 · DATE</span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  className={`chip min-h-[30px] px-2.5 text-caption ${dayOffset === 0 ? 'chip-on' : ''}`}
                  onClick={() => setDayOffset(0)}
                >
                  今天
                </button>
                <button
                  type="button"
                  className={`chip min-h-[30px] px-2.5 text-caption ${dayOffset === 1 ? 'chip-on' : ''}`}
                  onClick={() => setDayOffset(1)}
                >
                  明天
                </button>
              </div>
            </div>

            <div>
              <div className="label mb-2.5">场合 · OCCASION</div>
              <div className="flex flex-wrap gap-2">
                {OCCASIONS.map((o) => (
                  <button
                    key={o.key}
                    type="button"
                    aria-pressed={occasion === o.key}
                    className={`chip ${occasion === o.key ? 'chip-on' : ''}`}
                    onClick={() => setOccasion(o.key)}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>

            <details open={focusItemId ? true : undefined} className="space-y-3">
              <summary className="text-body-sm font-bold cursor-pointer py-1">
                {cloud ? '风格、必穿单品和文字需求' : '风格和必穿单品'}{mustIds.length ? ' · 已选 ' + mustIds.length + ' 件' : '（选填）'}
              </summary>
              {styleTags.length > 0 && (
                <div>
                  <div className="label mb-2">风格倾向（选填）</div>
                  <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                    {styleTags.map((s) => (
                      <button
                        key={s.key}
                        type="button"
                        className={`chip shrink-0 min-h-[30px] px-2.5 text-caption ${styleHint === s.key ? 'chip-violet-on' : ''}`}
                        onClick={() => setStyleHint((cur) => (cur === s.key ? '' : s.key))}
                      >
                        {s.name_zh}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {cloud && <div>
                <div className="label mb-1.5">一句话需求（选填）</div>
                <input
                  className="input py-2 text-body-sm"
                  maxLength={120}
                  placeholder="如：明天见客户不想太严肃，鞋子要好走路"
                  value={userNote}
                  onChange={(e) => setUserNote(e.target.value)}
                />
              </div>}

              {items.length > 0 && (
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="label">必穿单品（选填，最多 3 件）</span>
                    {mustIds.length > 0 && (
                      <button
                        type="button"
                        className="text-caption text-accent-fg font-bold"
                        onClick={() => setMustIds([])}
                      >
                        清空 ({mustIds.length})
                      </button>
                    )}
                  </div>
                  {items.length > 6 && <input type="search" aria-label="搜索必穿单品" className="input mb-2"
                    placeholder="搜索名称、品牌或品类" value={mustSearch} onChange={(e) => setMustSearch(e.target.value)} />}
                  {mustIds.length > 0 && <div className="text-caption mb-2">已选 {items.filter((i) => mustIds.includes(i.id)).map((i) => i.name).join('、')}</div>}
                  {!items.some((it) => matchesItem(it, mustSearch)) && <p className="text-caption">没有匹配的单品</p>}
                  <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                    {items.filter((it) => matchesItem(it, mustSearch)).map((it) => {
                      const on = mustIds.includes(it.id)
                      return (
                        <button
                          key={it.id}
                          type="button"
                          aria-label={it.name} aria-pressed={on}
                          onClick={() => toggleMust(it.id)}
                          className="w-14 shrink-0 text-left"
                        >
                          <div className={`relative rounded-sm ${on ? 'ring-2 ring-accent' : ''}`}>
                            <ItemThumb src={it.image_urls?.thumb} alt={it.name} className="aspect-[3/4]" flat />
                            {on && (
                              <span className="absolute top-1 right-1 w-4 h-4 rounded bg-accent text-[#0b0c0f] flex items-center justify-center">
                                <Check size={10} strokeWidth={3} />
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-fg-secondary truncate mt-1">{it.name}</div>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

            </details>
            {!hasCity && <button className="btn-text text-caption" onClick={() => setCityOpen(true)}>
              需要参考天气？设置城市
            </button>}
            <p className="text-caption text-fg-secondary">
              {!cloud
                ? '本地搭配，不会向第三方模型发送数据。'
                : '使用云端 AI 时，第三方模型会收到衣物描述、搭配偏好、城市及天气信息，不含照片。'}
            </p>
            <button
              type="button"
              className="btn-violet w-full"
              disabled={isGenerating}
              onClick={() => void generate(false)}
            >
              {isGenerating ? <AiSpinner size={16} /> : <Sparkles size={16} strokeWidth={2.2} />}
              {isGenerating ? '正在组合方案…' : '生成搭配方案'}
            </button>


          </div>

          {isGenerating && (
            <AiStylingLoadingStage
              progress={activeStylingJob?.progress}
              status={activeStylingJob?.status || suggestionQuery.data?.status}
              queuePosition={activeStylingJob?.queue_position}
              startedAt={activeStylingJob?.started_at || activeStylingJob?.created_at}
            />
          )}

          {suggestionFailed && (
            <div role="alert" className="sticker-card border-danger p-4 space-y-3">
              <div className="text-body-sm font-bold text-danger">本次搭配生成失败，请重试</div>
              <button
                type="button"
                className="btn-primary w-full min-h-[40px] text-body-sm"
                onClick={() => void generate(true)}
              >
                <RefreshCw size={14} strokeWidth={2.2} />
                重新生成
              </button>
            </div>
          )}

          {!isGenerating && data && (
            <h2 className="font-bold text-body-sm scroll-mt-6 outline-none" tabIndex={-1} ref={resultHeading}>
              {resultDate} · {OCCASIONS.find((o) => o.key === data.context?.occasion)?.label}搭配 · {data.outfits.length} 套
            </h2>
          )}
          {!isGenerating && data?.generation_mode === 'rule' && (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="sticker-badge sticker-badge-dark">基础规则推荐</span>
              <span className="text-caption text-fg-tertiary">按衣橱现有单品组合</span>
            </div>
          )}

          {!isGenerating && data?.generation_mode === 'model' && (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="sticker-badge sticker-badge-violet">AI 搭配 · {data.model_name || 'DeepSeek'}</span>
            </div>
          )}

          {!isGenerating && Boolean(data?.warnings?.length) && (
            <div className="px-3.5 py-2.5 rounded-xl bg-sunken border border-line-strong text-caption text-fg-secondary space-y-1">
              {(data?.warnings || []).map((warn) => (
                <div key={warn.code}>· {warn.message}</div>
              ))}
            </div>
          )}

          {!isGenerating && (
          <div className="space-y-4">
            {(data?.outfits || []).map((o) => {
              const savedId = savedOutfits[o.id] || o.adopted_outfit_id
              const fallbackLayoutInputs = o.items.map((it) => ({
                item_id: it.id,
                slot: it.slot,
                width: it.image_dimensions?.w,
                height: it.image_dimensions?.h,
                primary_color: it.primary_color,
                material: it.material,
                occasions: it.occasions,
                seasons: it.seasons,
                tags: it.tags,
              }))
              const resolvedBg = o.suggested_background || selectBackdropForOutfit(fallbackLayoutInputs, [occasion])
              const resolvedLayers =
                o.suggested_layers && o.suggested_layers.length > 0
                  ? o.suggested_layers
                  : composeOutfitLayout(fallbackLayoutInputs)

              return (
              <article key={o.id} className="sticker-card p-3.5 space-y-3">
                <div className="flex gap-3">
                  {/* 左侧 3:4 杂志排版拼贴预览 */}
                  <div className="w-[132px] shrink-0">
                    <OutfitCollagePreview
                      items={o.items}
                      background={resolvedBg}
                      layers={resolvedLayers}
                      occasions={[occasion]}
                    />
                  </div>

                  {/* 右侧标题、反馈、推荐理由与单品清单 */}
                  <div className="min-w-0 flex-1 flex flex-col gap-2">
                    <div className="flex items-start justify-between gap-1.5">
                      <h3 className="display-title text-h3 leading-snug">{o.title}</h3>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          aria-label="喜欢这套"
                          className={`btn-icon min-w-[30px] min-h-[30px] ${
                            likedIds.includes(o.id) ? 'border-accent text-accent-fg' : ''
                          }`}
                          onClick={() => {
                            if (!likedIds.includes(o.id)) setLikedIds([...likedIds, o.id])
                            void stylingApi.feedback({ suggestion_outfit_id: o.id, sentiment: 'like' })
                          }}
                        >
                          <ThumbsUp size={13} strokeWidth={2} />
                        </button>
                        <button
                          type="button"
                          aria-label="不喜欢这套"
                          className={`btn-icon min-w-[30px] min-h-[30px] ${
                            dislikedIds.includes(o.id) ? 'border-danger text-danger' : ''
                          }`}
                          onClick={() => {
                            setDislikeOpenId((cur) => (cur === o.id ? null : o.id))
                            setDislikeReason('color_clash')
                            setDislikeItemId(o.items[0]?.id || '')
                          }}
                        >
                          <ThumbsDown size={13} strokeWidth={2} />
                        </button>
                      </div>
                    </div>

                    <p className="text-caption text-fg-secondary leading-relaxed">{o.reason}</p>

                    <div className="flex flex-wrap gap-1.5 mt-auto pt-1">
                      {o.items.map((it) => (
                        <span
                          key={it.id}
                          className="inline-flex items-center gap-1 pr-2 pl-1 py-0.5 rounded-md bg-sunken border border-line text-[11px] font-semibold text-fg-secondary max-w-full"
                        >
                          <ItemThumb src={it.image_urls?.thumb} alt="" className="w-4 h-5 shrink-0" borderless />
                          <span className="truncate">{it.name}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {dislikeOpenId === o.id && (
                  <div className="p-3 rounded-xl bg-sunken border border-line-strong space-y-2.5">
                    <div className="text-caption font-bold">哪方面不满意？（将用于优化下次推荐）</div>
                    <div className="flex flex-wrap gap-1.5">
                      {DISLIKE_REASONS.map((r) => (
                        <button
                          key={r.key}
                          type="button"
                          className={`chip min-h-[28px] px-2.5 text-caption ${dislikeReason === r.key ? 'chip-on' : ''}`}
                          onClick={() => setDislikeReason(r.key)}
                        >
                          {r.label}
                        </button>
                      ))}
                    </div>
                    {dislikeReason === 'item_disliked' && (
                      <div className="flex flex-wrap gap-1.5">
                        {o.items.map((it) => (
                          <button
                            key={it.id}
                            type="button"
                            className={`chip min-h-[28px] px-2 text-caption ${dislikeItemId === it.id ? 'chip-violet-on' : ''}`}
                            onClick={() => setDislikeItemId(it.id)}
                          >
                            {it.name}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        className="btn-ghost min-h-[30px] px-3 text-caption"
                        onClick={() => setDislikeOpenId(null)}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className="btn-primary min-h-[30px] px-3 text-caption"
                        onClick={() => void submitDislike(o.id)}
                      >
                        提交反馈
                      </button>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2 pt-1">
                  <button
                    type="button"
                    className="btn-ghost min-h-[40px] px-2 text-caption"
                    onClick={() => {
                      reset()
                      setMeta({ name: o.title, occasions: [occasion], background: resolvedBg })
                      const itemMap = new Map(o.items.map((it) => [it.id, it]))
                      resolvedLayers.forEach((layer, i) => {
                        const it = itemMap.get(layer.item_id)
                        if (!it) return
                        add({
                          clientId: `${it.id}-${i}`,
                          item_id: it.id,
                          name: it.name,
                          slot: it.slot,
                          naturalWidth: it.image_dimensions?.w,
                          naturalHeight: it.image_dimensions?.h,
                          image: it.image_urls?.medium || it.image_urls?.thumb,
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
                    }}
                  >
                    推入画布
                  </button>
                  <button
                    type="button"
                    className="btn-ghost min-h-[40px] px-2 text-caption"
                    disabled={Boolean(savingOutfitId || savedId)}
                    onClick={() => {
                      setSavingOutfitId(o.id)
                      stylingApi
                        .adopt(data!.id, o.id, { action: 'save', name: o.title })
                        .then((created: { id: string }) => {
                          setSavedOutfits((prev) => ({ ...prev, [o.id]: created.id }))
                          void qc.invalidateQueries({ queryKey: ['styling-suggestion', data!.id] })
                          void qc.invalidateQueries({ queryKey: ['outfits'] })
                          void qc.invalidateQueries({ queryKey: ['wear-suggestions'] })
                        })
                        .catch(() => setError('保存搭配失败，请稍后重试'))
                        .finally(() => setSavingOutfitId(null))
                    }}
                  >
                    {savingOutfitId === o.id ? (
                      <>
                        <AiSpinner size={12} />
                        保存中
                      </>
                    ) : savedId ? (
                      '已保存 ✓'
                    ) : (
                      '存画册'
                    )}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost min-h-[40px] px-2 text-caption"
                    disabled={Boolean(wearingOutfitId) || recordedIds.includes(o.id)}
                    onClick={() => {
                      setWearingOutfitId(o.id)
                      wearApi
                        .create({
                          ...wearForDate(resultDate, today),
                          occasions: data?.context?.occasion ? [data.context.occasion] : [],
                          item_ids: o.items.map((i) => i.id),
                        })
                        .then(() => {
                          setRecordedIds((ids) => [...ids, o.id])
                        })
                        .catch((err) => setError(extractApiError(err, '记录失败，请重试')))
                        .finally(() => setWearingOutfitId(null))
                    }}
                  >
                    {wearingOutfitId === o.id ? (
                      <>
                        <AiSpinner size={12} />
                        记录中
                      </>
                    ) : recordedIds.includes(o.id) ? (
                      isPlan ? '已加入计划 ✓' : '已记录 ✓'
                    ) : (
                      isPlan ? '加入计划' : `${dayLabel}穿`
                    )}
                  </button>
                </div>

                {savedId && me?.settings.ai_enabled && caps.data?.outfit_ai_render_enabled && (
                  <button
                    type="button"
                    className="btn-violet w-full min-h-[38px] text-caption"
                    onClick={() => navigate(`/canvas?outfit=${savedId}&ai_render=1`)}
                  >
                    <ImageIcon size={14} strokeWidth={2.2} />
                    已保存 · 选择生成上身图或平铺图 →
                  </button>
                )}
              </article>
              )
            })}

            {data && !me?.settings.ai_enabled && caps.data?.styling_enabled && (
              <button className="btn-text text-caption w-full" onClick={() => navigate('/me')}>
                想用文字描述需求？去「我的」了解云端 AI
              </button>
            )}
            {data && data.outfits.length === 1 && data.generation_mode === 'rule' ? (
              <button type="button" className="btn-ghost w-full" onClick={() => form.current?.scrollIntoView()}>
                调整搭配条件
              </button>
            ) : data && (
              <button
                type="button"
                className="btn-ghost w-full"
                disabled={isGenerating}
                onClick={() => void generate(true)}
              >
                <RefreshCw size={15} strokeWidth={2} className={isGenerating ? 'animate-spin' : ''} />
                {isGenerating ? '正在换一批...' : '再换一批方案'}
              </button>
            )}
          </div>
          )}
        </>
      )}

      <CityPickerModal
        open={cityOpen}
        currentName={me?.profile?.city_name || undefined}
        onClose={() => setCityOpen(false)}
        onSaved={() => {
          void qc.invalidateQueries({ queryKey: ['me'] })
          void qc.invalidateQueries({ queryKey: ['weather'] })
          void qc.invalidateQueries({ queryKey: ['suitable'] })
        }}
      />
    </div>
  )
}
