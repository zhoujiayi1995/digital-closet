import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server.js'
import { QueryClientProvider } from '@tanstack/react-query'
import { createServer } from 'vite'

const storage = new Map()
globalThis.sessionStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
}

const vite = await createServer({
  configFile: false,
  esbuild: { jsx: 'automatic' },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})

const { changeSession, hasSessionHint, queryClient } = await vite.ssrLoadModule('/src/api/client.ts')
const {
  TODAY_PICK_STALE_MS,
  WEATHER_STALE_MS,
  collectOutfitPreloadUrls,
  shouldPrefetchTodayPick,
  todayPickQueryOptions,
} = await vite.ssrLoadModule('/src/lib/homeQuery.ts')
const {
  HomeBootstrapSkeleton,
  SavedOutfitsShelfSkeleton,
  StarterGuideSkeleton,
  TodayPickSkeleton,
} = await vite.ssrLoadModule('/src/components/home/HomeSkeletons.tsx')
const { WeatherCard } = await vite.ssrLoadModule('/src/components/weather/WeatherCard.tsx')
const { OutfitCollagePreview } = await vite.ssrLoadModule('/src/components/outfit/OutfitCollagePreview.tsx')
const { TodayPickCard } = await vite.ssrLoadModule('/src/components/wear/TodayPickCard.tsx')

beforeEach(() => {
  changeSession(null, null)
})

after(async () => {
  queryClient.clear()
  await vite.close()
})

test('hasSessionHint tracks active token or session user id', () => {
  assert.equal(hasSessionHint(), false)
  changeSession('tok-1', 'user-1')
  assert.equal(hasSessionHint(), true)
  changeSession(null, 'user-1')
  assert.equal(hasSessionHint(), true)
  changeSession(null, null)
  assert.equal(hasSessionHint(), false)
})

test('todayPickQueryOptions preserves cache key contract and stale times', () => {
  const opts = todayPickQueryOptions('2026-12-29', 'commute')
  assert.deepEqual(opts.queryKey, ['items', 'today-pick', '2026-12-29', 'commute'])
  assert.equal(opts.staleTime, TODAY_PICK_STALE_MS)
  assert.ok(WEATHER_STALE_MS >= 60_000)

  const defaultOpts = todayPickQueryOptions('2026-12-29', undefined)
  assert.deepEqual(defaultOpts.queryKey, ['items', 'today-pick', '2026-12-29', undefined])
})

test('shouldPrefetchTodayPick only runs for onboarded users', () => {
  assert.equal(shouldPrefetchTodayPick(null), false)
  assert.equal(shouldPrefetchTodayPick(undefined), false)
  assert.equal(shouldPrefetchTodayPick({ profile: { onboarding_completed: false } }), false)
  assert.equal(shouldPrefetchTodayPick({ profile: { onboarding_completed: true } }), true)
})

test('collectOutfitPreloadUrls deduplicates non-active outfit backdrops and garment URLs', () => {
  const outfits = [
    {
      suggested_background: 'grid_dark',
      items: [
        { id: 'a', name: '白T', slot: 'top', image_urls: { medium: '/img/a.webp' } },
        { id: 'b', name: '牛仔裤', slot: 'bottom', image_urls: { thumb: '/img/b.webp' } },
      ],
    },
    {
      suggested_background: 'pearl_dark',
      items: [
        { id: 'a', name: '白T', slot: 'top', image_urls: { medium: '/img/a.webp' } },
        { id: 'c', name: '西装裤', slot: 'bottom', thumb_url: '/img/c.webp' },
      ],
    },
    {
      suggested_background: 'pearl_light',
      items: [
        { id: 'c', name: '西装裤', slot: 'bottom', thumb_url: '/img/c.webp' },
        { id: 'd', name: '乐福鞋', slot: 'shoes', image_urls: { medium: '/img/d.webp' } },
      ],
    },
  ]

  const darkUrls = collectOutfitPreloadUrls(outfits, 0, 'dark', ['commute'])
  assert.deepEqual(darkUrls, ['/backdrops/pearl_dark.webp', '/img/a.webp', '/img/c.webp', '/img/d.webp'])

  const lightUrls = collectOutfitPreloadUrls(outfits, 1, 'light', ['commute'])
  assert.deepEqual(lightUrls, [
    '/backdrops/grid_light.webp',
    '/img/a.webp',
    '/img/b.webp',
    '/backdrops/pearl_light.webp',
    '/img/c.webp',
    '/img/d.webp',
  ])

  assert.deepEqual(collectOutfitPreloadUrls([outfits[0]], 0, 'dark'), [])
})

