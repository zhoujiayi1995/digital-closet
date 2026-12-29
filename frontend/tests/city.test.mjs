import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { QueryClient } from '@tanstack/react-query'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  esbuild: { jsx: 'automatic' },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})

const { CLEAR_CITY_PAYLOAD, hasProfileCity, syncAfterCityChange } = await vite.ssrLoadModule('/src/lib/city.ts')

after(async () => {
  await vite.close()
})

test('hasProfileCity detects city_name or coordinate pairs', () => {
  assert.equal(hasProfileCity(null), false)
  assert.equal(hasProfileCity({ city_name: null, latitude: null, longitude: null }), false)
  assert.equal(hasProfileCity({ city_name: '', latitude: null, longitude: null }), false)
  assert.equal(hasProfileCity({ city_name: '上海', latitude: null, longitude: null }), true)
  assert.equal(hasProfileCity({ city_name: null, latitude: 31.23, longitude: 121.47 }), true)
  assert.equal(hasProfileCity({ city_name: null, latitude: 31.23, longitude: null }), false)
})

test('syncAfterCityChange clears cached weather and updates me profile when clearing city', () => {
  const qc = new QueryClient()
  qc.setQueryData(['me'], {
    id: 'u1',
    profile: {
      nickname: '测试',
      city_name: '上海',
      latitude: 31.2304,
      longitude: 121.4737,
      timezone: 'Asia/Shanghai',
    },
  })
  qc.setQueryData(['weather'], { location: { name: '上海' } })
  qc.setQueryData(['items', 'suitable-ids', 2, 4, false], { items: [{ id: 'i1' }] })
  qc.setQueryData(['items', 'today-pick', '2026-12-29', undefined], { status: 'ok', outfits: [] })

  syncAfterCityChange(qc, CLEAR_CITY_PAYLOAD)

  const me = qc.getQueryData(['me'])
  assert.equal(me.profile.nickname, '测试')
  assert.equal(me.profile.city_name, null)
  assert.equal(me.profile.latitude, null)
  assert.equal(me.profile.longitude, null)
  assert.equal(me.profile.timezone, null)

  assert.equal(qc.getQueryData(['weather']), undefined)
  assert.equal(qc.getQueryCache().find({ queryKey: ['weather'] }), undefined)
  assert.equal(qc.getQueryCache().find({ queryKey: ['items', 'suitable-ids'] }), undefined)
  assert.equal(qc.getQueryState(['items', 'today-pick', '2026-12-29', undefined])?.isInvalidated, true)
  assert.equal(qc.getQueryState(['me'])?.isInvalidated, true)
  qc.clear()
})

test('syncAfterCityChange updates me profile and resets cached weather when switching city', () => {
  const qc = new QueryClient()
  qc.setQueryData(['me'], {
    id: 'u1',
    profile: {
      nickname: '测试',
      city_name: '上海',
      latitude: 31.2304,
      longitude: 121.4737,
      timezone: 'Asia/Shanghai',
    },
  })
  qc.setQueryData(['weather'], { location: { name: '上海' } })

  syncAfterCityChange(qc, {
    city_name: '北京',
    latitude: 39.9042,
    longitude: 116.4074,
    timezone: 'Asia/Shanghai',
  })

  const me = qc.getQueryData(['me'])
  assert.equal(me.profile.city_name, '北京')
  assert.equal(me.profile.latitude, 39.9042)
  assert.equal(me.profile.longitude, 116.4074)
  assert.equal(qc.getQueryData(['weather']), undefined)
  qc.clear()
})

test('MePage, CityPickerModal, and HomePage hide resident city clear UI while keeping city sync', () => {
  const read = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8')
  const mePage = read('src/pages/Settings/MePage.tsx')
  const picker = read('src/components/settings/CityPickerModal.tsx')
  const home = read('src/pages/Home/HomePage.tsx')

  assert.doesNotMatch(mePage, /handleClearCity/)
  assert.doesNotMatch(mePage, /CLEAR_CITY_PAYLOAD/)
  assert.match(mePage, /syncAfterCityChange/)

  assert.doesNotMatch(picker, /CLEAR_CITY_PAYLOAD/)
  assert.doesNotMatch(picker, /清空城市/)

  assert.match(home, /const w = hasCity \? weather\.data : undefined/)
  assert.match(home, /syncAfterCityChange/)
})
