import { LoadError } from '../../components/ui/LoadError'
import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowUpRight,
  Award,
  BarChart3,
  Clock3,
  Layers,
  Plus,
  Shirt,
  Tag,
  Thermometer,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, XAxis, YAxis } from 'recharts'
import { statsApi } from '../../api'
import { ItemThumb, Panel, Skeleton, bandColor } from '../../components/ui/primitives'
import {
  buildIdlePanelBadge,
  buildItemsMetricHint,
  buildOutfitsMetricHint,
  buildUtilizationMetric,
  idleEmptyMessage,
  type StatsOverview,
} from '../../lib/statsView'
import { formatTempRange } from '../../lib/temperature'

interface StatItem {
  id: string
  name: string
  thumb_url?: string | null
  wear_count: number
  purchase_price: string | null
  cost_per_wear: string | null
  last_worn_at: string | null
}

interface TemperatureBand {
  band: string
  band_text: string
  range: { min: number | null; max: number | null }
  wear_count: number
  top_items: { id: string; name: string; thumb_url?: string | null; count: number }[]
  available_items: number
  gap_level: 'severe' | 'few' | null
}

type ListKind = 'dormant' | 'never_worn' | 'most_worn' | 'best_cpw' | 'worst_cpw'

interface ListTab {
  key: ListKind
  label: string
  count?: number
}

const EMPTY_TEXT: Record<ListKind, string> = {
  dormant: '穿过的衣服都在轮换着穿',
  never_worn: '每件衣服都穿过啦',
  most_worn: '记录几次穿搭后就能看到排行',
  best_cpw: '给穿过的衣服填上购入价，就能算出每次成本',
  worst_cpw: '给衣服填上购入价，就能算出每次成本',
}
const PREVIEW_COUNT = 5

function itemMeta(kind: ListKind, i: StatItem): string {
  if (kind === 'dormant') return i.last_worn_at ? `上次 ${i.last_worn_at.replace(/-/g, '.')}` : '没有日期记录'
  if (kind === 'never_worn') return i.purchase_price ? `¥${i.purchase_price}` : ''
  if (kind === 'most_worn') return `${i.wear_count} 次`
  return i.wear_count ? `¥${i.cost_per_wear} / 次` : `¥${i.purchase_price} · 没穿过`
}

function rangeText({ min, max }: TemperatureBand['range']) {
  if (min == null) return `${max}° 以下`
  if (max == null) return `${min}° 以上`
  return formatTempRange(min, max)
}

const EMPTY_WARDROBE_HIGHLIGHTS = [
  {
    icon: BarChart3,
    title: '利用率与部位分布',
    body: '看清哪些衣服真在穿，以及各品类是不是买重了',
  },
  {
    icon: Clock3,
    title: '很久没穿与从没穿过',
    body: '自动筛出压箱底的单品，提醒你轮换着穿',
  },
  {
    icon: Award,
    title: '穿着排行与单次成本',
    body: '填上购入价后，算出最划算和闲置最贵的单品',
  },
  {
    icon: Thermometer,
    title: '什么温度穿什么',
    body: '结合穿着日历和历史天气，总结不同温度下的穿衣规律',
  },
] as const

