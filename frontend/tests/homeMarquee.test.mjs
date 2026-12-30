import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const read = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8')

const vite = await createServer({
  configFile: false,
  esbuild: { jsx: 'automatic' },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})

const { buildHomeMarqueeItems, formatMarqueeDate } = await vite.ssrLoadModule('/src/lib/homeMarquee.ts')
const { MarqueeTicker } = await vite.ssrLoadModule('/src/components/ui/primitives.tsx')

after(async () => {
  await vite.close()
})

test('formatMarqueeDate formats ISO calendar dates without timezone drift or leading zeros', () => {
  assert.equal(formatMarqueeDate('2026-12-30'), '12月30日 周三')
  assert.equal(formatMarqueeDate('2026-01-04'), '1月4日 周日')
  assert.equal(formatMarqueeDate('2024-02-29'), '2月29日 周四')
  assert.equal(formatMarqueeDate('2026-02-31'), '')
  assert.equal(formatMarqueeDate('not-a-date'), '')
  assert.equal(formatMarqueeDate(undefined), '')
})

test('buildHomeMarqueeItems produces calm-day dressing formula and excludes WeatherCard duplicates', () => {
  const items = buildHomeMarqueeItems({
    today: '2026-12-30',
    hasCity: true,
    cityName: '北京',
    weather: {
      location: { name: '北京' },
      current: {
        apparent_temperature: -4.2,
        relative_humidity: 32,
        wind_speed: 14,
        weather_text: '大部晴朗',
        weather_icon: 'mostly_clear',
      },
      today: {
        apparent_temp_min: -10,
        apparent_temp_max: -2,
        precipitation_probability_max: 5,
        wind_speed_max: 16,
        uv_index_max: 2,
        temperature_band: 'frigid',
        temperature_band_text: '严寒',
      },
      advice: {
        band: 'frigid',
        headline: '全副武装',
        description: '羽绒服或厚呢大衣，内搭厚毛衣，加绒下装，围巾手套帽子齐全',
        skeleton: '保暖内衣 + 厚毛衣 + 羽绒服 + 加绒裤 + 雪地靴',
        layers: 4,
        avoid_suede: false,
        notes: [],
      },
    },
  })

  assert.deepEqual(items, [
    { tag: '今日', text: '12月30日 周三' },
    { tag: '4层公式', text: '保暖内衣 + 厚毛衣 + 羽绒服 + 加绒裤 + 雪地靴' },
    { tag: '此刻体感', text: '-4°C' },
    { tag: '温差', text: '昼夜温差 8°C，注意早晚叠穿' },
    { tag: '贴士', text: '羽绒服或厚呢大衣，内搭厚毛衣，加绒下装，围巾手套帽子齐全' },
  ])

  const joined = items.map((i) => `${i.tag}:${i.text}`).join(' | ')
  assert.doesNotMatch(joined, /严寒|全副武装|大部晴朗|OOTD READY|北京 -10|件单品|套搭配/)
})

test('buildHomeMarqueeItems surfaces rain, suede, wind, and UV alerts on inclement days', () => {
  const rainy = buildHomeMarqueeItems({
    today: '2026-06-18',
    hasCity: true,
    weather: {
      current: {
        apparent_temperature: 22,
        relative_humidity: 70,
        wind_speed: 20,
        weather_icon: 'rain',
      },
      today: {
        apparent_temp_min: 19,
        apparent_temp_max: 25,
        precipitation_probability_max: 65,
        wind_speed_max: 32,
        uv_index_max: 8.2,
      },
      advice: {
        skeleton: '短袖或衬衫 + 长裤或半裙 + 帆布鞋',
        layers: 1,
        avoid_suede: true,
        description: '轻薄透气即可',
      },
    },
  })

  const tags = rainy.map((i) => i.tag)
  assert.deepEqual(tags, ['今日', '穿衣公式', '此刻体感', '带伞', '材质', '防风', '防晒'])
  assert.equal(rainy[3].text, '降水概率 65%，出行记得带伞')
  assert.equal(rainy[4].text, '雨雪潮湿，建议避开麂皮鞋履与包袋')
  assert.equal(rainy[5].text, '风速 32km/h，选防风外层更保暖')
  assert.equal(rainy[6].text, '紫外线极强 UV 8，注意帽子墨镜防晒')
})

