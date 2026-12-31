import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  esbuild: { jsx: 'automatic' },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})

const {
  countSelectedBySlot,
  filterAndSortPickerItems,
  hasWearItemSetChanged,
  itemSlotKey,
  itemThumbUrl,
  resolveWearEditorTitle,
} = await vite.ssrLoadModule('/src/lib/wearPicker.ts')

after(async () => {
  await vite.close()
})

const catalog = [
  {
    id: 'top-new',
    name: '新买白T',
    brand: 'UNIQLO',
    category: { id: 111, name_zh: '短袖T恤', slot: 'top' },
    wear_count: 1,
    last_worn_at: '2026-12-20',
    created_at: '2026-12-28T08:00:00Z',
    image_urls: { thumb: '/t/top-new.webp' },
  },
  {
    id: 'top-fav',
    name: '常穿卫衣',
    brand: 'Carhartt',
    category: { id: 121, name_zh: '卫衣', slot: 'top' },
    wear_count: 18,
    last_worn_at: '2026-12-27',
    created_at: '2026-09-01T08:00:00Z',
    image_urls: { thumb: '/t/top-fav.webp' },
  },
  {
    id: 'bottom-recent',
    name: '直筒牛仔裤',
    brand: 'Levi',
    category: { id: 211, name_zh: '牛仔裤', slot: 'bottom' },
    wear_count: 9,
    last_worn_at: '2026-12-29',
    created_at: '2026-10-05T08:00:00Z',
    image_urls: { thumb: '/t/bottom.webp' },
  },
  {
    id: 'shoes-unused',
    name: '德训鞋',
    brand: 'Adidas',
    category: { id: 511, name_zh: '运动鞋', slot: 'shoes' },
    wear_count: 0,
    last_worn_at: null,
    created_at: '2026-12-29T09:00:00Z',
    image_urls: { thumb: '/t/shoes.webp' },
  },
]

test('filterAndSortPickerItems sorts by frequent, recent, and newest', () => {
  assert.deepEqual(
    filterAndSortPickerItems(catalog, { sort: 'frequent' }).map((i) => i.id),
    ['top-fav', 'bottom-recent', 'top-new', 'shoes-unused'],
  )
  assert.deepEqual(
    filterAndSortPickerItems(catalog, { sort: 'recent' }).map((i) => i.id),
    ['bottom-recent', 'top-fav', 'top-new', 'shoes-unused'],
  )
  assert.deepEqual(
    filterAndSortPickerItems(catalog, { sort: 'newest' }).map((i) => i.id),
    ['shoes-unused', 'top-new', 'bottom-recent', 'top-fav'],
  )
})

test('filterAndSortPickerItems combines slot, search, and full weather-suitable set', () => {
  const suitable = new Set(['top-fav', 'bottom-recent'])
  assert.deepEqual(
    filterAndSortPickerItems(catalog, { slot: 'top', onlySuitable: true, suitableIds: suitable }).map((i) => i.id),
    ['top-fav'],
  )
  assert.deepEqual(
    filterAndSortPickerItems(catalog, { slot: 'top', onlySuitable: false, suitableIds: suitable }).map((i) => i.id),
    ['top-fav', 'top-new'],
  )
  assert.deepEqual(
    filterAndSortPickerItems(catalog, { search: 'carhartt' }).map((i) => i.id),
    ['top-fav'],
  )
  assert.deepEqual(
    filterAndSortPickerItems(catalog, { search: '牛仔' }).map((i) => i.id),
    ['bottom-recent'],
  )
})

test('PickerNoResults clears search, category and temperature in one click', async () => {
  const { PickerNoResults } = await vite.ssrLoadModule('/src/components/wear/PickerNoResults.tsx')
  const filters = { search: '牛仔', slot: 'bottom', onlySuitable: true, suitableIds: new Set(['top-fav']) }
  assert.equal(filterAndSortPickerItems(catalog, filters).length, 0)

  const view = PickerNoResults({
    setSearch: (value) => { filters.search = value },
    setSlot: (value) => { filters.slot = value },
    setOnlySuitable: (value) => { filters.onlySuitable = value },
  })
  assert.match(renderToStaticMarkup(view), /没有符合条件的单品/)
  const buttons = view.props.children.filter((child) => child.type === 'button')
  assert.equal(buttons.length, 1)
  assert.equal(buttons[0].props.children, '清空筛选')
  buttons[0].props.onClick()
  assert.equal(filterAndSortPickerItems(catalog, filters).length, catalog.length)
})

