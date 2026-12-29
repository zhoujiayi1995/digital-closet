import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  esbuild: { jsx: 'automatic' },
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
const { WeatherCard } = await vite.ssrLoadModule('/src/components/weather/WeatherCard.tsx')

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

test('buildWeatherBadges surfaces only actionable weather alerts, never a layer-count tag', () => {
  assert.deepEqual(buildWeatherBadges(null), [])

  // Quiet dry frigid day: no layer-count tag, and no noisy 0% rain or low UV badge
  const frigidClear = buildWeatherBadges({
    advice: { layers: 4 },
    today: { precipitation_probability_max: 0, wind_speed_max: 14, uv_index_max: 2 },
  })
  assert.deepEqual(frigidClear, [])

  // Rain takes priority over wind & UV
  const stormy = buildWeatherBadges({
    advice: { layers: 3 },
    today: { precipitation_probability_max: 75, wind_speed_max: 34, uv_index_max: 7 },
  })
  assert.equal(stormy.length, 1)
  assert.equal(stormy[0].key, 'precip')
  assert.equal(stormy[0].label, '降水 75%')

  // Strong wind without significant precipitation
  const windy = buildWeatherBadges({
    advice: { layers: 2 },
    today: { precipitation_probability_max: 10, wind_speed_max: 31, uv_index_max: 4 },
  })
  assert.equal(windy.length, 1)
  assert.equal(windy[0].key, 'wind')

  // High UV without rain or strong wind
  const sunny = buildWeatherBadges({
    advice: { layers: 1 },
    today: { precipitation_probability_max: 5, wind_speed_max: 12, uv_index_max: 8.4 },
  })
  assert.equal(sunny.length, 1)
  assert.equal(sunny[0].key, 'uv')
  assert.equal(sunny[0].label, 'UV 8')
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

const SAMPLE_WEATHER = {
  location: { name: '上海' },
  current: {
    temperature: 14,
    apparent_temperature: 12,
    relative_humidity: 60,
    wind_speed: 12,
    weather_text: '多云',
    weather_icon: 'partly_cloudy',
    is_day: true,
  },
  today: {
    apparent_temp_min: 9,
    apparent_temp_max: 16,
    precipitation_probability_max: 45,
    temperature_band: 'cool',
    temperature_band_text: '微凉',
  },
  advice: {
    band: 'cool',
    headline: '薄外套叠穿',
    description: '早晚微凉，备一件轻薄外套。',
    skeleton: '长袖T恤 + 针织开衫 + 休闲裤',
    notes: ['午后转暖可脱外套'],
  },
}

test('WeatherCard renders unified compact markup and only adds expand toggle when expandable', () => {
  const baseProps = {
    data: SAMPLE_WEATHER,
    cityName: '上海',
    hasCity: true,
    isLoading: false,
    isError: false,
    onRetry: () => {},
  }

  const staticHtml = renderToStaticMarkup(createElement(WeatherCard, baseProps))
  assert.match(staticHtml, /上海/)
  assert.match(staticHtml, /多云/)
  assert.match(staticHtml, /微凉/)
  assert.match(staticHtml, /薄外套叠穿/)
  assert.match(staticHtml, /降水 45%/)
  assert.match(staticHtml, /w-11 h-11/)
  assert.doesNotMatch(staticHtml, /aria-expanded=/)
  assert.doesNotMatch(staticHtml, /weather-ticket/)

  const expandableHtml = renderToStaticMarkup(createElement(WeatherCard, { ...baseProps, expandable: true }))
  assert.match(expandableHtml, /<button[^>]*aria-expanded="false"[^>]*aria-controls="/)
  assert.match(expandableHtml, /薄外套叠穿/)
  assert.match(expandableHtml, /w-11 h-11/)
  assert.doesNotMatch(expandableHtml, /weather-ticket/)
})

test('HomePage uses expandable compact WeatherCard and removed CSS is cleaned up', () => {
  const read = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8')
  const home = read('src/pages/Home/HomePage.tsx')
  const styling = read('src/pages/Styling/StylingPage.tsx')
  const css = read('src/styles/globals.css')

  assert.match(home, /<WeatherCard\s+expandable\b/)
  assert.doesNotMatch(home, /<WeatherCard[^>]*variant=/)
  assert.doesNotMatch(styling, /<WeatherCard\b/)
  assert.doesNotMatch(css, /\.weather-toggle\b/)
  assert.doesNotMatch(css, /\.weather-tear-line\b/)
})
