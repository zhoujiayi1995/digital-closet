import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createServer } from 'vite'

const storage = new Map()
globalThis.sessionStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
}
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
const { uploadInBatches, UPLOAD_BATCH_SIZE } = await vite.ssrLoadModule('/src/lib/uploadBatches.ts')
const { starterProgress } = await vite.ssrLoadModule('/src/lib/starterKit.ts')
const { thicknessLevels, warmthForThickness, warmthToThickness } = await vite.ssrLoadModule('/src/lib/slots.ts')
const { averageHex } = await vite.ssrLoadModule('/src/lib/colorSample.ts')
const { GRAFFITI_PLATE_COUNT, resolveGraffitiVariant } = await vite.ssrLoadModule('/src/lib/graffitiPlate.ts')
const { changeSession, queryClient } = await vite.ssrLoadModule('/src/api/client.ts')
const { useUploadStore } = await vite.ssrLoadModule('/src/stores/uploadStore.ts')

after(async () => {
  queryClient.clear()
  await vite.close()
})

const photos = (n) => Array.from({ length: n }, (_, i) => ({ name: `p${i}`, size: 1000 }))
const names = (files) => files.map((f) => f.name)
const httpError = (status, message) =>
  Object.assign(new Error('http'), { response: { status, data: { error: { message } } } })

function harness(respond, overrides = {}) {
  const sent = []
  const progress = []
  const deps = {
    prepare: async (f) => f,
    send: async (files) => {
      sent.push(names(files))
      const err = respond?.(names(files), sent.length)
      if (err) throw err
      return files.map((f) => ({ id: f.name }))
    },
    isCurrent: () => true,
    onUploaded: (_, done) => progress.push(done),
    ...overrides,
  }
  return { sent, progress, deps }
}

test('uploads in small batches and reports progress', async () => {
  const { sent, progress, deps } = harness()
  const out = await uploadInBatches(photos(7), deps)
  assert.deepEqual(sent.map((b) => b.length), [UPLOAD_BATCH_SIZE, UPLOAD_BATCH_SIZE, 1])
  assert.deepEqual(progress, [3, 6, 7])
  assert.deepEqual(out, { uploaded: 7, failed: [], quotaBlocked: [], message: '' })
})

test('one rejected photo does not take its neighbours down', async () => {
  const { deps } = harness((batch) => (batch.includes('p1') ? httpError(422, 'bad image') : null))
  const out = await uploadInBatches(photos(6), deps)
  assert.equal(out.uploaded, 5)
  assert.deepEqual(names(out.failed), ['p1'])
  assert.equal(out.message, 'bad image')
})

test('quota exhaustion stops and keeps every unsent photo', async () => {
  const { sent, deps } = harness((_, call) => (call === 2 ? httpError(429) : null))
  const out = await uploadInBatches(photos(8), deps)
  assert.equal(sent.length, 2)
  assert.equal(out.uploaded, 3)
  assert.deepEqual(names(out.quotaBlocked), ['p3', 'p4', 'p5', 'p6', 'p7'])
  assert.deepEqual(out.failed, [])
})

for (const [label, error] of [['network failure', new Error('offline')], ['server error', httpError(500)], ['gateway timeout', httpError(504)]]) {
  test(`${label} never resends photos that may already be saved`, async () => {
    const { sent, deps } = harness((_, call) => (call === 2 ? error : null))
    const out = await uploadInBatches(photos(8), deps)
    assert.equal(sent.length, 2)
    assert.deepEqual(names(out.failed), ['p3', 'p4', 'p5', 'p6', 'p7'])
  })
}

test('an account change stops the remaining batches', async () => {
  let current = true
  const { sent, deps } = harness(() => { current = false }, { isCurrent: () => current })
  await uploadInBatches(photos(9), deps)
  assert.equal(sent.length, 1)
})