export default function StatsPage() {
  const navigate = useNavigate()
  const overview = useQuery<StatsOverview>({ queryKey: ['stats'], queryFn: statsApi.overview })
  const o = overview.data
  const totalItems = o?.wardrobe.total_items || 0
  const hasItems = Boolean(o && totalItems > 0)

  const dist = useQuery({
    queryKey: ['stats', 'distribution', 'category'],
    queryFn: () => statsApi.distribution('category'),
    enabled: hasItems,
  })
  const temperature = useQuery({
    queryKey: ['stats', 'temperature'],
    queryFn: statsApi.temperature,
    enabled: hasItems,
  })
  const buckets = dist.data?.buckets || []

  const activeItems = o?.wardrobe.active_items || 0
  const withoutPrice = o?.wardrobe.items_without_price || 0
  const pricedCount = Math.max(0, totalItems - withoutPrice)
  const hasPricedItems = pricedCount > 0
  const hasAverageCpw = Boolean(o?.cost.average_cost_per_wear)

  const dormantCount = o?.utilization.dormant_count || 0
  const neverWornCount = o?.utilization.never_worn_count || 0
  const idleCount = dormantCount + neverWornCount

  const idleTabs: ListTab[] = [
    ...(dormantCount > 0 ? [{ key: 'dormant' as const, label: '很久没穿', count: dormantCount }] : []),
    ...(neverWornCount > 0 ? [{ key: 'never_worn' as const, label: '从没穿过', count: neverWornCount }] : []),
  ]

  const idleTitle =
    idleTabs.length === 1 ? (idleTabs[0].key === 'dormant' ? '很久没穿' : '从没穿过') : '该轮到它们了'

  const rankTabs: ListTab[] = [
    { key: 'most_worn', label: '最常穿' },
    ...(hasAverageCpw ? [{ key: 'best_cpw' as const, label: '最划算' }] : []),
    ...(hasPricedItems ? [{ key: 'worst_cpw' as const, label: '最不划算' }] : []),
  ]

  const utilizationMetric = o ? buildUtilizationMetric(o) : null
  const idlePanelBadge = o ? buildIdlePanelBadge(o) : null

  return (
    <div className="max-w-[var(--workspace-max-w)] mx-auto px-4 md:px-6 lg:px-8 pt-5 md:pt-7 space-y-4 md:space-y-5">
      <header className="flex items-center gap-2.5 mb-2">
        <button
          type="button"
          className="btn-icon min-w-[38px] min-h-[38px]"
          aria-label="返回"
          onClick={() => navigate(-1)}
        >
          <ArrowLeft size={18} strokeWidth={2.2} />
        </button>
        <h1 className="display-title text-h1">衣柜数据</h1>
      </header>

      {overview.isLoading ? (
        <StatsLoadingSkeleton />
      ) : overview.isError || !o ? (
        <Panel>
          <p role="alert" className="text-body-sm font-bold text-danger">
            数据没加载出来，请稍后再试
          </p>
          <button
            type="button"
            className="btn-ghost mt-3 min-h-[38px] px-4 text-caption"
            onClick={() => void overview.refetch()}
          >
            重试
          </button>
        </Panel>
      ) : !hasItems ? (
        <EmptyWardrobeStats onAdd={() => navigate('/wardrobe')} />
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            <div className="flex flex-col">
              <UtilizationHero
                loading={false}
                value={utilizationMetric?.value || '—'}
                percent={utilizationMetric?.percent ?? null}
                hint={utilizationMetric?.hint || ''}
              />
            </div>

            <div className="grid grid-cols-2 gap-3 content-stretch">
              <Metric
                label="单品总数"
                icon={Shirt}
                tone="lime"
                loading={false}
                value={String(totalItems)}
                unit="件"
                hint={buildItemsMetricHint(o)}
                compact={hasPricedItems}
                onClick={() => navigate('/wardrobe')}
              />
              <Metric
                label="搭配总数"
                icon={Layers}
                tone="violet"
                loading={false}
                value={String(o.total_outfits || 0)}
                unit="套"
                hint={buildOutfitsMetricHint(o)}
                compact={hasPricedItems}
                onClick={() => navigate('/outfits')}
              />
              {hasPricedItems && (
                <>
                  <Metric
                    label="平均每次成本"
                    icon={Tag}
                    tone="cyan"
                    loading={false}
                    prefix={o.cost.average_cost_per_wear ? '¥' : undefined}
                    value={o.cost.average_cost_per_wear || '—'}
                    hint={o.cost.average_cost_per_wear ? '已填价且穿过' : '穿一次后开始计算'}
                    compact
                  />
                  <Metric
                    label="衣橱总价"
                    icon={Wallet}
                    tone="neutral"
                    loading={false}
                    prefix="¥"
                    value={o.wardrobe.total_value || '0'}
                    hint={withoutPrice ? `已填价 ${pricedCount} / ${totalItems} 件` : '全部已填价'}
                    compact
                  />
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            {activeItems === 0 || idleCount === 0 ? (
              <Panel
                className="h-full"
                zh="该轮到它们了"
                extra={
                  idlePanelBadge ? (
                    <span className="text-caption text-fg-tertiary tabular">{idlePanelBadge}</span>
                  ) : undefined
                }
              >
                <p className="text-body-sm text-fg-secondary">{idleEmptyMessage(o)}</p>
              </Panel>
            ) : (
              <ItemListPanel
                title={idleTitle}
                extra={
                  idlePanelBadge ? (
                    <span className="text-caption text-fg-tertiary tabular">{idlePanelBadge}</span>
                  ) : undefined
                }
                tabs={idleTabs}
                onOpen={(id) => navigate(`/items/${id}`)}
              />
            )}

            {activeItems === 0 ? (
              <Panel className="h-full" zh={rankTabs.length > 1 ? '穿着排行' : '最常穿'}>
                <p className="text-body-sm text-fg-secondary">目前没有在柜衣物，恢复在柜后会继续参与排行</p>
              </Panel>
            ) : (
              <ItemListPanel
                title={rankTabs.length > 1 ? '穿着排行' : '最常穿'}
                tabs={rankTabs}
                onOpen={(id) => navigate(`/items/${id}`)}
              />
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            <Panel className="h-full" zh="什么温度穿什么">
              {temperature.isLoading ? (
                <Skeleton className="h-32 w-full" />
              ) : temperature.isError || !temperature.data ? (
                <p className="text-body-sm text-fg-secondary">数据没加载出来，请稍后再试</p>
              ) : !temperature.data.sufficient ? (
                <p className="text-body-sm text-fg-secondary">
                  已有 {temperature.data.sample_size} 次带天气的穿着记录，再记 {temperature.data.required - temperature.data.sample_size}{' '}
                  次就能看到规律
                </p>
              ) : (
                <TemperatureBands bands={temperature.data.bands} onOpen={(id) => navigate(`/items/${id}`)} />
              )}
            </Panel>

            <Panel className="h-full" zh="部位分布">
              {dist.isError && !dist.data ? (
                <LoadError label="部位分布" retry={() => void dist.refetch()} />
              ) : dist.isLoading ? (
                <Skeleton className="h-44 w-full" />
              ) : buckets.length ? (
                <div style={{ height: Math.max(150, buckets.length * 34) }}>
                  <ResponsiveContainer>
                    <BarChart data={buckets} layout="vertical" margin={{ top: 4, right: 32, bottom: 4, left: 0 }}>
                      <CartesianGrid horizontal={false} stroke="var(--line-hairline)" />
                      <XAxis type="number" hide domain={[0, 'dataMax']} />
                      <YAxis
                        type="category"
                        dataKey="label"
                        width={68}
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: 'var(--fg-secondary)', fontSize: 12, fontWeight: 700 }}
                      />
                      <Bar dataKey="count" fill="var(--accent)" radius={[0, 6, 6, 0]} barSize={14} isAnimationActive={false}>
                        <LabelList dataKey="count" position="right" fill="var(--fg-primary)" fontSize={12} fontWeight={700} />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="text-fg-secondary text-body-sm">上传几件衣服后即可看到分布</p>
              )}
            </Panel>
          </div>
        </>
      )}
    </div>
  )
}

function StatsLoadingSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
        <div className="flex flex-col">
          <UtilizationHero loading value="" percent={null} hint="" />
        </div>
        <div className="grid grid-cols-2 gap-3 content-stretch">
          <Metric label="单品总数" icon={Shirt} tone="lime" loading value="" />
          <Metric label="搭配总数" icon={Layers} tone="violet" loading value="" />
        </div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
        <Panel className="h-full" zh="该轮到它们了">
          <Skeleton className="h-40 w-full" />
        </Panel>
        <Panel className="h-full" zh="穿着排行">
          <Skeleton className="h-40 w-full" />
        </Panel>
      </div>
    </div>
  )
}

