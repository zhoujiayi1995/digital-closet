import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})

const {
  autoSheetMaxHeight,
  dragAutoSheet,
  dragSheet,
  settleAutoSheet,
  settleSheet,
  sheetMetrics,
} = await vite.ssrLoadModule('/src/lib/sheetSnap.ts')
const { advisorIntentFromParams } = await vite.ssrLoadModule('/src/lib/advisorIntent.ts')
const { parseAssistantMarkdown } = await vite.ssrLoadModule('/src/lib/assistantMarkdown.ts')

after(async () => {
  await vite.close()
})

test('sheet heights leave the page visible and never exceed a short viewport', () => {
  assert.deepEqual(sheetMetrics(900), { half: 558, full: 828 })
  const withKeyboard = sheetMetrics(400)
  assert.equal(withKeyboard.half, withKeyboard.full)
  assert.equal(autoSheetMaxHeight(900), 774)
})

test('dragging resizes above half and slides away below it', () => {
  const m = { half: 500, full: 800 }
  assert.deepEqual(dragSheet(650, m), { height: 650, y: 0 })
  assert.deepEqual(dragSheet(900, m), { height: 800, y: 0 })
  assert.deepEqual(dragSheet(300, m), { height: 500, y: 200 })
})

test('auto-height sheets clamp upward drag and settle by distance or fling', () => {
  assert.equal(dragAutoSheet(-40), 0)
  assert.equal(dragAutoSheet(120), 120)
  assert.equal(settleAutoSheet(50, 0, 300), 'open')
  assert.equal(settleAutoSheet(100, 0, 300), 'closed')
  assert.equal(settleAutoSheet(150, 0, 700), 'open')
  assert.equal(settleAutoSheet(170, 0, 700), 'closed')
  assert.equal(settleAutoSheet(20, 600, 500), 'closed')
  assert.equal(settleAutoSheet(220, -600, 500), 'open')
})

test('sheet settles by position, with flings taking priority', () => {
  const m = { half: 500, full: 800 }
  assert.equal(settleSheet(480, 0, m), 'half')
  assert.equal(settleSheet(700, 0, m), 'full')
  assert.equal(settleSheet(300, 0, m), 'closed')
  assert.equal(settleSheet(520, -900, m), 'full')
  assert.equal(settleSheet(780, 900, m), 'half')
  assert.equal(settleSheet(490, 900, m), 'closed')
})

test('history session delete runs immediately without a second confirmation', () => {
  const src = readFileSync(resolve(process.cwd(), 'src/components/assistant/AssistantSessionsSheet.tsx'), 'utf-8')
  assert.equal(src.includes('确认删'), false)
  assert.equal(src.includes('删除将同时清理本会话参考图'), false)
  assert.equal(src.includes('confirmDeleteId'), false)
  assert.match(src, /aria-label="删除对话"[\s\S]*void deleteSession\(s\.id\)/)
})

test('links to the former advisor page keep their item, prompt, photo and session', () => {
  const params = new URLSearchParams({
    item: 'i1',
    prompt: 'hello',
    session: 's1',
    attachment: 'a1',
    attachment_thumb: '/t.webp',
  })
  assert.deepEqual(advisorIntentFromParams(params), {
    item: 'i1',
    prompt: 'hello',
    session: 's1',
    attachment: { image_id: 'a1', thumb_url: '/t.webp', medium_url: '/t.webp' },
  })
  assert.deepEqual(advisorIntentFromParams(new URLSearchParams()), {})
})