test('countSelectedBySlot, itemSlotKey, itemThumbUrl handle both full and brief items', () => {
  const mixed = [
    catalog[0],
    { id: 'archived-top', name: '旧毛衣', slot: 'top', thumb_url: '/t/old.webp' },
    catalog[2],
  ]
  assert.deepEqual(countSelectedBySlot(mixed), { top: 2, bottom: 1 })
  assert.equal(itemSlotKey(mixed[1]), 'top')
  assert.equal(itemThumbUrl(mixed[1]), '/t/old.webp')
  assert.equal(itemThumbUrl(catalog[0]), '/t/top-new.webp')
})

test('hasWearItemSetChanged compares item sets order-independently', () => {
  assert.equal(hasWearItemSetChanged(['a', 'b'], ['b', 'a']), false)
  assert.equal(hasWearItemSetChanged(['a', 'b'], ['a', 'b', 'c']), true)
  assert.equal(hasWearItemSetChanged(['a', 'b'], ['a', 'c']), true)
  assert.equal(hasWearItemSetChanged(['a'], []), true)
})

test('resolveWearEditorTitle reflects mode, date, and log type', () => {
  assert.equal(
    resolveWearEditorTitle({ mode: 'customize', wornDate: '2026-12-29', today: '2026-12-29', logType: 'actual' }),
    '微调今日穿搭',
  )
  assert.equal(
    resolveWearEditorTitle({ mode: 'edit', wornDate: '2026-12-29', today: '2026-12-29', logType: 'actual' }),
    '编辑今日 OOTD',
  )
  assert.equal(
    resolveWearEditorTitle({ mode: 'edit', wornDate: '2026-12-29', today: '2026-12-29', logType: 'planned' }),
    '编辑今日计划',
  )
  assert.equal(
    resolveWearEditorTitle({ mode: 'edit', wornDate: '2026-12-23', today: '2026-12-29', logType: 'actual' }),
    '编辑穿搭记录',
  )
  assert.equal(
    resolveWearEditorTitle({ mode: 'edit', wornDate: '2026-12-31', today: '2026-12-29', logType: 'planned' }),
    '编辑计划穿搭',
  )
})

test('HomePage, CalendarPage, and StarterGuide remove inline item pickers and pick=items navigation', () => {
  const home = readFileSync(resolve(process.cwd(), 'src/pages/Home/HomePage.tsx'), 'utf-8')
  const cal = readFileSync(resolve(process.cwd(), 'src/pages/Calendar/CalendarPage.tsx'), 'utf-8')
  const guide = readFileSync(resolve(process.cwd(), 'src/components/wardrobe/StarterGuide.tsx'), 'utf-8')

  assert.equal(home.includes('挑单品'), false)
  assert.equal(home.includes('WearItemPicker'), false)
  assert.equal(home.includes('WearLogEditorSheet'), true)
  assert.equal(cal.includes('挑单品'), false)
  assert.equal(cal.includes('WearItemPicker'), false)
  assert.equal(cal.includes('WearLogEditorSheet'), true)
  assert.equal(guide.includes('pick=items'), false)
  assert.equal(guide.includes('WearLogEditorSheet'), true)
})

test('TodayPickCard does not repeat weather band or temperature copy', () => {
  const card = readFileSync(resolve(process.cwd(), 'src/components/wear/TodayPickCard.tsx'), 'utf-8')
  assert.equal(card.includes('BandSticker'), false)
  assert.equal(card.includes('按今天'), false)
  assert.equal(card.includes('温度略有偏差'), false)
  assert.equal(card.includes('今天需要外套'), false)
  assert.equal(card.includes('formatTempRange'), false)
  assert.equal(card.includes('SortSelect'), false)
  assert.equal(card.includes('今天的场合'), false)
})

test('WearItemPicker search input matches SortSelect height (34px) and footer omits cancel button', () => {
  const picker = readFileSync(resolve(process.cwd(), 'src/components/wear/WearItemPicker.tsx'), 'utf-8')
  const primitives = readFileSync(resolve(process.cwd(), 'src/components/ui/primitives.tsx'), 'utf-8')
  assert.equal(primitives.includes('h-[34px]'), true)
  assert.equal(picker.includes('className="input block h-[34px] py-0 pl-9 pr-8 text-body-sm"'), true)
  assert.equal(picker.includes('>取消<'), false)
})