function UtilizationHero({
  value,
  percent,
  hint,
  loading,
}: {
  value: string
  percent: number | null
  hint: string
  loading: boolean
}) {
  const isPercent = value.endsWith('%')
  return (
    <section className="sticker-card card-hero p-5 min-w-0 flex-1 flex flex-col justify-between gap-4">
      <div className="text-caption font-bold text-fg-secondary">近 1 年利用率</div>
      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-10 w-24" />
          <Skeleton className="h-2.5 w-full rounded-full" />
        </div>
      ) : (
        <div>
          <div className="flex items-baseline justify-between gap-3 flex-wrap">
            <div className="metric leading-none tabular text-accent-fg flex items-baseline">
              {isPercent ? (
                <>
                  <span className="text-[38px] md:text-[42px] leading-none">{value.slice(0, -1)}</span>
                  <span className="font-display font-bold text-[18px] opacity-80 ml-0.5 leading-none">%</span>
                </>
              ) : (
                <span className="text-[38px] md:text-[42px] leading-none">{value}</span>
              )}
            </div>
            <p className="text-caption text-fg-secondary tabular">{hint}</p>
          </div>
          {percent !== null && (
            <div
              className="mt-3.5 h-2.5 rounded-full bg-sunken border border-line overflow-hidden"
              role="progressbar"
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="近 1 年利用率"
            >
              <div
                className="h-full rounded-full transition-[width] duration-300"
                style={{ width: `${percent}%`, background: 'var(--accent-fg)' }}
              />
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function EmptyWardrobeStats({ onAdd }: { onAdd: () => void }) {
  return (
    <section className="sticker-card card-hero p-5 space-y-5">
      <div>
        <div className="label text-accent-fg">衣柜数据尚未开启</div>
        <h2 className="display-title text-h2 mt-1.5">先往衣柜里放几件衣服</h2>
        <p className="text-body-sm text-fg-secondary mt-1.5">
          录入单品并记录穿搭后，这里会自动帮你整理衣柜使用情况：
        </p>
      </div>

      <ul className="divide-y divide-line rounded-xl bg-sunken border border-line px-3.5">
        {EMPTY_WARDROBE_HIGHLIGHTS.map(({ icon: Icon, title, body }) => (
          <li key={title} className="py-3 flex items-start gap-3">
            <span
              className="w-8 h-8 rounded-lg bg-elevated border border-line-strong text-accent-fg flex items-center justify-center shrink-0 mt-0.5"
              aria-hidden
            >
              <Icon size={16} strokeWidth={2.2} />
            </span>
            <div className="min-w-0">
              <div className="text-body-sm font-bold">{title}</div>
              <p className="text-caption text-fg-secondary mt-0.5">{body}</p>
            </div>
          </li>
        ))}
      </ul>

      <button type="button" className="btn-primary w-full" onClick={onAdd}>
        <Plus size={17} strokeWidth={2.4} aria-hidden />
        去添加第一件单品
      </button>
    </section>
  )
}

type MetricTone = 'lime' | 'violet' | 'cyan' | 'neutral'

function Metric({
  label,
  value,
  unit,
  prefix,
  hint,
  icon: Icon,
  tone = 'neutral',
  compact = false,
  loading,
  onClick,
}: {
  label: string
  value: string
  unit?: string
  prefix?: string
  hint?: string
  icon?: LucideIcon
  tone?: MetricTone
  compact?: boolean
  loading: boolean
  onClick?: () => void
}) {
  const interactive = Boolean(onClick && !loading)
  const cardClass = `sticker-card stat-metric-card h-full min-w-0 flex flex-col justify-between ${
    compact ? 'p-3.5 md:p-4 min-h-[104px]' : 'p-4 md:p-5 min-h-[120px]'
  } ${interactive ? 'pressable group text-left cursor-pointer' : ''}`

  const content = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-caption font-bold text-fg-secondary truncate">{label}</span>
        {Icon && (
          <span className="stat-metric-icon" data-metric-tone={tone} aria-hidden="true">
            <Icon size={15} strokeWidth={2.2} />
          </span>
        )}
      </div>
      <div className={compact ? 'mt-3' : 'mt-3.5'}>
        {loading ? (
          <>
            <Skeleton className="h-8 w-20" />
            <Skeleton className="h-3.5 w-24 mt-2.5" />
          </>
        ) : (
          <>
            <div className="flex items-baseline gap-1 min-w-0 flex-wrap">
              {prefix && (
                <span className="font-display font-bold text-[15px] md:text-[17px] text-fg-secondary leading-none">
                  {prefix}
                </span>
              )}
              <span
                className={`metric leading-none tabular break-all ${
                  compact ? 'text-[24px] xl:text-[28px]' : 'text-[30px] md:text-[34px]'
                }`}
              >
                {value}
              </span>
              {unit && (
                <span className="text-[13px] font-bold text-fg-tertiary leading-none ml-0.5">
                  {unit}
                </span>
              )}
            </div>
            {(hint || interactive) && (
              <div className="mt-2.5 pt-2 border-t border-line/70 flex items-center justify-between gap-2 min-w-0">
                <span className="text-[11px] leading-[16px] text-fg-tertiary tabular">{hint}</span>
                {interactive && (
                  <ArrowUpRight
                    size={13}
                    strokeWidth={2.2}
                    aria-hidden="true"
                    className="shrink-0 text-fg-tertiary transition-transform duration-150 group-hover:text-fg group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                  />
                )}
              </div>
            )}
          </>
        )}
      </div>
    </>
  )

  if (interactive) {
    return (
      <button type="button" data-metric-tone={tone} className={cardClass} onClick={onClick}>
        {content}
      </button>
    )
  }

  return (
    <div data-metric-tone={tone} className={cardClass}>
      {content}
    </div>
  )
}

function ItemListPanel({
  title,
  extra,
  tabs,
  initial = tabs[0].key,
  onOpen,
}: {
  title: string
  extra?: ReactNode
  tabs: ListTab[]
  initial?: ListKind
  onOpen: (id: string) => void
}) {
  // Until the user picks a tab, follow the overview, which loads later than this panel mounts.
  const [chosen, setChosen] = useState<ListKind | null>(null)
  const fallback = tabs.some((t) => t.key === initial) ? initial : tabs[0].key
  const kind = chosen && tabs.some((t) => t.key === chosen) ? chosen : fallback
  const [expanded, setExpanded] = useState(false)
  const list = useQuery({ queryKey: ['stats', 'items', kind], queryFn: () => statsApi.items(kind) })
  const ranking = kind === 'most_worn'
  const items = ((list.data?.items || []) as StatItem[]).filter((i) => !ranking || i.wear_count > 0)
  const shown = expanded ? items : items.slice(0, PREVIEW_COUNT)

  return (
    <Panel className="h-full" zh={title} extra={extra}>
      {tabs.length > 1 && (
        <div className="flex flex-wrap gap-2 mb-3">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              aria-pressed={kind === t.key}
              className={`chip min-h-[34px] px-3 text-caption ${kind === t.key ? 'chip-on' : ''}`}
              onClick={() => {
                setChosen(t.key)
                setExpanded(false)
              }}
            >
              {t.label}
              {t.count != null && t.count > 0 && <span className="ml-1 opacity-65 tabular">{t.count}</span>}
            </button>
          ))}
        </div>
      )}
      {list.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : list.isError ? (
        <p className="text-body-sm text-fg-secondary">列表没加载出来，请稍后再试</p>
      ) : !items.length ? (
        <p className="text-body-sm text-fg-secondary">{EMPTY_TEXT[kind]}</p>
      ) : (
        <>
          <ul className="divide-y divide-line">
            {shown.map((i) => (
              <li key={i.id}>
                <button
                  type="button"
                  className="w-full py-2 flex items-center gap-3 text-left hover:text-accent-fg"
                  onClick={() => onOpen(i.id)}
                >
                  <ItemThumb src={i.thumb_url || undefined} alt="" className="w-10 h-12 shrink-0" flat />
                  <span className="text-body-sm font-bold truncate flex-1">{i.name}</span>
                  <span className="text-caption text-fg-secondary tabular shrink-0">{itemMeta(kind, i)}</span>
                </button>
              </li>
            ))}
          </ul>
          {items.length > PREVIEW_COUNT && (
            <button type="button" className="btn-text text-caption mt-2" onClick={() => setExpanded((v) => !v)}>
              {expanded ? '收起' : `全部 ${items.length} 件`}
            </button>
          )}
        </>
      )}
    </Panel>
  )
}

