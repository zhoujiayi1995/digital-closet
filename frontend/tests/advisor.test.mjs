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
  autoSheetMaxHeight,
  dragAutoSheet,
  dragSheet,
  settleAutoSheet,
  settleSheet,
  sheetMetrics,
} = await vite.ssrLoadModule('/src/lib/sheetSnap.ts')
const { advisorIntentFromParams } = await vite.ssrLoadModule('/src/lib/advisorIntent.ts')
const { bodyToBlocks } = await vite.ssrLoadModule('/src/lib/assistantBody.ts')

const { AssistantMessageBody } = await vite.ssrLoadModule('/src/components/assistant/AssistantMessageBody.tsx')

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

test('wardrobe note delete runs immediately without a second confirmation', () => {
  const src = readFileSync(resolve(process.cwd(), 'src/components/assistant/WardrobeNotesDrawer.tsx'), 'utf-8')
  assert.equal(src.includes('确认删'), false)
  assert.equal(src.includes('确认删除这条笔记？'), false)
  assert.equal(src.includes('confirmDeleteId'), false)
  assert.match(src, /删除[\s\S]*void removeNote\(note\.id\)/)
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

test('bodyToBlocks renders structured spans as item chips without exposing ids', () => {
  const oldShirt = { id: '01a2ad5d-7e45-7967-901c-7dce9adc57d5', name: '浅灰雪纺衬衫' }
  const newShirt = { id: '01a2ad5d-7d91-7202-8d38-4ca17f496134', name: '浅灰雪纺衬衫' }
  const blocks = bodyToBlocks(
    {
      blocks: [
        {
          type: 'paragraph',
          spans: [
            { type: 'text', text: '你衣柜里有两件同名衬衫：' },
            { type: 'item', item_id: oldShirt.id },
            { type: 'text', text: '和' },
            { type: 'item', item_id: newShirt.id },
            { type: 'text', text: '。' },
          ],
        },
        {
          type: 'ordered_list',
          items: [
            {
              spans: [
                { type: 'text', text: '通勤用', marks: ['strong'] },
                { type: 'item', item_id: newShirt.id },
              ],
            },
          ],
        },
      ],
    },
    [oldShirt, newShirt],
  )

  assert.equal(blocks[0].type, 'paragraph')
  assert.deepEqual(blocks[0].children, [
    { type: 'text', text: '你衣柜里有两件同名衬衫：' },
    { type: 'item_chip', item: oldShirt },
    { type: 'text', text: '和' },
    { type: 'item_chip', item: newShirt },
    { type: 'text', text: '。' },
  ])
  assert.equal(blocks[1].type, 'ordered_list')
  assert.deepEqual(blocks[1].items[0][0].children, [
    { type: 'strong', children: [{ type: 'text', text: '通勤用' }] },
    { type: 'item_chip', item: newShirt },
  ])
  const visible = JSON.stringify(blocks)
  assert.equal(visible.includes(oldShirt.id), true)
  assert.equal(
    blocks[0].children
      .flatMap((node) => (node.type === 'text' ? [node.text] : []))
      .join('')
      .includes(oldShirt.id),
    false,
  )
})

test('legacy cached text hides item markers and never uses another turn’s aliases', () => {
  const id = '11111111-1111-1111-1111-111111111111'
  const html = renderToStaticMarkup(createElement(AssistantMessageBody, {
    content: '穿白衬衫[[item:' + id + ']]，也可以穿`i01`。[[i02]]',
    referencedItems: [{ id, name: '新一轮的牛仔裤' }],
    onOpenItem: () => {},
  }))
  assert.match(html, /穿白衬衫，也可以穿该单品。/)
  assert.doesNotMatch(html, /\[\[|11111111|牛仔裤|<button/)
})

test('history links live items while rendering deleted item snapshots as plain text', () => {
  const shirt = { id: '11111111-1111-1111-1111-111111111111', name: '白衬衫' }
  const html = renderToStaticMarkup(createElement(AssistantMessageBody, {
    content: '白衬衫配黑西裤。',
    body: { blocks: [{ type: 'paragraph', spans: [
      { type: 'item', item_id: shirt.id },
      { type: 'text', text: '配黑西裤。' },
    ] }] },
    referencedItems: [shirt],
    onOpenItem: () => {},
  }))
  assert.equal(html.match(/<button/g)?.length, 1)
  assert.match(html, /<span>白衬衫<\/span>.*<\/button>配黑西裤。/)
  assert.ok(!html.includes(shirt.id))
})
