import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})

const {
  buildWeatherBadges,
  formatWeatherFreshness,
  resolveWeatherTones,
  resolveWeatherVisual,
  splitSkeletonSteps,
} = await vite.ssrLoadModule('/src/components/weather/weatherMeta.ts')

after(async () => {
  await vite.close()
})

test('resolveWeatherVisual maps backend WMO weather_icon keys and day/night cleanly', () => {
  assert.equal(resolveWeatherVisual('clear', true), 'clear_day')
  assert.equal(resolveWeatherVisual('clear', false), 'clear_night')
  assert.equal(resolveWeatherVisual('mostly_clear', false), 'clear_night')
  assert.equal(resolveWeatherVisual('partly_cloudy', true), 'partly_cloudy_day')
  assert.equal(resolveWeatherVisual('partly_cloudy', false), 'partly_cloudy_night')
  assert.equal(resolveWeatherVisual('overcast', true), 'cloudy')
  assert.equal(resolveWeatherVisual('fog', true), 'fog')
  assert.equal(resolveWeatherVisual('rime_fog', false), 'fog')
  assert.equal(resolveWeatherVisual('drizzle_light', true), 'drizzle')
  assert.equal(resolveWeatherVisual('freezing_drizzle_heavy', true), 'drizzle')
  assert.equal(resolveWeatherVisual('rain', true), 'rain')
  assert.equal(resolveWeatherVisual('rain_showers_heavy', true), 'rain')
  assert.equal(resolveWeatherVisual('snow_light', true), 'snow')
  assert.equal(resolveWeatherVisual('snow_showers_heavy', false), 'snow')
  assert.equal(resolveWeatherVisual('thunderstorm_hail', true), 'thunderstorm')
  assert.equal(resolveWeatherVisual('unknown', true), 'partly_cloudy_day')
  assert.equal(resolveWeatherVisual(undefined, false), 'partly_cloudy_night')
})

test('resolveWeatherTones maps every temperature band to a neon pair with a safe fallback', () => {
  const expected = {
    frigid: ['violet', 'cyan'],
    cold: ['cyan', 'violet'],
    cool: ['cyan', 'lime'],
    mild: ['lime', 'cyan'],
    warm: ['lime', 'pink'],
    hot: ['pink', 'lime'],
    sweltering: ['pink', 'violet'],
  }
  for (const [band, [primary, secondary]] of Object.entries(expected)) {
    assert.deepEqual(resolveWeatherTones(band), { primary, secondary }, band)
  }

  const fallback = { primary: 'cyan', secondary: 'violet' }
  assert.deepEqual(resolveWeatherTones('unknown'), fallback)
  assert.deepEqual(resolveWeatherTones('constructor'), fallback)
  assert.deepEqual(resolveWeatherTones(null), fallback)
  assert.deepEqual(resolveWeatherTones(undefined), fallback)
})

test('buildWeatherBadges surfaces layers and only actionable weather alerts (max 2)', () => {
  assert.deepEqual(buildWeatherBadges(null), [])

  // Quiet dry frigid day: only layer count, no noisy 0% rain or low UV badge
  const frigidClear = buildWeatherBadges({
    advice: { layers: 4 },
    today: { precipitation_probability_max: 0, wind_speed_max: 14, uv_index_max: 2 },
  })
  assert.deepEqual(frigidClear, [{ key: 'layers', label: '4 层', tone: 'neutral' }])

  // Rain takes priority over wind & UV; capped at 2 total badges
  const stormy = buildWeatherBadges({
    advice: { layers: 3 },
    today: { precipitation_probability_max: 75, wind_speed_max: 34, uv_index_max: 7 },
  })
  assert.equal(stormy.length, 2)
  assert.equal(stormy[0].key, 'layers')
  assert.equal(stormy[1].key, 'precip')
  assert.equal(stormy[1].label, '降水 75%')

  // Strong wind without significant precipitation
  const windy = buildWeatherBadges({
    advice: { layers: 2 },
    today: { precipitation_probability_max: 10, wind_speed_max: 31, uv_index_max: 4 },
  })
  assert.equal(windy[1].key, 'wind')

  // High UV without rain or strong wind
  const sunny = buildWeatherBadges({
    advice: { layers: 1 },
    today: { precipitation_probability_max: 5, wind_speed_max: 12, uv_index_max: 8.4 },
  })
  assert.equal(sunny[1].key, 'uv')
  assert.equal(sunny[1].label, 'UV 8')
})

test('splitSkeletonSteps splits dressing formula into clean steps', () => {
  assert.deepEqual(splitSkeletonSteps('保暖内衣 + 厚毛衣 + 羽绒服 + 加绒裤'), [
    '保暖内衣',
    '厚毛衣',
    '羽绒服',
    '加绒裤',
  ])
  assert.deepEqual(splitSkeletonSteps(''), [])
  assert.deepEqual(splitSkeletonSteps(undefined), [])
})

test('formatWeatherFreshness returns readable Chinese freshness labels', () => {
  assert.equal(formatWeatherFreshness(0, false, false), '刚刚更新')
  assert.equal(formatWeatherFreshness(40, true, false), '刚刚更新')
  assert.equal(formatWeatherFreshness(720, true, false), '12 分钟前更新')
  assert.equal(formatWeatherFreshness(7200, true, false), '2 小时前更新')
  assert.equal(formatWeatherFreshness(900, true, true), '缓存天气（待刷新）')
})