test('photos the browser cannot decode are sent as they are', async () => {
  const { sent, deps } = harness(null, { prepare: async () => { throw new Error('decode') } })
  const out = await uploadInBatches(photos(2), deps)
  assert.deepEqual(sent, [['p0', 'p1']])
  assert.equal(out.uploaded, 2)
})

test('changing account clears upload progress and leftover photos', () => {
  useUploadStore.getState().patch({
    active: true,
    total: 5,
    failed: photos(2),
    aiPromptDismissed: true,
    aiEnabledInGuide: true,
  })
  changeSession('token-B', 'B')
  const state = useUploadStore.getState()
  assert.equal(state.active, false)
  assert.equal(state.total, 0)
  assert.deepEqual(state.failed, [])
  assert.equal(state.aiPromptDismissed, false)
  assert.equal(state.aiEnabledInGuide, false)
})

test('first outfit needs separates or a one-piece, without requiring shoes or a large closet', () => {
  assert.equal(starterProgress([]).phase, 'collect')
  assert.equal(starterProgress([{ id: 100, count: 5 }]).missing, '下装')
  assert.equal(starterProgress([{ id: 200, count: 1 }]).missing, '上装')
  const pair = [{ id: 100, count: 1 }, { id: 200, count: 1 }]
  assert.equal(starterProgress(pair).phase, 'wear')
  assert.equal(starterProgress([{ id: 400, count: 1 }]).phase, 'wear')
  assert.equal(starterProgress(pair, true).phase, 'grow')
  assert.equal(starterProgress(pair, true, 2).phase, 'explore')
  assert.equal(starterProgress([{ id: 400, count: 8 }], true).phase, 'explore')
  assert.equal(starterProgress([{ id: 500, count: 9 }], true).ready, false)
})

test('picker follows every cursor, deduplicates overlapping pages and searches the oldest item', async () => {
  const { pickerPages, matchesItem } = await vite.ssrLoadModule('/src/lib/pickerPages.ts')
  const rows = Array.from({ length: 152 }, (_, i) => ({ id: String(i), name: i === 151 ? '珍珠白短袖' : '衬衫' }))
  const result = await pickerPages(async (cursor) => cursor
    ? { items: rows.slice(99), has_more: false }
    : { items: rows.slice(0, 100), has_more: true, next_cursor: 'next' })
  assert.equal(result.total, 152)
  assert.deepEqual(result.items.filter((it) => matchesItem(it, '珍珠白')), [rows[151]])
  assert.ok(matchesItem({ name: '白色', brand: 'TEST' }, 'test'))
  assert.ok(matchesItem({ name: '夏天', category: { name_zh: '短袖' } }, '短袖'))
  await assert.rejects(() => pickerPages(async () => ({ items: [], has_more: true, next_cursor: 'loop' })))
})

test('wear actions preserve the date on the generated result across timezones', async () => {
  const { closetDate, wearForDate } = await vite.ssrLoadModule('/src/lib/closetDate.ts')
  const instant = new Date('2026-12-31T17:00:00Z')
  const today = closetDate('Asia/Shanghai', instant)
  assert.equal(today, '2027-01-01')
  assert.equal(closetDate('America/New_York', instant), '2026-12-31')
  assert.deepEqual(wearForDate('2027-01-02', today), { worn_date: '2027-01-02', log_type: 'planned' })
  assert.equal(wearForDate(today, today).log_type, 'actual')
  assert.equal(wearForDate('2026-12-31', today).log_type, 'actual')
})

test('every warmth level belongs to exactly one thickness tier', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(warmthToThickness), ['thin', 'mid', 'mid', 'thick', 'thick'])
  assert.equal(warmthToThickness(null), 'mid')
  assert.deepEqual(['thin', 'mid', 'thick', ''].map(thicknessLevels), [[1], [2, 3], [4, 5], undefined])
})