test('TodayPickCard lists text-only item rows and keeps the outfit counter separate', () => {
  const date = '2026-12-31'
  const items = [
    { id: 'a', name: '酒红休闲衬衫', slot: 'top', thumb_url: '/a.webp' },
    { id: 'b', name: '墨绿工装裤', category: { slot: 'bottom' } },
    { id: 'c', name: '无分类单品' },
  ]
  const outfit = { key: 'one', reason: '试试这套', items, notes: ['warmer_outer'] }
  queryClient.setQueryData(todayPickQueryOptions(date).queryKey, {
    status: 'ok', occasion: 'daily', outfits: [outfit, { ...outfit, key: 'two' }],
  })
  const renderCard = () => renderToStaticMarkup(
    createElement(QueryClientProvider, { client: queryClient },
      createElement(StaticRouter, { location: '/' }, createElement(TodayPickCard, { date })),
    ),
  )
  const html = renderCard()
  assert.match(html, /第 1 套，共 2 套/)
  assert.doesNotMatch(html, /搭配单品|3\s*件/)
  const list = html.match(/<ul\b[^>]*>(.*?)<\/ul>/s)?.[1]
  assert.ok(list)
  assert.doesNotMatch(list, /<img\b|<hr\b/)
  const rows = [...list.matchAll(/<button\b[^>]*>(.*?)<\/button>/gs)].map((m) => m[1].replace(/<[^>]+>/g, ''))
  assert.deepEqual(rows, ['上装酒红休闲衬衫', '下装墨绿工装裤', '无分类单品'])
  assert.match(html, /<\/ul><\/div><div class="today-pick-notes\b/)
  assert.equal(html.match(/这套可能偏冷/g)?.length, 1)

  queryClient.setQueryData(todayPickQueryOptions(date).queryKey, {
    status: 'ok', occasion: 'daily', outfits: [{ ...outfit, notes: [] }],
  })
  assert.doesNotMatch(renderCard(), /today-pick-notes/)
})

test('structured Home skeletons render accessible sticker-card markup', () => {
  const pickHtml = renderToStaticMarkup(createElement(TodayPickSkeleton))
  assert.match(pickHtml, /role="status"/)
  assert.match(pickHtml, /aria-busy="true"/)
  assert.match(pickHtml, /sticker-card home-shimmer/)
  assert.match(pickHtml, /collage-stage-skeleton/)
  assert.match(pickHtml, /today-pick-notes/)

  const guideHtml = renderToStaticMarkup(createElement(StarterGuideSkeleton))
  assert.match(guideHtml, /role="status"/)
  assert.match(guideHtml, /grid-cols-4/)

  const shelfHtml = renderToStaticMarkup(createElement(SavedOutfitsShelfSkeleton, { count: 2 }))
  assert.match(shelfHtml, /存过的搭配/)
  assert.equal((shelfHtml.match(/w-\[152px\]/g) || []).length, 2)

  const bootstrapHtml = renderToStaticMarkup(createElement(HomeBootstrapSkeleton))
  assert.match(bootstrapHtml, /aria-label="正在加载今日页面"/)
  assert.doesNotMatch(bootstrapHtml, /sticker-badge-dark/)
  assert.match(bootstrapHtml, /weather-shimmer/)
  assert.match(bootstrapHtml, /正在加载今日推荐/)
})

test('WeatherCard loading state mirrors expandable right column without layout collapse', () => {
  const loadingExpandable = renderToStaticMarkup(
    createElement(WeatherCard, {
      hasCity: true,
      cityName: '上海',
      isLoading: true,
      isError: false,
      expandable: true,
      onRetry: () => {},
    }),
  )
  assert.match(loadingExpandable, /role="status"/)
  assert.match(loadingExpandable, /上海 · 正在同步天气…/)
  assert.match(loadingExpandable, /weather-shimmer/)
  assert.match(loadingExpandable, /<svg[^>]*lucide-chevron-down/)

  const loadingStatic = renderToStaticMarkup(
    createElement(WeatherCard, {
      hasCity: true,
      cityName: '上海',
      isLoading: true,
      isError: false,
      expandable: false,
      onRetry: () => {},
    }),
  )
  assert.doesNotMatch(loadingStatic, /lucide-chevron-down/)
})

test('OutfitCollagePreview enables eager high-priority loading only when priority is set', () => {
  const items = [
    { id: 'i1', name: '白T', slot: 'top', image_urls: { medium: '/img/top.webp' } },
  ]
  const eagerHtml = renderToStaticMarkup(
    createElement(OutfitCollagePreview, { items, background: 'grid_dark', priority: true }),
  )
  assert.match(eagerHtml, /loading="eager"/)
  assert.match(eagerHtml, /fetchpriority="high"/)
  assert.doesNotMatch(eagerHtml, /loading="lazy"/)

  const lazyHtml = renderToStaticMarkup(
    createElement(OutfitCollagePreview, { items, background: 'grid_dark' }),
  )
  assert.match(lazyHtml, /loading="lazy"/)
  assert.doesNotMatch(lazyHtml, /loading="eager"/)
  assert.doesNotMatch(lazyHtml, /fetchpriority=/)
})

test('Home loading pipeline eliminates waterfalls, bare 300px boxes, and occasion-switch flashes', () => {
  const read = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8')
  const app = read('src/App.tsx')
  const shell = read('src/components/layout/AppShell.tsx')
  const home = read('src/pages/Home/HomePage.tsx')
  const pick = read('src/components/wear/TodayPickCard.tsx')
  const css = read('src/styles/globals.css')

  assert.match(app, /import HomePage from '\.\/pages\/Home\/HomePage'/)
  assert.doesNotMatch(app, /lazyWithReload\(\(\) => import\('\.\/pages\/Home\/HomePage'\)\)/)
  assert.match(shell, /HomeBootstrapSkeleton/)
  assert.match(shell, /hasSessionHint/)
  assert.match(home, /qc\.prefetchQuery\(todayPickQueryOptions\(today, undefined\)\)/)
  assert.match(home, /TodayPickSkeleton/)
  assert.match(home, /SavedOutfitsShelfSkeleton/)
  assert.doesNotMatch(home, /MM\.dd EEE/)
  assert.doesNotMatch(home, /sticker-badge-dark/)
  assert.doesNotMatch(home, /h-\[300px\]/)
  assert.match(pick, /placeholderData:\s*keepPreviousData/)
  assert.match(pick, /TodayPickSkeleton/)
  assert.match(pick, /collectOutfitPreloadUrls/)
  assert.match(pick, /key=\{`collage-\$\{outfit\.key\}`\}/)
  assert.match(pick, /key=\{`copy-\$\{outfit\.key\}`\}/)
  assert.doesNotMatch(pick, /h-\[300px\]/)
  assert.match(css, /\.home-shimmer::after/)
})
