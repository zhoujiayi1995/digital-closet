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
  getBackdropForGroupAndTone,
  getDefaultBackdropForTheme,
  resolveBackdropKey,
  selectBackdropForOutfit,
  syncBackdropToTheme,
} = await vite.ssrLoadModule('/src/lib/outfitLayout.ts')

after(async () => {
  await vite.close()
})

test('every backdrop style group has both a dark and a light asset', () => {
  assert.equal(BACKDROP_GROUPS.length, 5)
  assert.equal(BACKDROPS.length, 10)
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
  assert.equal(selectBackdropForOutfit(sporty, ['sport'], ['summer'], 'dark'), 'metal_dark')

  const patterned = [
    { item_id: '1', slot: 'top', primary_color: 'floral', material: 'silk' },
    { item_id: '2', slot: 'bottom', primary_color: 'red', material: 'cotton' },
  ]
  assert.equal(selectBackdropForOutfit(patterned, ['casual'], undefined, 'dark'), 'matte_dark')
})