test('picking a thickness tier moves to its closest level', () => {
  for (const level of [1, 2, 3, 4, 5]) {
    assert.equal(warmthForThickness(warmthToThickness(level), level), level)
  }
  assert.equal(warmthForThickness('mid', 5), 3)
  assert.equal(warmthForThickness('mid', 1), 2)
  assert.equal(warmthForThickness('thick', 2), 4)
  assert.equal(warmthForThickness('thin', 5), 1)
  assert.deepEqual(['thin', 'mid', 'thick'].map((k) => warmthForThickness(k, null)), [1, 2, 4])
})

test('color averaging ignores transparent pixels', () => {
  assert.equal(averageHex(new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255, 9, 9, 9, 0])), '#800080')
  assert.equal(averageHex(new Uint8ClampedArray([1, 2, 3, 0])), null)
})

test('graffiti plate variant is deterministic, bounded, and spreads across ids', () => {
  const sampleIds = [
    '0f7a8b12-91a3-4a2b-81f1-23c84a5a0001',
    '1d9e44b0-71a0-49f1-9d2c-84a62f001002',
    '2b3c77e1-48f3-4e11-a8b0-55d12c002003',
    '3e1f22a8-12b4-4099-b1c2-98f03d003004',
    '4a5b66c9-87d1-42c3-8f4e-77a94e004005',
    '5c6d88f2-33e9-46a7-9c1d-12b85f005006',
    '6f8e00a4-90c2-4b5d-a3e6-45c76a006007',
    '7a9b11d5-22f8-4e8a-b7f9-67d67b007008',
    '8b0c22e6-55a7-41f2-8c0a-89e58c008009',
    '9c1d33f7-66b6-43e5-9d1b-01f49d009010',
    'a02e44a8-77c5-45d8-ae2c-23a3ae010011',
    'b13f55b9-88d4-47cb-bf3d-45b2bf011012',
    '',
    '特殊字符-中文-id',
  ]
  const seen = new Set()
  for (const id of sampleIds) {
    const first = resolveGraffitiVariant(id)
    const second = resolveGraffitiVariant(id)
    assert.equal(first, second)
    assert.equal(Number.isInteger(first), true)
    assert.equal(first >= 0 && first < GRAFFITI_PLATE_COUNT, true)
    seen.add(first)
  }
  assert.equal(seen.size >= 4, true)
})

test('onboarding previews only complete looks and swaps as soon as a second look exists', async () => {
  const { starterLook } = await vite.ssrLoadModule('/src/lib/starterKit.ts')
  const { isStylableItem } = await vite.ssrLoadModule('/src/lib/slots.ts')
  const top = { id: 't', category: { slot: 'top' } }
  const second = { ...top, id: 't2' }
  const bottom = { id: 'b', category: { slot: 'bottom' } }
  const dress = { id: 'd', category: { slot: 'onepiece' } }
  const uncategorized = { id: 'u', status: 'active', category: { id: 997, slot: 'top' } }
  const pending = { id: 'p', status: 'pending_review', category: { id: 100, slot: 'top' } }
  const intimate = { id: 'in', status: 'active', category: { id: 811, slot: 'intimate' } }

  assert.equal(isStylableItem(top), true)
  assert.equal(isStylableItem(uncategorized), false)
  assert.equal(isStylableItem(pending), false)
  assert.equal(isStylableItem(intimate), false)

  assert.deepEqual(starterLook([top], 0), [])
  assert.deepEqual(starterLook([uncategorized, bottom], 0), [])
  assert.deepEqual(starterLook([uncategorized, pending, top, bottom], 0), [top, bottom])
  assert.deepEqual(starterLook([top, dress], 0), [dress])
  const items = [uncategorized, top, second, bottom, dress]
  assert.deepEqual([0, 1, 2, 3].map(i => starterLook(items, i)),
    [[dress], [top, bottom], [second, bottom], [dress]])
  const counts = [{ id: 100, count: 2 }, { id: 200, count: 1 }]
  assert.equal(starterProgress(counts, true).combinations, 2)
  assert.equal(starterProgress([{ id: 400, count: 1 }, { id: 800, count: 7 }], true).total, 1)
  assert.equal(starterProgress([{ id: 400, count: 1 }, { id: 800, count: 7 }], true).phase, 'grow')
  assert.equal(starterProgress([...counts, { id: 400, count: 6 }], true).phase, 'explore')
})

