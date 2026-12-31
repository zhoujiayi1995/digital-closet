import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})

const {
  buildIdlePanelBadge,
  buildItemsMetricHint,
  buildOutfitsMetricHint,
  buildUtilizationMetric,
  formatWardrobeUtilizationBadge,
  hasStatsItems,
  idleEmptyMessage,
  shouldShowWardrobeStatsEntry,
} = await vite.ssrLoadModule('/src/lib/statsView.ts')

after(async () => {
  await vite.close()
})

function overview(overrides = {}) {
  const wardrobe = {
    total_items: 0,
    active_items: 0,
    stored_items: 0,
    disposed_items: 0,
    total_value: '0',
    currency: 'CNY',
    items_without_price: 0,
    ...overrides.wardrobe,
  }
  return {
    wardrobe,
    utilization: {
      window_days: 365,
      rate_365d: 0,
      worn_items_365d: 0,
      eligible_items: wardrobe.active_items + wardrobe.stored_items,
      never_worn_count: 0,
      dormant_count: 0,
      dormant_threshold_days: 365,
      ...overrides.utilization,
    },
    cost: {
      average_cost_per_wear: null,
      total_wears: 0,
      ...overrides.cost,
    },
    total_outfits: overrides.total_outfits ?? 0,
  }
}

test('wardrobe stats entry stays hidden when closet has zero items even after skipping onboarding', () => {
  const empty = overview()
  assert.equal(hasStatsItems(empty, 0), false)
  assert.equal(shouldShowWardrobeStatsEntry(empty, false, false, 0), false)
  assert.equal(shouldShowWardrobeStatsEntry(empty, true, false, 0), false)
  assert.equal(shouldShowWardrobeStatsEntry(undefined, false, false, 0), false)
  assert.equal(shouldShowWardrobeStatsEntry(undefined, false, false, 2), true)

  const populated = overview({ wardrobe: { total_items: 3, active_items: 3 } })
  assert.equal(shouldShowWardrobeStatsEntry(populated, true, false, 3), false)
  assert.equal(shouldShowWardrobeStatsEntry(populated, true, true, 3), true)
  assert.equal(shouldShowWardrobeStatsEntry(populated, false, false, 3), true)
})

test('utilization badge and hero metric reflect rolling 365-day rate across active and stored items', () => {
  const noWears = overview({
    wardrobe: { total_items: 4, active_items: 4 },
    utilization: { never_worn_count: 4 },
  })
  assert.equal(formatWardrobeUtilizationBadge(noWears), '—')
  assert.deepEqual(buildUtilizationMetric(noWears), {
    value: '—',
    percent: null,
    hint: '共 4 件 · 记下穿搭后开始统计',
  })

  const noWearsWithStored = overview({
    wardrobe: { total_items: 5, active_items: 3, stored_items: 2 },
    utilization: { never_worn_count: 3 },
  })
  assert.equal(formatWardrobeUtilizationBadge(noWearsWithStored), '—')
  assert.deepEqual(buildUtilizationMetric(noWearsWithStored), {
    value: '—',
    percent: null,
    hint: '共 5 件（含 2 件收纳）· 记下穿搭后开始统计',
  })

  const pendingOnly = overview({
    wardrobe: { total_items: 2, active_items: 0, stored_items: 0 },
    cost: { total_wears: 4 },
  })
  assert.equal(formatWardrobeUtilizationBadge(pendingOnly), '—')
  assert.deepEqual(buildUtilizationMetric(pendingOnly), {
    value: '—',
    percent: null,
    hint: '暂无可统计衣物',
  })

  const allStoredWorn = overview({
    wardrobe: { total_items: 5, active_items: 0, stored_items: 5 },
    utilization: { rate_365d: 0.6, worn_items_365d: 3, eligible_items: 5 },
    cost: { total_wears: 12 },
  })
  assert.equal(formatWardrobeUtilizationBadge(allStoredWorn), '60%')
  assert.deepEqual(buildUtilizationMetric(allStoredWorn), {
    value: '60%',
    percent: 60,
    hint: '穿过 3 / 5 件 · 含已收纳',
  })

  const activeZeroInYear = overview({
    wardrobe: { total_items: 5, active_items: 5 },
    utilization: { rate_365d: 0, worn_items_365d: 0, dormant_count: 5 },
    cost: { total_wears: 6 },
  })
  assert.equal(formatWardrobeUtilizationBadge(activeZeroInYear), '0%')
  assert.deepEqual(buildUtilizationMetric(activeZeroInYear), {
    value: '0%',
    percent: 0,
    hint: '穿过 0 / 5 件',
  })

  const activeAndStoredWorn = overview({
    wardrobe: { total_items: 5, active_items: 4, stored_items: 1 },
    utilization: { rate_365d: 0.8, worn_items_365d: 4, eligible_items: 5, never_worn_count: 1 },
    cost: { total_wears: 8 },
  })
  assert.equal(formatWardrobeUtilizationBadge(activeAndStoredWorn), '80%')
  assert.deepEqual(buildUtilizationMetric(activeAndStoredWorn), {
    value: '80%',
    percent: 80,
    hint: '穿过 4 / 5 件 · 含已收纳',
  })
})

