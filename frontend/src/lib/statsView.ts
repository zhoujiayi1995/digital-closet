export interface StatsOverview {
  wardrobe: {
    total_items: number
    active_items: number
    stored_items: number
    disposed_items: number
    total_value: string
    currency: string
    items_without_price: number
  }
  utilization: {
    window_days: number
    rate_365d: number
    worn_items_365d: number
    eligible_items: number
    never_worn_count: number
    dormant_count: number
    dormant_threshold_days: number
  }
  cost: {
    average_cost_per_wear: string | null
    total_wears: number
  }
  total_outfits?: number
}

function resolveEligibleItems(overview: StatsOverview): number {
  if (typeof overview.utilization.eligible_items === 'number') {
    return overview.utilization.eligible_items
  }
  return overview.wardrobe.active_items + overview.wardrobe.stored_items
}

function formatDormantSpan(days: number): string {
  return days === 365 ? '1 年' : `${days} 天`
}

export function hasStatsItems(overview: StatsOverview | undefined, fallbackCount = 0): boolean {
  if (overview) return overview.wardrobe.total_items > 0
  return fallbackCount > 0
}

export function shouldShowWardrobeStatsEntry(
  overview: StatsOverview | undefined,
  guiding: boolean,
  starterReady: boolean,
  fallbackCount = 0,
): boolean {
  return (!guiding || starterReady) && hasStatsItems(overview, fallbackCount)
}

export function formatWardrobeUtilizationBadge(overview: StatsOverview | undefined): string {
  if (!overview) return '—'
  if (resolveEligibleItems(overview) <= 0) return '—'
  if (overview.cost.total_wears <= 0 && overview.utilization.worn_items_365d <= 0) return '—'
  return `${Math.round(overview.utilization.rate_365d * 100)}%`
}

export function buildUtilizationMetric(overview: StatsOverview): {
  value: string
  percent: number | null
  hint: string
} {
  const eligibleItems = resolveEligibleItems(overview)
  const { stored_items: storedItems } = overview.wardrobe
  if (eligibleItems <= 0) {
    return {
      value: '—',
      percent: null,
      hint: '暂无可统计衣物',
    }
  }
  if (overview.cost.total_wears <= 0 && overview.utilization.worn_items_365d <= 0) {
    return {
      value: '—',
      percent: null,
      hint:
        storedItems > 0
          ? `共 ${eligibleItems} 件（含 ${storedItems} 件收纳）· 记下穿搭后开始统计`
          : `共 ${eligibleItems} 件 · 记下穿搭后开始统计`,
    }
  }
  const percent = Math.max(0, Math.min(100, Math.round(overview.utilization.rate_365d * 100)))
  return {
    value: `${percent}%`,
    percent,
    hint:
      storedItems > 0
        ? `穿过 ${overview.utilization.worn_items_365d} / ${eligibleItems} 件 · 含已收纳`
        : `穿过 ${overview.utilization.worn_items_365d} / ${eligibleItems} 件`,
  }
}

export function buildIdlePanelBadge(overview: StatsOverview): string | null {
  if (overview.wardrobe.active_items <= 0) return null
  const dormant = overview.utilization.dormant_count || 0
  const neverWorn = overview.utilization.never_worn_count || 0
  const thresholdDays = overview.utilization.dormant_threshold_days || 365
  const span = formatDormantSpan(thresholdDays)
  const idleCount = dormant + neverWorn
  if (idleCount <= 0) return '0 件'
  if (dormant > 0 && neverWorn > 0) return `共 ${idleCount} 件`
  if (dormant > 0) return `超 ${span} · ${dormant} 件`
  return `${neverWorn} 件`
}

export function buildItemsMetricHint(overview: StatsOverview): string {
  const { total_items: totalItems, active_items: activeItems, stored_items: storedItems } = overview.wardrobe
  if (totalItems <= 0) return ''
  const pending = Math.max(0, totalItems - activeItems - storedItems)
  if (storedItems === 0 && pending === 0) return '全部在柜'
  if (activeItems === 0 && pending === 0 && storedItems > 0) return '全部已收纳'
  const parts: string[] = []
  if (activeItems > 0) parts.push(`在柜 ${activeItems}`)
  if (storedItems > 0) parts.push(`收纳 ${storedItems}`)
  if (pending > 0) parts.push(`待处理 ${pending}`)
  return parts.join(' · ')
}

export function buildOutfitsMetricHint(overview: StatsOverview): string {
  return (overview.total_outfits || 0) > 0 ? '已保存搭配' : '去创建第一套'
}

export function idleEmptyMessage(overview: StatsOverview): string {
  if (overview.wardrobe.active_items <= 0) {
    return overview.wardrobe.stored_items > 0
      ? '目前没有在柜衣物，已换季收纳的衣物不计入闲置提醒'
      : '目前没有在柜衣物'
  }
  const thresholdDays = overview.utilization.dormant_threshold_days || 365
  return thresholdDays === 365 ? '在柜的衣服近 1 年都轮到了' : '在柜的衣服最近都轮到了'
}