test('randomStarterLook switches both top and bottom when multiple exist and handles edge cases', async () => {
  const { randomStarterLook, resolveStarterLook } = await vite.ssrLoadModule('/src/lib/starterKit.ts')
  const tops = Array.from({ length: 10 }, (_, i) => ({ id: `t${i}`, status: 'active', category: { id: 100, slot: 'top' } }))
  const bottoms = Array.from({ length: 10 }, (_, i) => ({ id: `b${i}`, status: 'active', category: { id: 200, slot: 'bottom' } }))
  const dress = { id: 'd0', status: 'active', category: { id: 400, slot: 'onepiece' } }
  const dress2 = { id: 'd1', status: 'active', category: { id: 400, slot: 'onepiece' } }

  // 10 tops x 10 bottoms: every swap changes both top and bottom
  const separates = [...tops, ...bottoms]
  let current = resolveStarterLook(separates, null)
  assert.deepEqual(current.map((i) => i.id), ['t0', 'b0'])
  let seed = 1
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) % 2 ** 32
    return seed / 2 ** 32
  }
  const seenTops = new Set([current[0].id])
  const seenBottoms = new Set([current[1].id])
  for (let step = 0; step < 30; step++) {
    const next = randomStarterLook(separates, current.map((i) => i.id), rng)
    assert.equal(next.length, 2)
    assert.notEqual(next[0].id, current[0].id)
    assert.notEqual(next[1].id, current[1].id)
    seenTops.add(next[0].id)
    seenBottoms.add(next[1].id)
    current = next
  }
  assert.ok(seenTops.size > 3)
  assert.ok(seenBottoms.size > 3)

  // Single bottom + multiple tops still swaps the top cleanly
  const oneBottom = [...tops.slice(0, 3), bottoms[0]]
  const swapTop = randomStarterLook(oneBottom, ['t0', 'b0'], () => 0)
  assert.deepEqual(swapTop.map((i) => i.id), ['t1', 'b0'])

  // Single top + multiple bottoms still swaps the bottom cleanly
  const oneTop = [tops[0], ...bottoms.slice(0, 3)]
  const swapBottom = randomStarterLook(oneTop, ['t0', 'b0'], () => 0)
  assert.deepEqual(swapBottom.map((i) => i.id), ['t0', 'b1'])

  // 1 dress + 1 top + 1 bottom alternates between them
  const minimalMixed = [dress, tops[0], bottoms[0]]
  assert.deepEqual(randomStarterLook(minimalMixed, ['d0'], () => 0.5).map((i) => i.id), ['t0', 'b0'])
  assert.deepEqual(randomStarterLook(minimalMixed, ['t0', 'b0'], () => 0.5).map((i) => i.id), ['d0'])

  // Multiple dresses only: never repeats the current dress
  assert.deepEqual(randomStarterLook([dress, dress2], ['d0'], () => 0).map((i) => i.id), ['d1'])

  // Single possible look or incomplete closet
  assert.deepEqual(randomStarterLook([tops[0], bottoms[0]], ['t0', 'b0'], () => 0).map((i) => i.id), ['t0', 'b0'])
  assert.deepEqual(randomStarterLook([tops[0]], [], () => 0), [])

  // resolveStarterLook keeps valid picked items and falls back if an item disappears or changes slot
  assert.deepEqual(resolveStarterLook(separates, ['t4', 'b7']).map((i) => i.id), ['t4', 'b7'])
  assert.deepEqual(resolveStarterLook(separates, ['t4', 'missing']).map((i) => i.id), ['t0', 'b0'])
  assert.deepEqual(resolveStarterLook([dress, ...separates], ['d0']).map((i) => i.id), ['d0'])
})

