import { LoadError } from '../../components/ui/LoadError'
import { useClosetDay } from '../../hooks/useClosetDay'
import { extractApiError } from '../../lib/apiError'
import { pickerPages } from '../../lib/pickerPages'
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameMonth,
  startOfMonth,
  startOfWeek,
} from 'date-fns'
import { zhCN } from 'date-fns/locale'
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, ChevronLeft, ChevronRight, Palette, Pencil, Shuffle, Trash2, X } from 'lucide-react'
import { calendarApi, outfitsApi, wearApi } from '../../api'
import { ItemThumb, Panel } from '../../components/ui/primitives'
import { WearLogEditorSheet, type WearLogEditorDraft } from '../../components/wear/WearLogEditorSheet'
import { resolveThemedCoverUrl, type BackdropTone, type ThemedCoverUrls } from '../../lib/outfitLayout'
import { useThemeStore } from '../../stores/themeStore'

interface LogItemBrief {
  id: string
  name: string
  slot?: string
  thumb_url?: string
}

interface DayLog {
  id: string
  outfit_name?: string
  log_type: string
  cover_url?: string
  cover_urls?: ThemedCoverUrls | null
  item_count?: number
  items?: LogItemBrief[]
}

interface DayInfo {
  date: string
  logs?: DayLog[]
}