test('parseAssistantMarkdown renders GFM, CJK emphasis, safe links, and deduplicated item chips', () => {
  const jacket = { id: '11111111-1111-1111-1111-111111111111', name: '黑色皮夹克' }
  const scarf = { id: '22222222-2222-2222-2222-222222222222', name: '蓝色羊毛围巾' }
  const lookup = {
    byId: new Map([
      [jacket.id, jacket],
      [scarf.id, scarf],
    ]),
    byAlias: { i01: jacket, i02: scarf },
  }

  const md = [
    '###一、今晚建议',
    '',
    '**先看今晚实际情况：**北京今天阴，推荐**「黑色皮夹克」**[[i01]]配`蓝色羊毛围巾`[[item:22222222-2222-2222-2222-222222222222]]，忽略不存在的[[i99]]。',
    '',
    '> 避免~~「旧款」~~与*太薄*内搭，查看[天气](https://weather.example)、[站内](/items/1)或[坏链接](javascript:alert(1))。',
    '',
    '| 部位 | 单品 |',
    '| --- | ---: |',
    '| 外套 | 黑色皮夹克[[i01]] |',
  ].join('\n')

  const blocks = parseAssistantMarkdown(md, lookup)
  assert.deepEqual(
    blocks.map((b) => b.type),
    ['heading', 'paragraph', 'blockquote', 'table'],
  )

  // Heading normalized without space
  assert.equal(blocks[0].level, 3)
  assert.deepEqual(blocks[0].children, [{ type: 'text', text: '一、今晚建议' }])

  // CJK bold with inner colon + deduplicated **「黑色皮夹克」**[[i01]] and `蓝色羊毛围巾`[[item:...]] + unknown [[i99]] stripped
  assert.deepEqual(blocks[1].children, [
    { type: 'strong', children: [{ type: 'text', text: '先看今晚实际情况：' }] },
    { type: 'text', text: '北京今天阴，推荐' },
    { type: 'item_chip', item: jacket },
    { type: 'text', text: '配' },
    { type: 'item_chip', item: scarf },
    { type: 'text', text: '，忽略不存在的。' },
  ])

  // Blockquote with CJK strikethrough, italic, safe link, and sanitized unsafe link
  const quotePara = blocks[2].children[0]
  assert.equal(quotePara.type, 'paragraph')
  assert.deepEqual(quotePara.children, [
    { type: 'text', text: '避免' },
    { type: 'del', children: [{ type: 'text', text: '「旧款」' }] },
    { type: 'text', text: '与' },
    { type: 'em', children: [{ type: 'text', text: '太薄' }] },
    { type: 'text', text: '内搭，查看' },
    { type: 'link', href: 'https://weather.example', children: [{ type: 'text', text: '天气' }] },
    { type: 'text', text: '、站内或[坏链接](javascript:alert(1))。' },
  ])

  // Table with alignment and inline item chip
  assert.equal(blocks[3].head[0][1].align, 'right')
  assert.deepEqual(blocks[3].body[0][1].children, [{ type: 'item_chip', item: jacket }])
})

test('parseAssistantMarkdown turns backtick-wrapped item markers into chips', () => {
  const oldShirt = { id: '01a2ad5d-7e45-7967-901c-7dce9adc57d5', name: '浅灰雪纺衬衫' }
  const newShirt = { id: '01a2ad5d-7d91-7202-8d38-4ca17f496134', name: '浅灰雪纺衬衫' }
  const lookup = {
    byId: new Map([
      [oldShirt.id, oldShirt],
      [newShirt.id, newShirt],
    ]),
    byAlias: { i01: oldShirt, i04: newShirt },
  }

  const md =
    '两件同名——`浅灰雪纺衬衫[[item:01a2ad5d-7e45-7967-901c-7dce9adc57d5]]`和新录入的 `浅灰雪纺衬衫[[i04]]`。默认用 `i04`，`i01` 可以轮换。普通代码 `雪纺` 保持原样。'
  const blocks = parseAssistantMarkdown(md, lookup)

  assert.equal(blocks.length, 1)
  assert.equal(blocks[0].type, 'paragraph')
  assert.deepEqual(blocks[0].children, [
    { type: 'text', text: '两件同名——' },
    { type: 'item_chip', item: oldShirt },
    { type: 'text', text: '和新录入的 ' },
    { type: 'item_chip', item: newShirt },
    { type: 'text', text: '。默认用 ' },
    { type: 'item_chip', item: newShirt },
    { type: 'text', text: '，' },
    { type: 'item_chip', item: oldShirt },
    { type: 'text', text: ' 可以轮换。普通代码 ' },
    { type: 'code_inline', text: '雪纺' },
    { type: 'text', text: ' 保持原样。' },
  ])
  const visible = blocks[0].children
    .flatMap((node) => (node.type === 'text' || node.type === 'code_inline' ? [node.text] : []))
    .join('')
  assert.equal(visible.includes('01a2ad5d-7e45-7967-901c-7dce9adc57d5'), false)
  assert.equal(visible.includes('[[item:'), false)
})