test('cloud AI capability detection and summary adapt to configured server features', async () => {
  const {
    hasCloudCutout,
    hasCloudUploadAi,
    hasAnyCloudAi,
    describeCloudAiSummary,
    describeUploadDialogAi,
  } = await vite.ssrLoadModule('/src/lib/uploadConsent.ts')

  const none = {
    segmentation_provider: 'passthrough',
    segmentation_configured: true,
    attribute_recognition_enabled: false,
    styling_enabled: false,
    assistant_enabled: false,
    outfit_ai_render_enabled: false,
  }
  assert.equal(hasCloudCutout(none), false)
  assert.equal(hasCloudUploadAi(none), false)
  assert.equal(hasAnyCloudAi(none), false)
  assert.equal(describeCloudAiSummary(none), '')

  const full = {
    segmentation_provider: 'image_gen',
    segmentation_configured: true,
    attribute_recognition_enabled: true,
    styling_enabled: true,
    assistant_enabled: true,
    outfit_ai_render_enabled: true,
  }
  assert.equal(hasCloudCutout(full), true)
  assert.equal(hasCloudUploadAi(full), true)
  assert.equal(hasAnyCloudAi(full), true)
  assert.match(describeCloudAiSummary(full), /自动抠图并识别品类/)
  assert.match(describeCloudAiSummary(full), /解锁衣橱顾问/)
  assert.equal(describeCloudAiSummary(full).includes('AI 搭配'), false)
  assert.match(describeUploadDialogAi(full), /抠图与识别衣物属性/)

  const advisorOnly = {
    segmentation_provider: 'passthrough',
    attribute_recognition_enabled: false,
    assistant_enabled: true,
  }
  assert.equal(hasCloudUploadAi(advisorOnly), false)
  assert.equal(hasAnyCloudAi(advisorOnly), true)
  assert.match(describeCloudAiSummary(advisorOnly), /衣橱顾问/)

  const legacyStylingOnly = {
    segmentation_provider: 'passthrough',
    attribute_recognition_enabled: false,
    styling_enabled: true,
    assistant_enabled: false,
  }
  assert.equal(hasAnyCloudAi(legacyStylingOnly), false)
})