export default function CalendarPage() {
  const navigate = useNavigate()
  const effectiveTheme = useThemeStore((s) => s.effectiveTheme)
  const today = useClosetDay()
  const [cursor, setCursor] = useState(() => new Date(`${today}T12:00:00`))
  const start = startOfWeek(startOfMonth(cursor), { weekStartsOn: 1 })
  const end = endOfWeek(endOfMonth(cursor), { weekStartsOn: 1 })
  const q = useQuery({
    queryKey: ['calendar', format(start, 'yyyy-MM-dd'), format(end, 'yyyy-MM-dd')],
    queryFn: () => calendarApi.month(format(start, 'yyyy-MM-dd'), format(end, 'yyyy-MM-dd')),
  })
  const [picked, setPicked] = useState<string | null>(null)
  const [editorDraft, setEditorDraft] = useState<WearLogEditorDraft | null>(null)
  const outfits = useQuery({
    queryKey: ['outfits', 'calendar-picker'],
    queryFn: ({ signal }) => pickerPages((cursor) => outfitsApi.list({ cursor, limit: 100 }), signal),
    enabled: Boolean(picked),
  })
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(''), 3000)
    return () => window.clearTimeout(t)
  }, [notice])

  if (q.isError && !q.data) return <LoadError label="日历" retry={() => void q.refetch()} />

  const days = eachDayOfInterval({ start, end })
  const map: Record<string, DayInfo> = Object.fromEntries(
    ((q.data?.days || []) as DayInfo[]).map((d) => [d.date, d]),
  )

  function syncWear(msg: string) {
    setNotice(msg)
  }

  function openLogEditor(dayKey: string, log: DayLog) {
    setEditorDraft({
      mode: 'edit',
      wornDate: dayKey,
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

  async function removeLog(logId: string) {
    setBusyId(logId)
    try {
      await wearApi.remove(logId)
      syncWear('已删除穿着记录')
    } catch {
      setNotice('删除失败，请重试')
    } finally {
      setBusyId(null)
    }
  }

  async function confirmLog(logId: string) {
    setBusyId(logId)
    try {
      await wearApi.confirm(logId)
      syncWear('已确认穿着')
    } catch (err) {
      setNotice(extractApiError(err, '确认失败，请重试'))
    } finally {
      setBusyId(null)
    }
  }

  const pickedInfo = picked ? map[picked] : undefined

  return (
    <div className="px-4 pt-5 space-y-4">
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            className="btn-icon min-w-[38px] min-h-[38px]"
            aria-label="返回搭配"
            onClick={() => navigate('/outfits')}
          >
            <ArrowLeft size={18} strokeWidth={2.2} />
          </button>
          <div className="min-w-0">
            <h1 className="display-title text-h1 leading-tight">穿搭日历</h1>
          </div>
        </div>

        <button
          type="button"
          className="chip min-h-[34px] px-2.5 text-caption"
          onClick={() => navigate('/styling')}
        >
          <Shuffle size={13} strokeWidth={2} />
          去试搭
        </button>
      </header>

      {/* 月份切换条 */}
      <div className="sticker-card card-flat p-2.5 flex items-center justify-between gap-2">
        <button
          type="button"
          className="btn-icon min-w-[36px] min-h-[36px]"
          aria-label="上个月"
          onClick={() => setCursor(addMonths(cursor, -1))}
        >
          <ChevronLeft size={18} strokeWidth={2} />
        </button>

        <span className="display-title text-h3 tabular">
          {format(cursor, 'yyyy 年 M 月', { locale: zhCN })}
        </span>

        <button
          type="button"
          className="btn-icon min-w-[36px] min-h-[36px]"
          aria-label="下个月"
          onClick={() => setCursor(addMonths(cursor, 1))}
        >
          <ChevronRight size={18} strokeWidth={2} />
        </button>
      </div>

      {/* 日历网格卡 */}
      <div className="sticker-card card-hero overflow-hidden">
        <div className="grid grid-cols-7 bg-sunken border-b border-line py-2 text-center font-mono text-[11px] font-bold text-fg-tertiary">
          {['一', '二', '三', '四', '五', '六', '日'].map((d) => (
            <div key={d}>{d}</div>
          ))}
        </div>

        <div className="grid grid-cols-7">
          {days.map((d) => {
            const key = format(d, 'yyyy-MM-dd')
            const info = map[key]
            const isToday = key === today
            const inMonth = isSameMonth(d, cursor)
            const isPicked = key === picked
            const dayLogs = info?.logs || []
            const cellThumbs = collectCellThumbs(dayLogs, effectiveTheme)
            const totalItems = dayLogs.reduce((acc, l) => acc + (l.item_count || (l.cover_url ? 1 : 0)), 0)
            const extraCount = Math.max(0, dayLogs.length > 2 ? dayLogs.length - 2 : totalItems - cellThumbs.length)

            return (
              <button
                key={key}
                type="button"
                aria-label={key}
                aria-current={isToday ? 'date' : undefined}
                className={`flex flex-col items-start border-t border-line min-w-0 overflow-hidden min-h-[72px] p-1 text-left transition-colors ${
                  isPicked ? 'bg-accent-weak' : 'hover:bg-sunken/70'
                } ${inMonth ? '' : 'opacity-35'}`}
                onClick={() => setPicked(isPicked ? null : key)}
              >
                <span
                  className={`inline-flex items-center justify-center min-w-[20px] h-[20px] px-1 rounded text-[12px] font-bold tabular ${
                    isToday ? 'bg-accent text-[#0b0c0f]' : 'text-fg'
                  }`}
                >
                  {d.getDate()}
                </span>

                {cellThumbs.length > 0 && (
                  <div className="flex items-end mt-1.5 pl-0.5">
                    {cellThumbs.slice(0, 2).map((src, idx) => (
                      <div key={`${key}-${idx}`} className="w-4 h-5 [&+&]:-ml-1 ring-1 ring-[var(--bg-elevated)] garment-plate border border-line-hard rounded-[2px] overflow-hidden shrink-0">
                        <img src={src} alt="" className="w-full h-full object-contain garment-cutout-img" />
                      </div>
                    ))}
                    {extraCount > 0 && (
                      <span className="hidden min-[360px]:inline ml-0.5 text-[10px] font-mono tabular text-accent-fg font-bold leading-none">
                        +{extraCount}
                      </span>
                    )}
                  </div>
                )}
              </button>
            )
          })}
        </div>
      </div>

      {/* 日详情面板 */}
      {picked && (
        <Panel
          en={format(new Date(`${picked}T00:00:00`), 'MM.dd EEE', { locale: zhCN }).toUpperCase()}
          zh={picked > today ? '这天的计划' : '这天的穿搭'}
          extra={
            <button
              type="button"
              className="btn-icon min-w-[34px] min-h-[34px]"
              aria-label="关闭日详情"
              onClick={() => setPicked(null)}
            >
              <X size={16} strokeWidth={2} />
            </button>
          }
        >
          {notice && (
            <p role="status" className="mb-4 px-3 py-2 rounded-lg bg-accent text-[#0b0c0f] text-caption font-bold">
              {notice}
            </p>
          )}

          {(pickedInfo?.logs || []).length ? (
            <div className="mb-5 space-y-2.5">
              {(pickedInfo?.logs || []).map((log) => (
                <div
                  key={log.id}
                  className="p-2.5 rounded-xl bg-sunken border border-line flex items-center justify-between gap-2.5"
                >
                  <button
                    type="button"
                    aria-label={`编辑 ${log.outfit_name || '这条穿搭'}`}
                    disabled={busyId === log.id}
                    onClick={() => openLogEditor(picked, log)}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                  >
                    <div className="flex -space-x-2 shrink-0">
                      {log.items && log.items.length > 0
                        ? log.items.slice(0, 3).map((it) => (
                            <ItemThumb key={it.id} src={it.thumb_url} alt={it.name} className="w-9 h-12" flat />
                          ))
                        : resolveThemedCoverUrl(log, effectiveTheme)
                          ? [
                              <ItemThumb
                                key="cover"
                                src={resolveThemedCoverUrl(log, effectiveTheme)}
                                alt=""
                                className="w-9 h-12"
                                flat
                                fit="cover"
                              />,
                            ]
                          : []}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            log.log_type === 'planned'
                              ? 'bg-accent-violet text-accent-violet-ink'
                              : 'bg-accent text-[#0b0c0f]'
                          }`}
                        >
                          {log.log_type === 'planned' ? '计划' : '已穿'}
                        </span>
                      </div>
                      <div className="text-body-sm font-bold truncate mt-1">
                        {log.outfit_name ||
                          (log.items?.length
                            ? log.items.map((i) => i.name).join(' + ')
                            : `临时组合 · ${log.item_count || 0} 件`)}
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {log.log_type === 'planned' && picked <= today && (
                      <button
                        type="button"
                        className="btn-primary min-h-[32px] px-2.5 text-caption"
                        disabled={busyId === log.id}
                        onClick={() => void confirmLog(log.id)}
                      >
                        确认
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="编辑记录"
                      className="btn-icon min-w-[32px] min-h-[32px]"
                      disabled={busyId === log.id}
                      onClick={() => openLogEditor(picked, log)}
                    >
                      <Pencil size={14} strokeWidth={2} />
                    </button>
                    <button
                      type="button"
                      aria-label="删除记录"
                      className="btn-icon min-w-[32px] min-h-[32px] text-fg-tertiary hover:text-danger"
                      disabled={busyId === log.id}
                      onClick={() => void removeLog(log.id)}
                    >
                      <Trash2 size={14} strokeWidth={2} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-fg-secondary text-body-sm mb-4">这天还没有穿搭记录</p>
          )}

          <div className="space-y-2.5">
            <h3 className="text-caption font-bold text-fg-secondary">
              {picked > today ? '从已有搭配安排计划' : '从已有搭配记录'}
            </h3>

            {outfits.isError ? (
              <button type="button" className="btn-text text-caption" onClick={() => void outfits.refetch()}>
                加载失败，重试
              </button>
            ) : outfits.isLoading ? (
              <p className="text-caption text-fg-tertiary">正在加载搭配…</p>
            ) : outfits.data?.items?.length ? (
              <div className="space-y-2">
                {(outfits.data.items as { id: string; name: string; cover_url?: string; cover_urls?: ThemedCoverUrls | null; item_count?: number }[]).map((o) => (
                  <div
                    key={o.id}
                    className="p-2 rounded-xl bg-sunken border border-line flex items-center justify-between gap-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ItemThumb
                        src={resolveThemedCoverUrl(o, effectiveTheme)}
                        alt={o.name}
                        className="w-9 h-12 shrink-0"
                        flat
                        fit="cover"
                      />
                      <div className="min-w-0">
                        <div className="text-body-sm font-bold truncate">{o.name}</div>
                        {o.item_count != null && (
                          <div className="text-micro text-fg-tertiary tabular">{o.item_count} 件</div>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn-ghost min-h-[36px] px-3 text-caption shrink-0"
                      disabled={busyId === o.id}
                      onClick={async () => {
                        setBusyId(o.id)
                        try {
                          await wearApi.create({
                            worn_date: picked,
                            log_type: picked > today ? 'planned' : 'actual',
                            outfit_id: o.id,
                          })
                          syncWear(picked > today ? `已加入计划：${o.name}` : `已记入这天：${o.name}`)
                        } catch (err: unknown) {
                          const code = (err as { response?: { data?: { error?: { code?: string } } } })?.response
                            ?.data?.error?.code
                          setNotice(code === 'DUPLICATE_WEAR_LOG' ? `这天已记录过「${o.name}」` : '记录失败')
                        } finally {
                          setBusyId(null)
                        }
                      }}
                    >
                      {picked > today ? '计划' : '记录'}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-3.5 rounded-xl bg-sunken border border-line space-y-2.5">
                <p className="text-fg-secondary text-body-sm">还没有存过的搭配，先去配一套吧</p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    className="btn-ghost min-h-[38px] text-caption"
                    onClick={() => navigate('/canvas')}
                  >
                    <Palette size={14} strokeWidth={2.2} className="text-accent-fg" />
                    自由画布
                  </button>
                  <button
                    type="button"
                    className="btn-ghost min-h-[38px] text-caption"
                    onClick={() => navigate('/styling')}
                  >
                    <Shuffle size={14} strokeWidth={2.2} className="text-accent-violet" />
                    灵感试搭
                  </button>
                </div>
              </div>
            )}
          </div>
        </Panel>
      )}

      <WearLogEditorSheet
        draft={editorDraft}
        onClose={() => setEditorDraft(null)}
        onSaved={syncWear}
      />
    </div>
  )
}

function collectCellThumbs(logs: DayLog[], theme: BackdropTone): string[] {
  const out: string[] = []
  for (const log of logs) {
    const coverSrc = resolveThemedCoverUrl(log, theme)
    if (coverSrc && !out.includes(coverSrc)) out.push(coverSrc)
    for (const it of log.items || []) {
      if (it.thumb_url && !out.includes(it.thumb_url)) out.push(it.thumb_url)
      if (out.length >= 2) return out
    }
    if (out.length >= 2) return out
  }
  return out
}
