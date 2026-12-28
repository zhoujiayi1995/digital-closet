import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})

const {
  BACKDROPS,
  BACKDROP_BY_KEY,
  BACKDROP_GROUPS,
  DEFAULT_DARK_BACKDROP,
  DEFAULT_LIGHT_BACKDROP,
  LEGACY_BACKDROP_MAP,
  backdropUrl,
  createBackdropSyncQueue,
  getBackdropForGroupAndTone,
  getDefaultBackdropForTheme,
  readCanvasBackdropPref,
  resolveBackdropKey,
  resolveInitialCanvasBackdrop,
  resolveThemedCoverUrl,
  selectBackdropForOutfit,
  syncBackdropToTheme,
  writeCanvasBackdropPref,
} = await vite.ssrLoadModule('/src/lib/outfitLayout.ts')
const { useCanvasStore } = await vite.ssrLoadModule('/src/stores/canvasStore.ts')

after(async () => {
  await vite.close()
})

test('every backdrop style group has both a dark and a light asset', () => {
  assert.equal(BACKDROP_GROUPS.length, 5)
  assert.equal(BACKDROPS.length, 10)
  assert.deepEqual(
    BACKDROP_GROUPS.map((g) => g.group),
    ['grid', 'blush', 'neon', 'pearl', 'matte'],
  )
  for (const g of BACKDROP_GROUPS) {
    assert.ok(BACKDROP_BY_KEY[g.darkKey], `missing dark backdrop for ${g.group}`)
    assert.ok(BACKDROP_BY_KEY[g.lightKey], `missing light backdrop for ${g.group}`)
    assert.equal(BACKDROP_BY_KEY[g.darkKey].tone, 'dark')
    assert.equal(BACKDROP_BY_KEY[g.lightKey].tone, 'light')
    assert.equal(syncBackdropToTheme(g.darkKey, 'light'), g.lightKey)
    assert.equal(syncBackdropToTheme(g.lightKey, 'dark'), g.darkKey)
    assert.equal(getBackdropForGroupAndTone(g.group, 'dark'), g.darkKey)
    assert.equal(getBackdropForGroupAndTone(g.group, 'light'), g.lightKey)
  }
  for (const b of BACKDROPS) {
    assert.ok(b.key.length <= 16, `key ${b.key} exceeds VARCHAR(16)`)
    assert.equal(/,\s*#[0-9a-f]{3,8}\s*$/i.test(b.swatchBackground), false, `invalid CSS backgroundImage color tail on ${b.key}`)
    const assetPath = resolve(process.cwd(), 'public', b.url.replace(/^\//, ''))
    assert.equal(existsSync(assetPath), true, `missing public backdrop file ${assetPath}`)
  }
})

test('legacy backdrop keys map smoothly and follow active theme tone', () => {
  assert.equal(resolveBackdropKey('concrete_dark'), 'blush_dark')
  assert.equal(resolveBackdropKey('concrete_light'), 'blush_light')
  assert.equal(resolveBackdropKey('metal_dark'), 'pearl_dark')
  assert.equal(resolveBackdropKey('metal_light'), 'pearl_light')
  assert.equal(syncBackdropToTheme('concrete_dark', 'light'), 'blush_light')
  assert.equal(syncBackdropToTheme('metal_light', 'dark'), 'pearl_dark')

  for (const [legacy, mapped] of Object.entries(LEGACY_BACKDROP_MAP)) {
    assert.equal(resolveBackdropKey(legacy), mapped)
    assert.equal(backdropUrl(legacy), BACKDROP_BY_KEY[mapped].url)
    assert.equal(syncBackdropToTheme(legacy, 'dark').endsWith('_dark'), true)
    assert.equal(syncBackdropToTheme(legacy, 'light').endsWith('_light'), true)
  }
  assert.equal(getDefaultBackdropForTheme('dark'), DEFAULT_DARK_BACKDROP)
  assert.equal(getDefaultBackdropForTheme('light'), DEFAULT_LIGHT_BACKDROP)
  assert.equal(resolveBackdropKey(null, 'dark'), DEFAULT_DARK_BACKDROP)
  assert.equal(resolveBackdropKey(undefined, 'light'), DEFAULT_LIGHT_BACKDROP)
})

test('smart backdrop selection follows UI theme tone and style affinity', () => {
  const allWhite = [
    { item_id: '1', slot: 'top', primary_color: 'white', material: 'cotton' },
    { item_id: '2', slot: 'bottom', primary_color: 'off_white', material: 'cotton' },
  ]
  assert.equal(selectBackdropForOutfit(allWhite, ['commute'], undefined, 'dark').endsWith('_dark'), true)
  assert.equal(selectBackdropForOutfit(allWhite, ['commute'], undefined, 'light').endsWith('_light'), true)

  const allBlack = [
    { item_id: '1', slot: 'top', primary_color: 'black', material: 'cotton' },
    { item_id: '2', slot: 'bottom', primary_color: 'charcoal', material: 'denim' },
  ]
  assert.equal(selectBackdropForOutfit(allBlack, ['casual'], undefined, 'dark').endsWith('_dark'), true)
  assert.equal(selectBackdropForOutfit(allBlack, ['casual'], undefined, 'light').endsWith('_light'), true)

  const romanticDate = [
    { item_id: '1', slot: 'top', primary_color: 'light_pink', material: 'knit', tags: ['甜美'] },
    { item_id: '2', slot: 'bottom', primary_color: 'beige', material: 'wool', tags: ['温柔'] },
  ]
  assert.equal(selectBackdropForOutfit(romanticDate, ['date'], ['spring'], 'dark'), 'blush_dark')
  assert.equal(selectBackdropForOutfit(romanticDate, ['date'], ['spring'], 'light'), 'blush_light')

  const elegantSilk = [
    { item_id: '1', slot: 'onepiece', primary_color: 'light_purple', material: 'silk', tags: ['优雅'] },
    { item_id: '2', slot: 'bag', primary_color: 'white', material: 'leather', tags: ['轻奢'] },
  ]
  assert.equal(selectBackdropForOutfit(elegantSilk, ['formal'], ['summer'], 'dark'), 'pearl_dark')
  assert.equal(selectBackdropForOutfit(elegantSilk, ['formal'], ['summer'], 'light'), 'pearl_light')

  const streetwear = [
    { item_id: '1', slot: 'top', primary_color: 'green', tags: ['街头'] },
    { item_id: '2', slot: 'bottom', primary_color: 'gray', tags: ['街头'] },
  ]
  assert.equal(selectBackdropForOutfit(streetwear, ['party'], undefined, 'dark'), 'neon_dark')
  assert.equal(selectBackdropForOutfit(streetwear, ['party'], undefined, 'light'), 'neon_light')

  const sporty = [
    { item_id: '1', slot: 'top', primary_color: 'light_blue', material: 'polyester', seasons: ['summer'], tags: ['运动'] },
    { item_id: '2', slot: 'bottom', primary_color: 'blue', material: 'nylon', seasons: ['summer'] },
  ]
  assert.equal(selectBackdropForOutfit(sporty, ['sport'], ['summer'], 'dark'), 'grid_dark')

  const patterned = [
    { item_id: '1', slot: 'top', primary_color: 'floral', material: 'silk' },
    { item_id: '2', slot: 'bottom', primary_color: 'red', material: 'cotton' },
  ]
  assert.equal(selectBackdropForOutfit(patterned, ['casual'], undefined, 'dark'), 'matte_dark')
})

test('canvas backdrop preference persists per user, adapts to theme tone, and stays remembered across canvas resets', async () => {
  const localMap = new Map()
  const sessionMap = new Map()
  globalThis.localStorage = {
    getItem: (k) => (localMap.has(k) ? localMap.get(k) : null),
    setItem: (k, v) => localMap.set(k, String(v)),
    removeItem: (k) => localMap.delete(k),
  }
  globalThis.sessionStorage = {
    getItem: (k) => (sessionMap.has(k) ? sessionMap.get(k) : null),
    setItem: (k, v) => sessionMap.set(k, String(v)),
    removeItem: (k) => sessionMap.delete(k),
  }

  assert.equal(readCanvasBackdropPref('user-a'), null)
  assert.equal(resolveInitialCanvasBackdrop(null, null, 'dark'), DEFAULT_DARK_BACKDROP)
  assert.equal(resolveInitialCanvasBackdrop(null, 'concrete_dark', 'light'), 'blush_light')

  writeCanvasBackdropPref('user-a', 'pearl_dark')
  assert.equal(readCanvasBackdropPref('user-a'), 'pearl_dark')
  assert.equal(readCanvasBackdropPref('user-b'), null)
  assert.equal(resolveInitialCanvasBackdrop(readCanvasBackdropPref('user-a'), 'grid_dark', 'light'), 'pearl_light')

  // Store remembers preferred backdrop across resets and applies server preference even after addLayer (?add=)
  sessionMap.set('session_user_id', 'user-a')
  const s = useCanvasStore.getState
  s().resetForSession()
  assert.equal(s().background, 'pearl_dark')
  assert.equal(s().backgroundCustomized, false)

  s().addLayer({
    clientId: 'item-1',
    item_id: 'item-1',
    name: '针织衫',
    z_index: 1,
    pos_x: 540,
    pos_y: 420,
    width: 300,
    height: 360,
    rotation: 0,
    flip_h: false,
  })
  // Server preference still applies cleanly because background has not been explicitly customized
  s().applyPreferredBackground('blush_dark', 'dark')
  assert.equal(s().background, 'blush_dark')

  // Theme tone sync should not lock backgroundCustomized
  s().syncBackgroundTone('light')
  assert.equal(s().background, 'blush_light')
  assert.equal(s().backgroundCustomized, false)

  // Explicit user choice locks current canvas and persists across subsequent resets
  s().setMeta({ background: 'pearl_light' })
  s().rememberPreferredBackground('pearl_light')
  assert.equal(s().backgroundCustomized, true)
  s().applyPreferredBackground('grid_light', 'light')
  assert.equal(s().background, 'pearl_light')

  s().reset()
  assert.equal(s().background, 'pearl_dark') // syncs to active theme (dark default in node)

  // Switching account clears the previous account's in-memory preference
  sessionMap.set('session_user_id', 'user-b')
  s().resetForSession()
  assert.equal(s().background, DEFAULT_DARK_BACKDROP)

  // Latest-wins backdrop sync queue coalesces rapid clicks
  const persisted = []
  let releaseFirst
  const firstPending = new Promise((r) => {
    releaseFirst = r
  })
  const queue = createBackdropSyncQueue(async (key) => {
    persisted.push(key)
    if (persisted.length === 1) await firstPending
  })
  const p1 = queue.enqueue('blush_dark')
  queue.enqueue('neon_dark')
  queue.enqueue('pearl_dark')
  assert.equal(queue.isBusy(), true)
  releaseFirst()
  await p1
  assert.deepEqual(persisted, ['blush_dark', 'pearl_dark'])
  assert.equal(queue.isBusy(), false)
})

test('resolveThemedCoverUrl picks dark/light variant and falls back to cover_url', () => {
  const dual = {
    cover_url: '/api/v1/images/a/600.webp',
    cover_urls: {
      dark: '/api/v1/images/a/600_dark.webp',
      light: '/api/v1/images/a/600_light.webp',
    },
  }
  assert.equal(resolveThemedCoverUrl(dual, 'dark'), '/api/v1/images/a/600_dark.webp')
  assert.equal(resolveThemedCoverUrl(dual, 'light'), '/api/v1/images/a/600_light.webp')

  const legacy = { cover_url: '/api/v1/images/b/600.webp' }
  assert.equal(resolveThemedCoverUrl(legacy, 'dark'), '/api/v1/images/b/600.webp')
  assert.equal(resolveThemedCoverUrl(legacy, 'light'), '/api/v1/images/b/600.webp')
  assert.equal(resolveThemedCoverUrl(null, 'light'), undefined)
})