test('upload cloud consent resolves every onboarding and settings combination accurately', async () => {
  const {
    resolveUploadCloudMode,
    buildInlineEnableAiPatch,
    buildUploadConsentPatch,
  } = await vite.ssrLoadModule('/src/lib/uploadConsent.ts')

  const uploadCaps = {
    segmentation_provider: 'image_gen',
    segmentation_configured: true,
    attribute_recognition_enabled: true,
  }
  const localCaps = {
    segmentation_provider: 'passthrough',
    attribute_recognition_enabled: false,
    assistant_enabled: true,
  }

  assert.equal(resolveUploadCloudMode({ aiEnabled: false, onboardingCompleted: false, caps: localCaps }), 'direct_local')
  assert.equal(resolveUploadCloudMode({ aiEnabled: true, uploadCloudMode: 'always', caps: uploadCaps }), 'direct_cloud')
  assert.equal(resolveUploadCloudMode({ aiEnabled: true, uploadCloudMode: 'never', caps: uploadCaps }), 'direct_local')
  assert.equal(resolveUploadCloudMode({ aiEnabled: true, uploadCloudMode: 'ask', caps: uploadCaps }), 'ask_existing_ai')

  // Onboarding opt-in trigger and suppression guards
  assert.equal(
    resolveUploadCloudMode({ aiEnabled: false, uploadCloudMode: 'ask', onboardingCompleted: false, caps: uploadCaps, dismissedInSession: false }),
    'ask_onboarding_ai',
  )
  assert.equal(
    resolveUploadCloudMode({ aiEnabled: false, uploadCloudMode: 'ask', onboardingCompleted: false, caps: uploadCaps, dismissedInSession: true }),
    'direct_local',
  )
  assert.equal(
    resolveUploadCloudMode({ aiEnabled: false, uploadCloudMode: 'never', onboardingCompleted: false, caps: uploadCaps, dismissedInSession: false }),
    'direct_local',
  )
  assert.equal(
    resolveUploadCloudMode({ aiEnabled: false, uploadCloudMode: 'ask', onboardingCompleted: true, caps: uploadCaps, dismissedInSession: false }),
    'direct_local',
  )

  // Settings patch builders never silently enable daily_ai_enabled
  assert.deepEqual(buildInlineEnableAiPatch(uploadCaps), { ai_enabled: true, upload_cloud_mode: 'always' })
  assert.deepEqual(buildInlineEnableAiPatch(localCaps), { ai_enabled: true })

  assert.deepEqual(
    buildUploadConsentPatch({ promptMode: 'ask_onboarding_ai', allowCloud: true, rememberChoice: false }),
    { ai_enabled: true },
  )
  assert.deepEqual(
    buildUploadConsentPatch({ promptMode: 'ask_onboarding_ai', allowCloud: true, rememberChoice: true }),
    { ai_enabled: true, upload_cloud_mode: 'always' },
  )
  assert.equal(
    buildUploadConsentPatch({ promptMode: 'ask_onboarding_ai', allowCloud: false, rememberChoice: false }),
    null,
  )
  assert.deepEqual(
    buildUploadConsentPatch({ promptMode: 'ask_onboarding_ai', allowCloud: false, rememberChoice: true }),
    { upload_cloud_mode: 'never' },
  )
  assert.equal(
    buildUploadConsentPatch({ promptMode: 'ask_existing_ai', allowCloud: true, rememberChoice: false }),
    null,
  )
  assert.deepEqual(
    buildUploadConsentPatch({ promptMode: 'ask_existing_ai', allowCloud: true, rememberChoice: true }),
    { upload_cloud_mode: 'always' },
  )
  assert.deepEqual(
    buildUploadConsentPatch({ promptMode: 'ask_existing_ai', allowCloud: false, rememberChoice: true }),
    { upload_cloud_mode: 'never' },
  )
})

test('starter guide copy omits dress-photo and cloud-AI settings asides', () => {
  const src = readFileSync(resolve(process.cwd(), 'src/components/wardrobe/StarterGuide.tsx'), 'utf-8')
  assert.equal(src.includes('每件单独拍一张，选照片时可多选。'), true)
  assert.equal(src.includes('穿连衣裙的话'), false)
  assert.equal(src.includes('describeCloudAiSummary(caps)'), true)
  assert.equal(src.includes('随时可在「我的」关闭或改为每次询问'), false)
  assert.equal(src.includes('/styling?mode=ai'), false)
})

test('requiresUploadCategory enforces category selection unless cloud attribute recognition will run', async () => {
  const { requiresUploadCategory } = await vite.ssrLoadModule('/src/lib/uploadConsent.ts')
  assert.equal(requiresUploadCategory(false, { attribute_recognition_enabled: true }), true)
  assert.equal(requiresUploadCategory(true, { attribute_recognition_enabled: true }), false)
  assert.equal(requiresUploadCategory(true, { segmentation_provider: 'image_gen', attribute_recognition_enabled: false }), true)
  assert.equal(requiresUploadCategory(true, null), true)
  assert.equal(requiresUploadCategory(false, null), true)
})

