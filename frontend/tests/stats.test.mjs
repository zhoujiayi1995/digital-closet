import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})

const {
  buildIdleMetric,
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
  return {
    wardrobe: {
      total_items: 0,
      active_items: 0,
      stored_items: 0,
      disposed_items: 0,
      total_value: '0',
      currency: 'CNY',
      items_without_price: 0,
      ...overrides.wardrobe,
    },
    utilization: {
      rate_90d: 0,
      worn_items_90d: 0,
      never_worn_count: 0,
      dormant_count: 0,
      dormant_threshold_days: 90,
      ...overrides.utilization,
    },
    cost: {
      average_cost_per_wear: null,
      total_wears: 0,
      ...overrides.cost,
    },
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

test('utilization badge and metric show placeholder when no active items or no wear records yet', () => {
  const noWears = overview({
    wardrobe: { total_items: 4, active_items: 4 },
    utilization: { never_worn_count: 4 },
  })
  assert.equal(formatWardrobeUtilizationBadge(noWears), '—')
  assert.deepEqual(buildUtilizationMetric(noWears), {
    value: '—',
    hint: '共 4 件在柜 · 记下穿搭后开始统计',
  })

  const allStored = overview({
    wardrobe: { total_items: 5, active_items: 0, stored_items: 5 },
    cost: { total_wears: 12 },
  })
  assert.equal(formatWardrobeUtilizationBadge(allStored), '—')
  assert.deepEqual(buildUtilizationMetric(allStored), {
    value: '—',
    hint: '当前无在柜衣物（5 件已收纳）',
  })

  const activeZeroIn90d = overview({
    wardrobe: { total_items: 5, active_items: 5 },
    utilization: { rate_90d: 0, worn_items_90d: 0, dormant_count: 5 },
    cost: { total_wears: 6 },
  })
  assert.equal(formatWardrobeUtilizationBadge(activeZeroIn90d), '0%')
  assert.deepEqual(buildUtilizationMetric(activeZeroIn90d), {
    value: '0%',
    hint: '穿过 0 / 5 件',
  })

  const activeWorn = overview({
    wardrobe: { total_items: 5, active_items: 4, stored_items: 1 },
    utilization: { rate_90d: 0.75, worn_items_90d: 3, never_worn_count: 1 },
    cost: { total_wears: 8 },
  })
  assert.equal(formatWardrobeUtilizationBadge(activeWorn), '75%')
  assert.deepEqual(buildUtilizationMetric(activeWorn), {
    value: '75%',
    hint: '穿过 3 / 4 件',
  })
})

test('idle metric and empty message never claim all items were worn when no active items exist', () => {
  const allStored = overview({
    wardrobe: { total_items: 3, active_items: 0, stored_items: 3 },
  })
  assert.deepEqual(buildIdleMetric(allStored), {
    value: '—',
    hint: '仅统计在柜衣物',
  })
  assert.equal(idleEmptyMessage(allStored), '目前没有在柜衣物，已换季收纳的衣物不计入闲置提醒')

  const pendingOnly = overview({
    wardrobe: { total_items: 2, active_items: 0, stored_items: 0 },
  })
  assert.equal(idleEmptyMessage(pendingOnly), '目前没有在柜衣物')

  const allRotated = overview({
    wardrobe: { total_items: 4, active_items: 4 },
    utilization: { rate_90d: 1, worn_items_90d: 4, dormant_count: 0, never_worn_count: 0 },
    cost: { total_wears: 10 },
  })
  assert.deepEqual(buildIdleMetric(allRotated), {
    value: '0 件',
    hint: '在柜衣物近期都穿过',
  })
  assert.equal(idleEmptyMessage(allRotated), '在柜的衣服最近都轮到了')

  const mixedIdle = overview({
    wardrobe: { total_items: 6, active_items: 6 },
    utilization: { dormant_count: 2, never_worn_count: 1, dormant_threshold_days: 60 },
    cost: { total_wears: 5 },
  })
  assert.deepEqual(buildIdleMetric(mixedIdle), {
    value: '3 件',
    hint: '2 件超 60 天 · 1 件没穿过',
  })
})
