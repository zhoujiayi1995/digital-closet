import { useClosetDay } from '../../hooks/useClosetDay'
import { StarterGuide } from '../../components/wardrobe/StarterGuide'
import { UploadCloudDialog, useWardrobeUpload } from '../../components/wardrobe/UploadCloudDialog'
import { starterProgress } from '../../lib/starterKit'
import { extractApiError } from '../../lib/apiError'
import { format } from 'date-fns'
import { zhCN } from 'date-fns/locale'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Check, Palette, Pencil, Shuffle, Trash2 } from 'lucide-react'
import { motion } from 'framer-motion'
import { itemsApi, statsApi, wearApi, weatherApi } from '../../api'
import { useMe } from '../../hooks/useMe'
import { useViewportMode } from '../../hooks/useViewportMode'
import { isJobActive, useAiJobStore } from '../../stores/aiJobStore'
import { useThemeStore } from '../../stores/themeStore'
import { AiSpinner } from '../../components/ui/AiLoading'
import { ItemThumb, MarqueeTicker } from '../../components/ui/primitives'
import {
  SavedOutfitsShelfSkeleton,
  StarterGuideSkeleton,
  TodayPickSkeleton,
} from '../../components/home/HomeSkeletons'
import { CityPickerModal } from '../../components/settings/CityPickerModal'
import { WeatherCard } from '../../components/weather/WeatherCard'
import { TodayPickCard } from '../../components/wear/TodayPickCard'
import { WearLogEditorSheet, type WearLogEditorDraft } from '../../components/wear/WearLogEditorSheet'
import { syncAfterCityChange } from '../../lib/city'
import { WEATHER_STALE_MS, shouldPrefetchTodayPick, todayPickQueryOptions } from '../../lib/homeQuery'
import { SPRING_SNAPPY } from '../../lib/motion'
import { resolveThemedCoverUrl, type ThemedCoverUrls } from '../../lib/outfitLayout'
import { formatTempRange } from '../../lib/temperature'

interface LogItemBrief {
  id: string
  name: string
  slot?: string
  thumb_url?: string
}

interface WearLogBrief {
  id: string
  log_type: string
  outfit_name?: string
  cover_url?: string
  cover_urls?: ThemedCoverUrls | null
  item_count?: number
  items?: LogItemBrief[]
}

interface QuickOutfit {
  id: string
  name: string
  cover_url?: string
  cover_urls?: ThemedCoverUrls | null
  cover_is_ai?: boolean
  cover_ai_mode?: string | null
  wear_count?: number
  item_count?: number
}