test('uploadInBatches preserves categoryId on UploadEntry across batches, splits, and errors', async () => {
  const entries = Array.from({ length: 5 }, (_, i) => ({
    file: { name: `p${i}`, size: 1000 },
    categoryId: 100 + i * 100,
  }))
  const sent = []
  const outSplit = await uploadInBatches(entries, {
    prepare: async (e) => e,
    send: async (batch) => {
      sent.push(batch.map((e) => `${e.file.name}:${e.categoryId}`))
      if (batch.some((e) => e.file.name === 'p1')) throw httpError(422, 'bad image')
      return batch.map((e) => ({ id: e.file.name, category_id: e.categoryId }))
    },
    isCurrent: () => true,
    onUploaded: () => {},
  })
  assert.equal(outSplit.uploaded, 4)
  assert.deepEqual(
    outSplit.failed.map((e) => ({ name: e.file.name, categoryId: e.categoryId })),
    [{ name: 'p1', categoryId: 200 }],
  )
  assert.equal(sent.includes('p4:500') || sent.some((b) => b.includes('p4:500')), true)

  const outQuota = await uploadInBatches(entries, {
    prepare: async (e) => e,
    send: async (batch) => {
      if (batch.some((e) => e.file.name === 'p3')) throw httpError(429, 'quota')
      return batch.map((e) => ({ id: e.file.name, category_id: e.categoryId }))
    },
    isCurrent: () => true,
    onUploaded: () => {},
  })
  assert.equal(outQuota.uploaded, 3)
  assert.deepEqual(
    outQuota.quotaBlocked.map((e) => ({ name: e.file.name, categoryId: e.categoryId })),
    [
      { name: 'p3', categoryId: 400 },
      { name: 'p4', categoryId: 500 },
    ],
  )
})

test('UPLOAD_SLOT_LIST includes all 7 primary slots plus intimate', async () => {
  const { SLOT_LIST, UPLOAD_SLOT_LIST } = await vite.ssrLoadModule('/src/lib/slots.ts')
  assert.equal(SLOT_LIST.length, 7)
  assert.equal(UPLOAD_SLOT_LIST.length, 8)
  assert.deepEqual(
    UPLOAD_SLOT_LIST.map((s) => s.categoryId),
    [100, 200, 300, 400, 500, 600, 700, 800],
  )
  assert.equal(UPLOAD_SLOT_LIST[7].key, 'intimate')
  assert.equal(UPLOAD_SLOT_LIST[7].label, '内衣家居')
})

test('findNextUnassignedIndex advances forward, skips assigned items, wraps around, and returns null when done', async () => {
  const { findNextUnassignedIndex } = await vite.ssrLoadModule('/src/lib/uploadCategory.ts')
  assert.equal(findNextUnassignedIndex([], 0), null)
  assert.equal(findNextUnassignedIndex([100, null, null], 0), 1)
  assert.equal(findNextUnassignedIndex([100, 200, null], 0), 2)
  assert.equal(findNextUnassignedIndex([null, 200, 300], 2), 0)
  assert.equal(findNextUnassignedIndex([100, null, 300, 400], 2), 1)
  assert.equal(findNextUnassignedIndex([100, 200, 300], 1), null)
  assert.equal(findNextUnassignedIndex([null, 200, 300], 0), null)
})

test('resolveActiveAfterRemove picks replacement unassigned index cleanly', async () => {
  const { resolveActiveAfterRemove } = await vite.ssrLoadModule('/src/lib/uploadCategory.ts')
  assert.equal(resolveActiveAfterRemove([], 0), null)
  assert.equal(resolveActiveAfterRemove([100, null, 300], 1), 1)
  assert.equal(resolveActiveAfterRemove([null, 200], 2), 0)
  assert.equal(resolveActiveAfterRemove([null, 200, 300], 1), 0)
  assert.equal(resolveActiveAfterRemove([100, 200], 0), null)
})

