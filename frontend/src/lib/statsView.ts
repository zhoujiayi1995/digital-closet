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
    rate_90d: number
    worn_items_90d: number
    never_worn_count: number
    dormant_count: number
    dormant_threshold_days: number
  }
  cost: {
    average_cost_per_wear: string | null
    total_wears: number
  }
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
  if (overview.wardrobe.active_items <= 0) return '—'
  if (overview.cost.total_wears <= 0 && overview.utilization.worn_items_90d <= 0) return '—'
  return `${Math.round(overview.utilization.rate_90d * 100)}%`
}

export function buildUtilizationMetric(overview: StatsOverview): { value: string; hint: string } {
  const { active_items: activeItems, stored_items: storedItems } = overview.wardrobe
  if (activeItems <= 0) {
    return {
      value: '—',
      hint: storedItems > 0 ? `当前无在柜衣物（${storedItems} 件已收纳）` : '当前无在柜衣物',
    }
  }
  if (overview.cost.total_wears <= 0 && overview.utilization.worn_items_90d <= 0) {
    return {
      value: '—',
      hint: `共 ${activeItems} 件在柜 · 记下穿搭后开始统计`,
    }
  }
  return {
    value: `${Math.round(overview.utilization.rate_90d * 100)}%`,
    hint: `穿过 ${overview.utilization.worn_items_90d} / ${activeItems} 件`,
  }
}

export function buildIdleMetric(overview: StatsOverview): { value: string; hint: string } {
  if (overview.wardrobe.active_items <= 0) {
    return { value: '—', hint: '仅统计在柜衣物' }
  }
  const dormant = overview.utilization.dormant_count || 0
  const neverWorn = overview.utilization.never_worn_count || 0
  const thresholdDays = overview.utilization.dormant_threshold_days || 90
  const idleCount = dormant + neverWorn
  let hint = '在柜衣物近期都穿过'
  if (dormant > 0 && neverWorn > 0) hint = `${dormant} 件超 ${thresholdDays} 天 · ${neverWorn} 件没穿过`
  else if (dormant > 0) hint = `超过 ${thresholdDays} 天没穿过`
  else if (neverWorn > 0) hint = '从没穿过'
  return { value: `${idleCount} 件`, hint }
}

export function idleEmptyMessage(overview: StatsOverview): string {
  if (overview.wardrobe.active_items <= 0) {
    return overview.wardrobe.stored_items > 0
      ? '目前没有在柜衣物，已换季收纳的衣物不计入闲置提醒'
      : '目前没有在柜衣物'
  }
  return '在柜的衣服最近都轮到了'
}