function TemperatureBands({ bands, onOpen }: { bands: TemperatureBand[]; onOpen: (id: string) => void }) {
  const most = Math.max(...bands.map((b) => b.wear_count), 1)
  return (
    <ul className="space-y-4">
      {bands.map((b) => (
        <li key={b.band} className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-body-sm font-bold">
              {b.band_text} <span className="text-caption text-fg-tertiary tabular">{rangeText(b.range)}</span>
            </span>
            <span className="text-caption text-fg-secondary tabular">穿了 {b.wear_count} 次</span>
          </div>
          <div className="h-2 rounded-full bg-sunken overflow-hidden" aria-hidden>
            <div
              className="h-full rounded-full"
              style={{ width: `${(b.wear_count / most) * 100}%`, background: bandColor(b.band) }}
            />
          </div>
          <div className="flex items-center gap-2">
            {b.top_items.map((i) => (
              <button key={i.id} type="button" aria-label={`${i.name}，穿过 ${i.count} 次`} onClick={() => onOpen(i.id)}>
                <ItemThumb src={i.thumb_url || undefined} alt="" className="w-9 h-11" flat />
              </button>
            ))}
            <span className="text-caption text-fg-tertiary flex-1 text-right tabular">
              {b.gap_level === 'severe'
                ? `厚薄合适的只有 ${b.available_items} 件，确实缺`
                : b.gap_level === 'few'
                  ? `厚薄合适的有 ${b.available_items} 件，偏少`
                  : `厚薄合适的有 ${b.available_items} 件`}
            </span>
          </div>
        </li>
      ))}
    </ul>
  )
}