test('BottomSheet keeps acquire effect stable on [open] and UploadCategorySheet guards dismiss with progress', () => {
  const sheetSrc = readFileSync(resolve(process.cwd(), 'src/components/ui/BottomSheet.tsx'), 'utf-8')
  assert.match(sheetSrc, /sheetLayers\.acquire\(sheet,[\s\S]*?\}\)\s*\},\s*\[open\]\)/)
  assert.equal(sheetSrc.includes('closeOnBackdropRef.current'), true)
  assert.equal(sheetSrc.includes('closeOnDragRef.current'), true)
  assert.equal(sheetSrc.includes('closeOnEscapeRef.current'), true)

  const uploadSheetSrc = readFileSync(resolve(process.cwd(), 'src/components/wardrobe/UploadCategorySheet.tsx'), 'utf-8')
  assert.equal(uploadSheetSrc.includes('closeOnBackdrop={!hasProgress}'), true)
  assert.equal(uploadSheetSrc.includes('closeOnDrag={!hasProgress}'), true)
  assert.equal(uploadSheetSrc.includes('closeOnEscape={!hasProgress}'), true)
  assert.equal(uploadSheetSrc.includes('findNextUnassignedIndex'), true)
  assert.equal(uploadSheetSrc.includes('resolveActiveAfterRemove'), true)
})

test('upload category sheet uses default item names instead of photo filenames and allows editing', async () => {
  const uploadSheetSrc = readFileSync(resolve(process.cwd(), 'src/components/wardrobe/UploadCategorySheet.tsx'), 'utf-8')
  assert.equal(uploadSheetSrc.includes('全部单品选好部位即可入柜参与搭配'), true)
  assert.equal(uploadSheetSrc.includes('\n                选好部位即可入柜参与搭配\n'), false)
  assert.equal(uploadSheetSrc.includes('选好一级部位即可入柜参与搭配'), false)
  assert.equal(uploadSheetSrc.includes('{file.name || `单品图片 ${idx + 1}`}'), false)
  assert.equal(uploadSheetSrc.includes('resolveUploadItemName'), true)
  assert.equal(uploadSheetSrc.includes('aria-label={`第 ${idx + 1} 件单品名称`}'), true)
  assert.equal(uploadSheetSrc.includes('upload-item-name'), true)
  assert.equal(uploadSheetSrc.includes('data-title='), true)
  assert.equal(uploadSheetSrc.includes('min-w-0 flex-1 bg-transparent border-0 p-0 text-caption font-bold'), false)
  assert.equal(uploadSheetSrc.includes('previewUploadColorName'), true)
  assert.equal(uploadSheetSrc.includes('sampleUploadColorName'), false)

  const uploadItemNameSrc = readFileSync(resolve(process.cwd(), 'src/lib/uploadItemName.ts'), 'utf-8')
  const apiSrc = readFileSync(resolve(process.cwd(), 'src/api/index.ts'), 'utf-8')
  assert.equal(uploadItemNameSrc.includes('nearestWardrobeColorName'), false)
  assert.equal(uploadItemNameSrc.includes('WARDROBE_COLORS'), false)
  assert.equal(uploadItemNameSrc.includes('previewColors'), true)
  assert.equal(apiSrc.includes("api.post('/items/preview-colors'"), true)

  const { defaultUploadItemName, resolveUploadItemName } = await vite.ssrLoadModule('/src/lib/uploadItemName.ts')
  assert.equal(defaultUploadItemName({ colorName: '黑色', categoryId: 300 }), '黑色外套')
  assert.equal(defaultUploadItemName({ colorName: '黑色', categoryId: null }), '黑色单品')
  assert.equal(defaultUploadItemName({ colorName: null, categoryId: 100 }), '上装')
  assert.equal(defaultUploadItemName({ colorName: '', categoryId: 800 }), '内衣家居')
  assert.equal(resolveUploadItemName({ customName: '通勤大衣', colorName: '黑色', categoryId: 300 }), '通勤大衣')
  assert.equal(resolveUploadItemName({ customName: '  ', colorName: '黑色', categoryId: 300 }), '黑色外套')
})