test('idle panel badge and empty message stay active-only and format 365-day threshold naturally', () => {
  const allStored = overview({
    wardrobe: { total_items: 3, active_items: 0, stored_items: 3 },
  })
  assert.equal(buildIdlePanelBadge(allStored), null)
  assert.equal(idleEmptyMessage(allStored), '目前没有在柜衣物，已换季收纳的衣物不计入闲置提醒')

  const pendingOnly = overview({
    wardrobe: { total_items: 2, active_items: 0, stored_items: 0 },
  })
  assert.equal(idleEmptyMessage(pendingOnly), '目前没有在柜衣物')

  const allRotated = overview({
    wardrobe: { total_items: 4, active_items: 4 },
    utilization: { rate_365d: 1, worn_items_365d: 4, dormant_count: 0, never_worn_count: 0 },
    cost: { total_wears: 10 },
  })
  assert.equal(buildIdlePanelBadge(allRotated), '0 件')
  assert.equal(idleEmptyMessage(allRotated), '在柜的衣服近 1 年都轮到了')

  const neverWornOnly = overview({
    wardrobe: { total_items: 12, active_items: 12 },
    utilization: { dormant_count: 0, never_worn_count: 2, dormant_threshold_days: 365 },
  })
  assert.equal(buildIdlePanelBadge(neverWornOnly), '2 件')

  const mixedYearIdle = overview({
    wardrobe: { total_items: 6, active_items: 6 },
    utilization: { dormant_count: 2, never_worn_count: 1, dormant_threshold_days: 365 },
    cost: { total_wears: 5 },
  })
  assert.equal(buildIdlePanelBadge(mixedYearIdle), '共 3 件')

  const dormantYearOnly = overview({
    wardrobe: { total_items: 6, active_items: 6 },
    utilization: { dormant_count: 2, never_worn_count: 0, dormant_threshold_days: 365 },
    cost: { total_wears: 5 },
  })
  assert.equal(buildIdlePanelBadge(dormantYearOnly), '超 1 年 · 2 件')

  const dormantCustomOnly = overview({
    wardrobe: { total_items: 6, active_items: 6 },
    utilization: { dormant_count: 2, never_worn_count: 0, dormant_threshold_days: 60 },
    cost: { total_wears: 5 },
  })
  assert.equal(buildIdlePanelBadge(dormantCustomOnly), '超 60 天 · 2 件')
})

test('items and outfits metric hints summarize factual wardrobe breakdown', () => {
  assert.equal(buildItemsMetricHint(overview()), '')
  assert.equal(
    buildItemsMetricHint(overview({ wardrobe: { total_items: 13, active_items: 13, stored_items: 0 } })),
    '全部在柜',
  )
  assert.equal(
    buildItemsMetricHint(overview({ wardrobe: { total_items: 6, active_items: 0, stored_items: 6 } })),
    '全部已收纳',
  )
  assert.equal(
    buildItemsMetricHint(overview({ wardrobe: { total_items: 13, active_items: 10, stored_items: 3 } })),
    '在柜 10 · 收纳 3',
  )
  assert.equal(
    buildItemsMetricHint(overview({ wardrobe: { total_items: 11, active_items: 8, stored_items: 2 } })),
    '在柜 8 · 收纳 2 · 待处理 1',
  )
  assert.equal(buildOutfitsMetricHint(overview({ total_outfits: 0 })), '去创建第一套')
  assert.equal(buildOutfitsMetricHint(overview({ total_outfits: 5 })), '已保存搭配')
})