export default function HomePage() {
  const { data: me } = useMe()
  const { isDesktop } = useViewportMode()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const effectiveTheme = useThemeStore((s) => s.effectiveTheme)
  const hasCity = me?.profile?.latitude != null && me?.profile?.longitude != null
  const weather = useQuery({
    queryKey: ['weather'],
    queryFn: weatherApi.current,
    retry: false,
    enabled: hasCity,
    staleTime: WEATHER_STALE_MS,
  })
  const today = useClosetDay()
  const suggestions = useQuery({ queryKey: ['wear-suggestions', today], queryFn: () => wearApi.suggestions(today) })
  const shouldPrefetchPick = shouldPrefetchTodayPick(me)
  useEffect(() => {
    if (!shouldPrefetchPick) return
    void qc.prefetchQuery(todayPickQueryOptions(today, undefined))
  }, [qc, shouldPrefetchPick, today])

  const w = hasCity ? weather.data : undefined
  const hadCachedSuggestionsRef = useRef(Boolean(suggestions.data))
  const hadCachedWeatherRef = useRef(Boolean(w))
  const advice = w?.advice
  const warmth = advice?.warmth_range
  const weatherFilter = useMemo(
    () =>
      warmth
        ? {
            warmth_min: warmth.min,
            warmth_max: warmth.max,
            avoid_suede: advice?.avoid_suede,
          }
        : null,
    [warmth, advice?.avoid_suede],
  )

  const [cityOpen, setCityOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [editorDraft, setEditorDraft] = useState<WearLogEditorDraft | null>(null)
  const goWardrobe = useCallback(() => navigate('/wardrobe'), [navigate])
  const uploadPicker = useWardrobeUpload({ onStarted: goWardrobe, onNote: setNotice })
  const guideEnabled = Boolean(me && !me.profile.onboarding_completed)
  const facets = useQuery({ queryKey: ['item-facets'], queryFn: itemsApi.facets, enabled: guideEnabled })
  const stats = useQuery({ queryKey: ['stats'], queryFn: statsApi.overview, enabled: guideEnabled })
  const starter = starterProgress(facets.data?.categories || [], Boolean(stats.data?.cost?.total_wears), facets.data?.recommendation_min)
  const guideLoading = guideEnabled && (facets.isLoading || stats.isLoading)
  const showIntro = guideEnabled && Boolean(facets.data && stats.data)
  const introActive = showIntro || guideLoading

  const todayActual = (suggestions.data?.today_actual || []) as WearLogBrief[]
  const plannedToday = suggestions.data?.planned_today as WearLogBrief | null | undefined
  const [showPick, setShowPick] = useState(false)
  // Once today is decided, the recommendation steps back instead of competing with it.
  const todayDecided = todayActual.length > 0 || Boolean(plannedToday)
  const expectedSavedOutfits = me?.stats_summary?.total_outfits ?? 0
  const showOutfitsSkeleton = !introActive && suggestions.isLoading && expectedSavedOutfits > 0

  const outfitPool = useMemo(() => {
    const frequent = (suggestions.data?.frequent_outfits || []) as QuickOutfit[]
    const recent = (suggestions.data?.recent_outfits || []) as QuickOutfit[]
    const map = new Map<string, QuickOutfit>()
    for (const o of [...frequent, ...recent]) {
      if (!map.has(o.id)) map.set(o.id, o)
    }
    return [...map.values()]
  }, [suggestions.data])

  const jobsById = useAiJobStore((s) => s.jobsById)
  const renderingOutfitIds = useMemo(() => {
    const ids = new Set<string>()
    for (const j of Object.values(jobsById)) {
      if (j.job_type === 'outfit_ai_render' && isJobActive(j.status) && j.target_id) {
        ids.add(j.target_id)
      }
    }
    return ids
  }, [jobsById])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 3200)
    return () => window.clearTimeout(timer)
  }, [notice])

  async function syncAfterWear(msg: string) {
    setNotice(msg)
    setShowPick(false)
  }

  function openLogEditor(log: WearLogBrief) {
    setEditorDraft({
      mode: 'edit',
      wornDate: today,
      logType: log.log_type === 'planned' ? 'planned' : 'actual',
      logId: log.id,
      outfitName: log.outfit_name,
      initialItems: (log.items || []).map((it) => ({
        id: it.id,
        name: it.name,
        slot: it.slot,
        thumb_url: it.thumb_url,
      })),
    })
  }

  async function recordOutfit(o: QuickOutfit) {
    setBusyId(o.id)
    try {
      await wearApi.create({ worn_date: today, log_type: 'actual', outfit_id: o.id })
      await syncAfterWear(`今天穿这套：${o.name}`)
    } catch (err: unknown) {
      const code = (err as { response?: { data?: { error?: { code?: string } } } })?.response?.data?.error?.code
      setNotice(code === 'DUPLICATE_WEAR_LOG' ? `今天已记录过「${o.name}」` : '记录失败，请重试')
    } finally {
      setBusyId(null)
    }
  }

  async function deleteLog(logId: string) {
    setBusyId(logId)
    try {
      await wearApi.remove(logId)
      await syncAfterWear('已移除该条今日穿搭')
    } catch {
      setNotice('删除失败，请重试')
    } finally {
      setBusyId(null)
    }
  }

  const hour = new Date().getHours()
  const greet = hour < 11 ? '早安' : hour < 18 ? '午安' : '晚安'

  const marqueeItems = w
    ? [
        `${w.location?.name || 'LOCAL'} ${formatTempRange(w.today?.apparent_temp_min, w.today?.apparent_temp_max, '°C')}`,
        w.today?.temperature_band_text || '',
        w.advice?.headline || '',
        w.current?.weather_text || '',
        'OOTD READY',
      ]
    : hasCity && weather.isLoading
      ? [`${me?.profile?.city_name || 'LOCAL'} WEATHER SYNCING`, 'OOTD STUDIO', 'MIX & MATCH', 'STREET COLLAGE']
      : ['OOTD STUDIO', 'MIX & MATCH', 'STREET COLLAGE', 'STYLE FIRST']

  const showWeatherCard = hasCity || (!introActive && todayDecided && !showPick)
  const weatherCardNode = showWeatherCard ? (
    <WeatherCard
      expandable
      data={w}
      cityName={me?.profile?.city_name}
      hasCity={hasCity}
      isLoading={hasCity && weather.isLoading}
      isFetching={hasCity && weather.isFetching}
      isError={hasCity && weather.isError}
      onRetry={() => void weather.refetch()}
      onOpenCityPicker={() => setCityOpen(true)}
    />
  ) : null

  return (
    <div className="max-w-[var(--workspace-max-w)] mx-auto md:px-6 lg:px-8 pt-5 md:pt-7 space-y-5">
      {/* 顶部问候 + （移动端）紧凑潮流天气头卡 */}
      <div className="px-4 md:px-0 space-y-3">
        <header className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="display-title text-h1 md:text-display truncate">
              {greet}，{me?.profile?.nickname || '造型师'}
            </h1>
          </div>
          <span className="sticker-badge sticker-badge-dark shrink-0">
            {format(new Date(`${today}T12:00:00`), 'MM.dd EEE', { locale: zhCN })}
          </span>
        </header>

        {!isDesktop && weatherCardNode}
      </div>

      {/* 流动潮标跑马灯 */}
      {!introActive && (
        <motion.div
          key={w ? 'marquee-weather' : 'marquee-base'}
          initial={w && !hadCachedWeatherRef.current ? { opacity: 0.35 } : false}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          className="md:rounded-xl md:overflow-hidden md:border-x-2 md:border-line-hard"
        >
          <MarqueeTicker items={marqueeItems} />
        </motion.div>
      )}

      <div className="px-4 md:px-0 space-y-5">
        {notice && (
          <motion.div
            role="status"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            className="px-3.5 py-2.5 rounded-xl bg-accent text-[#0b0c0f] border-2 border-[#0b0c0f] shadow-hard-sm text-body-sm font-bold flex items-center justify-between gap-2"
          >
            <span className="truncate">{notice}</span>
          </motion.div>
        )}

        <input {...uploadPicker.inputProps} />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
          {/* 主栏：今日计划 / 今日 OOTD / 核心推荐 */}
          <div className="lg:col-span-7 space-y-5 min-w-0">
            {/* 今日计划提醒 */}
            {plannedToday && (
              <motion.div
                initial={hadCachedSuggestionsRef.current ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                className="sticker-card p-3.5 border-accent-violet flex items-center justify-between gap-3"
              >
                <button
                  type="button"
                  aria-label={`编辑 ${logTitle(plannedToday)}`}
                  disabled={busyId === plannedToday.id}
                  onClick={() => openLogEditor(plannedToday)}
                  className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                >
                  <LogThumbs log={plannedToday} />
                  <div className="min-w-0">
                    <span className="sticker-badge sticker-badge-violet mb-1">PLANNED</span>
                    <div className="text-body-sm font-bold truncate">{logTitle(plannedToday)}</div>
                  </div>
                </button>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    className="btn-primary min-h-[34px] px-3 text-caption"
                    disabled={busyId === plannedToday.id}
                    onClick={async () => {
                      setBusyId(plannedToday.id)
                      try {
                        await wearApi.confirm(plannedToday.id)
                        await syncAfterWear('已确认今日穿搭')
                      } catch (err) {
                        setNotice(extractApiError(err, '确认失败，请重试'))
                      } finally {
                        setBusyId(null)
                      }
                    }}
                  >
                    穿了
                  </button>
                  <button
                    type="button"
                    aria-label="编辑今日计划"
                    className="btn-icon min-w-[34px] min-h-[34px]"
                    disabled={busyId === plannedToday.id}
                    onClick={() => openLogEditor(plannedToday)}
                  >
                    <Pencil size={14} strokeWidth={2} />
                  </button>
                  <button
                    type="button"
                    aria-label="删除今日计划"
                    className="btn-icon min-w-[34px] min-h-[34px] text-fg-tertiary hover:text-danger"
                    disabled={busyId === plannedToday.id}
                    onClick={() => void deleteLog(plannedToday.id)}
                  >
                    <Trash2 size={14} strokeWidth={2} />
                  </button>
                </div>
              </motion.div>
            )}

            {/* 今日已穿视觉套装卡 */}
            {todayActual.length > 0 && (
              <motion.section
                initial={hadCachedSuggestionsRef.current ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                className="space-y-2.5"
              >
                <div className="flex items-center gap-2">
                  <h2 className="display-title text-h2">今日 OOTD</h2>
                  <span className="sticker-badge sticker-badge-acid">{todayActual.length} 套</span>
                </div>

                {todayActual.map((log) => (
                  <div key={log.id} data-tone="ink" className="sticker-card card-flat p-3 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      aria-label={`编辑 ${logTitle(log)}`}
                      disabled={busyId === log.id}
                      onClick={() => openLogEditor(log)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      <LogThumbs log={log} />
                      <div className="min-w-0">
                        <div className="text-body-sm font-bold truncate">{logTitle(log)}</div>
                        <div className="text-micro text-fg-tertiary mt-0.5">
                          {log.items?.length ? `${log.items.length} 件单品 · 点击改单品` : '已记入今日'}
                        </div>
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        aria-label="编辑今日穿搭"
                        disabled={busyId === log.id}
                        onClick={() => openLogEditor(log)}
                        className="btn-icon min-w-[36px] min-h-[36px] shrink-0"
                      >
                        <Pencil size={15} strokeWidth={2} />
                      </button>
                      <button
                        type="button"
                        aria-label="删除今日记录"
                        disabled={busyId === log.id}
                        onClick={() => void deleteLog(log.id)}
                        className="btn-icon min-w-[36px] min-h-[36px] shrink-0 text-fg-tertiary hover:text-danger"
                      >
                        <Trash2 size={15} strokeWidth={2} />
                      </button>
                    </div>
                  </div>
                ))}
              </motion.section>
            )}

            {/* 核心主角：今天穿哪套？ */}
            <section className="space-y-3.5">
              {(!introActive || (showIntro && (starter.total > 0 || todayDecided))) && (
                <div className="flex items-center justify-between gap-2">
                  <h2 className="display-title text-h2">
                    {showIntro ? (todayDecided ? '继续探索' : '从今天开始') : '今天穿哪套？'}
                  </h2>
                </div>
              )}

              <div className="space-y-3.5">
                {suggestions.isLoading || guideLoading ? (
                  guideEnabled ? <StarterGuideSkeleton /> : <TodayPickSkeleton />
                ) : showIntro ? (
                  <motion.div
                    initial={hadCachedSuggestionsRef.current ? false : { opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  >
                    <StarterGuide
                      progress={starter}
                      showRecordedLook={!todayActual.length}
                      pending={facets.data?.pending_count}
                      onRecorded={syncAfterWear}
                      onUpload={uploadPicker.openPicker}
                    />
                  </motion.div>
                ) : todayDecided && !showPick ? (
                  <motion.button
                    type="button"
                    initial={hadCachedSuggestionsRef.current ? false : { opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                    className="btn-ghost w-full min-h-[44px] text-body-sm"
                    onClick={() => setShowPick(true)}
                  >
                    {todayActual.length > 0 ? '再看看今天的推荐' : '不想穿计划的？看看今天的推荐'}
                  </motion.button>
                ) : (
                  <TodayPickCard
                    date={today}
                    onAdopted={syncAfterWear}
                    onCustomize={({ items, occasions }) =>
                      setEditorDraft({
                        mode: 'customize',
                        wornDate: today,
                        logType: 'actual',
                        occasions,
                        initialItems: items,
                      })
                    }
                    onSetCity={() => setCityOpen(true)}
                  />
                )}

                {showIntro && todayDecided && !hasCity && (
                  <button className="btn-text w-full text-caption" onClick={() => setCityOpen(true)}>
                    需要参考天气？设置城市
                  </button>
                )}

                {/* Secondary entries stay outlined so "wear this" is the only solid button on screen. */}
                {!introActive && (
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      data-tone="lime"
                      className="btn-ghost w-full min-h-[48px] text-body-sm"
                      onClick={() => navigate('/canvas')}
                    >
                      <Palette size={16} strokeWidth={2.3} className="text-accent-fg" />
                      自由画布
                    </button>
                    <button
                      type="button"
                      data-tone="violet"
                      className="btn-ghost w-full min-h-[48px] text-body-sm"
                      onClick={() => navigate('/styling')}
                    >
                      <Shuffle size={16} strokeWidth={2.3} className="text-accent-violet" />
                      灵感试搭
                    </button>
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* 右副栏：宽屏天气卡 + 存过的搭配精品画册 */}
          {(isDesktop || showOutfitsSkeleton || outfitPool.length > 0) && (
            <div className="lg:col-span-5 lg:sticky lg:top-6 space-y-5 min-w-0">
              {isDesktop && weatherCardNode}

              {showOutfitsSkeleton ? (
                <SavedOutfitsShelfSkeleton count={Math.min(3, expectedSavedOutfits)} />
              ) : outfitPool.length > 0 ? (
                <section className="space-y-3">
                  <div className="flex items-center justify-between gap-2 pt-1 lg:pt-0">
                    <h3 className="display-title text-h3">存过的搭配</h3>
                    <button
                      type="button"
                      className="hidden md:inline-flex btn-text text-caption"
                      onClick={() => navigate('/outfits')}
                    >
                      查看全部 →
                    </button>
                  </div>
                  <motion.div
                    initial={hadCachedSuggestionsRef.current ? false : { opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                    className="flex gap-3 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 md:mx-0 md:px-0 md:grid md:grid-cols-3 lg:grid-cols-2 md:overflow-visible"
                  >
                    {(isDesktop ? outfitPool.slice(0, 4) : outfitPool).map((o, idx) => (
                      <motion.div
                        key={o.id}
                        whileTap={{ scale: 0.97 }}
                        transition={SPRING_SNAPPY}
                        onClick={() => navigate(`/canvas?outfit=${o.id}`)}
                        data-tone="ink"
                        className="w-[152px] md:w-full shrink-0 sticker-card card-flat overflow-hidden cursor-pointer flex flex-col"
                      >
                        <div className="relative p-2 pb-0">
                          <ItemThumb
                            src={resolveThemedCoverUrl(o, effectiveTheme)}
                            alt={o.name}
                            className="aspect-[3/4]"
                            flat
                            fit="cover"
                            priority={idx < 3}
                          />
                          {renderingOutfitIds.has(o.id) ? (
                            <span className="absolute top-3.5 right-3.5 z-10 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-accent-violet text-accent-violet-ink font-mono text-[9px] font-bold border border-[#0b0c0f]">
                              <AiSpinner size={9} />
                              AI 渲染中
                            </span>
                          ) : o.cover_is_ai ? (
                            <span className="absolute top-3.5 right-3.5 z-10 px-1.5 py-0.5 rounded-md bg-accent-violet text-accent-violet-ink font-mono text-[9px] font-bold">
                              AI
                            </span>
                          ) : null}
                        </div>
                        <div className="p-2.5 flex flex-col gap-2">
                          <div className="text-body-sm font-bold truncate">{o.name}</div>
                          <button
                            type="button"
                            disabled={busyId === o.id}
                            onClick={(e) => {
                              e.stopPropagation()
                              void recordOutfit(o)
                            }}
                            className="btn-ghost min-h-[36px] px-2 text-caption w-full"
                          >
                            <Check size={13} strokeWidth={2.5} className="text-accent-fg" />
                            {busyId === o.id ? '记录中' : '穿这套'}
                          </button>
                        </div>
                      </motion.div>
                    ))}
                  </motion.div>
                </section>
              ) : null}
            </div>
          )}
        </div>
      </div>

      <WearLogEditorSheet
        draft={editorDraft}
        weatherFilter={weatherFilter}
        onClose={() => setEditorDraft(null)}
        onSaved={syncAfterWear}
      />
      <UploadCloudDialog controller={uploadPicker} />
      <CityPickerModal
        open={cityOpen}
        currentName={me?.profile?.city_name || undefined}
        onClose={() => setCityOpen(false)}
        onSaved={(location) => syncAfterCityChange(qc, location)}
      />
    </div>
  )
}

function LogThumbs({ log }: { log: WearLogBrief }) {
  const effectiveTheme = useThemeStore((s) => s.effectiveTheme)
  const thumbs = (log.items || []).filter((i) => i.thumb_url).slice(0, 3)
  if (thumbs.length > 0) {
    return (
      <div className="flex -space-x-2 shrink-0">
        {thumbs.map((it) => (
          <ItemThumb key={it.id} src={it.thumb_url} alt={it.name} className="w-10 h-13 aspect-[3/4]" flat />
        ))}
      </div>
    )
  }
  const coverSrc = resolveThemedCoverUrl(log, effectiveTheme)
  if (coverSrc) {
    return <ItemThumb src={coverSrc} alt={log.outfit_name || ''} className="w-10 h-13 aspect-[3/4] shrink-0" flat fit="cover" />
  }
  return null
}

function logTitle(log: WearLogBrief) {
  if (log.outfit_name) return log.outfit_name
  if (log.items && log.items.length > 0) {
    return log.items
      .slice(0, 2)
      .map((i) => i.name)
      .join(' + ') + (log.items.length > 2 ? ` 等${log.items.length}件` : '')
  }
  return `今日组合${log.item_count ? ` · ${log.item_count} 件` : ''}`
}