test('buildHomeMarqueeItems handles snow and damp-cold alerts cleanly', () => {
  const snowy = buildHomeMarqueeItems({
    today: '2026-01-12',
    hasCity: true,
    weather: {
      current: {
        apparent_temperature: 2,
        relative_humidity: 88,
        weather_icon: 'snow_light',
      },
      today: {
        apparent_temp_min: -1,
        apparent_temp_max: 3,
      },
      advice: {
        avoid_suede: true,
      },
    },
  })

  const tags = snowy.map((i) => i.tag)
  assert.deepEqual(tags, ['今日', '此刻体感', '防滑', '材质', '湿冷'])
  assert.equal(snowy[2].text, '今日有雪，建议防滑保暖鞋履')
  assert.equal(snowy[4].text, '湿度 88%，体感比气温更冷')
})

test('buildHomeMarqueeItems handles fallback states cleanly', () => {
  assert.deepEqual(
    buildHomeMarqueeItems({ today: '2026-12-30', hasCity: false }),
    [
      { tag: '今日', text: '12月30日 周三' },
      { tag: '穿衣提醒', text: '设置常驻城市，解锁每日层搭公式与天气注意' },
    ],
  )

  assert.deepEqual(
    buildHomeMarqueeItems({ today: '2026-12-30', hasCity: true, cityName: '北京', isLoading: true }),
    [
      { tag: '今日', text: '12月30日 周三' },
      { tag: '同步中', text: '北京 天气与穿衣提醒加载中…' },
    ],
  )

  assert.deepEqual(
    buildHomeMarqueeItems({ today: '2026-12-30', hasCity: true, isError: true }),
    [
      { tag: '今日', text: '12月30日 周三' },
      { tag: '提醒', text: '实时天气暂未同步，可点击天气卡重试' },
    ],
  )
})

test('MarqueeTicker renders structured items, legacy strings, and accessible duplicate markers', () => {
  assert.equal(renderToStaticMarkup(createElement(MarqueeTicker, { items: [] })), '')

  const structuredHtml = renderToStaticMarkup(
    createElement(MarqueeTicker, {
      items: [
        { tag: '今日', text: '12月30日 周三' },
        { tag: '此刻体感', text: '-4°C' },
      ],
    }),
  )
  assert.match(structuredHtml, /class="marquee-bar"/)
  assert.match(structuredHtml, /role="region"/)
  assert.match(structuredHtml, /aria-label="今日天气与穿衣提醒"/)
  assert.match(structuredHtml, /class="marquee-viewport"/)
  assert.match(structuredHtml, /class="marquee-tag">今日<\/span>/)
  assert.match(structuredHtml, /class="marquee-text">12月30日 周三<\/span>/)
  assert.match(structuredHtml, /data-marquee-dup="true"[^>]*aria-hidden="true"/)
  assert.match(structuredHtml, /data-marquee-cycle-dup="true"[^>]*aria-hidden="true"/)

  const legacyHtml = renderToStaticMarkup(
    createElement(MarqueeTicker, { items: ['ALPHA', 'BETA'], decorative: true }),
  )
  assert.match(legacyHtml, /aria-hidden="true"/)
  assert.doesNotMatch(legacyHtml, /marquee-tag/)
  assert.match(legacyHtml, /class="marquee-text">ALPHA<\/span>/)
})

test('HomePage and globals.css prevent split-border framing regressions', () => {
  const home = read('src/pages/Home/HomePage.tsx')
  const css = read('src/styles/globals.css')
  const skeletons = read('src/components/home/HomeSkeletons.tsx')

  assert.doesNotMatch(home, /md:border-x-2/)
  assert.doesNotMatch(home, /md:rounded-xl/)
  assert.doesNotMatch(home, /OOTD READY|STREET COLLAGE|STYLE FIRST/)
  assert.match(home, /buildHomeMarqueeItems/)
  assert.match(skeletons, /h-\[34px\] border-y-2 md:border-2 md:rounded-md/)
  assert.match(css, /\.marquee-bar\s*\{/)
  assert.match(css, /\.marquee-viewport\s*\{[^}]*mask-image:/)
  assert.match(css, /\.marquee-track\[data-marquee-dup='true'\]/)
  assert.match(css, /\.marquee-cycle\[data-marquee-cycle-dup='true'\]/)
  assert.doesNotMatch(css, /\.marquee-wrap\b/)
})
