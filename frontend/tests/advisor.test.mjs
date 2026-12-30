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
const {
  computeHistoryOpenScrollTop,
  computeSendScrollTop,
  computeTurnSpacerHeight,
} = await vite.ssrLoadModule('/src/lib/assistantScroll.ts')
const {
  DEFAULT_ASSISTANT_THINKING_DEPTH,
  THINKING_DEPTH_OPTIONS,
  resolveThinkingDepth,
  thinkingDepthOption,
} = await vite.ssrLoadModule('/src/lib/thinkingDepth.ts')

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

test('thinkingDepth helpers expose four native levels and default to high', () => {
  assert.equal(DEFAULT_ASSISTANT_THINKING_DEPTH, 'high')
  assert.deepEqual(
    THINKING_DEPTH_OPTIONS.map((o) => [o.key, o.label]),
    [
      ['off', '关闭'],
      ['low', '低'],
      ['high', '高'],
      ['max', '最高'],
    ],
  )
  assert.equal(resolveThinkingDepth('off'), 'off')
  assert.equal(resolveThinkingDepth('none'), 'off')
  assert.equal(resolveThinkingDepth('LOW'), 'low')
  assert.equal(resolveThinkingDepth('max'), 'max')
  assert.equal(resolveThinkingDepth('medium'), 'high')
  assert.equal(resolveThinkingDepth(undefined), 'high')
  assert.equal(thinkingDepthOption('max').label, '最高')
})

test('AssistantChat places the thinking depth dropdown next to 参考图 and sends thinking_depth', () => {
  const src = readFileSync(resolve(process.cwd(), 'src/components/assistant/AssistantChat.tsx'), 'utf-8')
  const refIdx = src.indexOf('<span>参考图</span>')
  const menuIdx = src.indexOf('<DropdownMenu.Root')
  assert.ok(refIdx > 0 && menuIdx > refIdx, 'thinking depth dropdown must follow the 参考图 button')
  assert.ok(src.includes('modal={false}'), 'dropdown should avoid body scroll-lock conflict with BottomSheet')
  assert.ok(src.includes('<DropdownMenu.Portal>'), 'dropdown menu must portal outside the transformed sheet')
  assert.ok(src.includes('side="top"'), 'dropdown menu should open upward above the composer')
  assert.ok(src.includes('thinking_depth: thinkingDepth'), 'streamMessage must send selected thinking_depth')
  assert.ok(
    src.includes('assistant_thinking_depth: next'),
    'selecting a thinking depth should persist assistant_thinking_depth',
  )
})

test('StylingPage is mix-only and AssistantChat outfit cards support wear-today logging', () => {
  const stylingSrc = readFileSync(resolve(process.cwd(), 'src/pages/Styling/StylingPage.tsx'), 'utf-8')
  assert.equal(stylingSrc.includes('搭配推荐'), false)
  assert.equal(stylingSrc.includes('SegmentedTabs'), false)
  assert.equal(stylingSrc.includes('AiStylingPanel'), false)
  assert.ok(stylingSrc.includes('灵感试搭'))

  const chatSrc = readFileSync(resolve(process.cwd(), 'src/components/assistant/AssistantChat.tsx'), 'utf-8')
  assert.ok(chatSrc.includes('wearSuggestedOutfit'))
  const wear = chatSrc.slice(chatSrc.indexOf('async function wearSuggestedOutfit'), chatSrc.indexOf('async function acceptProposal'))
  assert.match(wear, /item_ids:\s*outfit\.items\.map\(/)
  assert.match(wear, /occasions:\s*outfit\.occasions/)
  assert.match(wear, /matching_outfit_id:\s*outfit\.adopted_outfit_id/)
  assert.doesNotMatch(wear, /\boutfit_id:/, 'saved outfits may have changed since the suggestion')
  assert.ok(chatSrc.includes('今天穿'))
  assert.ok(chatSrc.includes('进画布'))
  assert.ok(chatSrc.includes('存画册'))
})

test('AdvisorSheet and AssistantChat render a unified violet header without a competing primary button', () => {
  const sheetSrc = readFileSync(resolve(process.cwd(), 'src/components/assistant/AdvisorSheet.tsx'), 'utf-8')
  assert.ok(sheetSrc.includes('tone="violet"'), 'AdvisorSheet should apply violet tone to BottomSheet')
  assert.ok(sheetSrc.includes('hideHandle'), 'AdvisorSheet should integrate grab handle inside the header')

  const chatSrc = readFileSync(resolve(process.cwd(), 'src/components/assistant/AssistantChat.tsx'), 'utf-8')
  const headerStart = chatSrc.indexOf('<motion.header')
  const headerEnd = chatSrc.indexOf('</motion.header>')
  assert.ok(headerStart > 0 && headerEnd > headerStart)
  const header = chatSrc.slice(headerStart, headerEnd)

  assert.ok(header.includes('advisor-sheet-header'), 'header should use unified violet top cap class')
  assert.ok(header.includes('advisor-session-trigger'), 'title and history switcher should merge into one left control')
  assert.match(header, /<h1[^>]*flex-1 min-w-0/, 'title heading should claim available width to prevent button shrink collapse')
  assert.match(header, /advisor-session-trigger[^"]*w-full min-w-0/, 'session switcher button should fill heading width cleanly')
  assert.ok(header.includes("aria-haspopup={isWide ? undefined : 'dialog'}"), 'only mobile opens a separate dialog')
  assert.ok(header.includes('历史对话'), 'header should keep history entry label')
  assert.ok(header.includes('笔记'), 'header should preserve text label for wardrobe notes')
  assert.equal(header.includes('sessions.length'), false, 'header must not display history session count')
  assert.equal(header.includes('notesCount'), false, 'header must not display wardrobe notes count')
  assert.ok(header.includes('SquarePen'), 'new chat action should use SquarePen icon')
  assert.ok(header.includes('disabled={!canStartNewChat}'), 'new chat should disable when already on a clean chat')
  assert.equal(header.includes('btn-primary'), false, 'header must not use btn-primary and compete with Send')
})

test('computeTurnSpacerHeight reserves only enough space to keep the live prompt at the top and collapses once answer overflows', () => {
  // Short prompt + loading bubble inside 580px viewport (16px top/bottom padding)
  assert.equal(
    computeTurnSpacerHeight({
      viewportHeight: 580,
      topPadding: 16,
      bottomPadding: 16,
      turnContentHeight: 156,
    }),
    392,
  )
  // Once answer + outfit cards exceed usable viewport height, trailing spacer drops to 0
  assert.equal(
    computeTurnSpacerHeight({
      viewportHeight: 580,
      topPadding: 16,
      bottomPadding: 16,
      turnContentHeight: 1120,
    }),
    0,
  )
  // Never produces negative height on tiny viewports (e.g. mobile keyboard open)
  assert.equal(
    computeTurnSpacerHeight({
      viewportHeight: 20,
      topPadding: 16,
      bottomPadding: 16,
      turnContentHeight: 140,
    }),
    0,
  )
})

test('computeSendScrollTop aligns normal turns near viewport top while keeping tall prompts loading card visible', () => {
  // Turn 1: prompt starts at topPadding=16, lands cleanly at 0
  assert.equal(
    computeSendScrollTop({
      scrollHeight: 580,
      viewportHeight: 580,
      topPadding: 16,
      bottomPadding: 16,
      turnStart: 16,
      turnEnd: 172,
    }),
    0,
  )
  // Turn 2+: previous history above (turnStart=1416), spacer makes scrollHeight=1980
  // -> maxScroll=1400 === turnStart - topPadding, keeping Q2 at the top so A2 unfolds below with zero jump
  assert.equal(
    computeSendScrollTop({
      scrollHeight: 1980,
      viewportHeight: 580,
      topPadding: 16,
      bottomPadding: 16,
      turnStart: 1416,
      turnEnd: 1572,
    }),
    1400,
  )
  // Tall prompt (e.g. reference photo) in a half-height sheet (340px): keep loading card visible at bottom
  assert.equal(
    computeSendScrollTop({
      scrollHeight: 1810,
      viewportHeight: 340,
      topPadding: 16,
      bottomPadding: 16,
      turnStart: 1416,
      turnEnd: 1794,
    }),
    1470,
  )
})

test('computeHistoryOpenScrollTop opens long replies at the start of the latest turn and clamps short replies to bottom', () => {
  // Multi-turn history where last Q is short (62px) and last A is long (1200px)
  assert.equal(
    computeHistoryOpenScrollTop({
      scrollHeight: 2700,
      viewportHeight: 580,
      topPadding: 16,
      lastUserTop: 1416,
      lastAssistantTop: 1478,
    }),
    1400,
  )
  // Multi-turn history where last Q has a tall photo (260px > 35% of 580px): align straight to assistant answer top
  assert.equal(
    computeHistoryOpenScrollTop({
      scrollHeight: 2900,
      viewportHeight: 580,
      topPadding: 16,
      lastUserTop: 1416,
      lastAssistantTop: 1676,
    }),
    1660,
  )
  // Short last turn clamps cleanly to bottom (maxScroll = 1600 - 580 = 1020)
  assert.equal(
    computeHistoryOpenScrollTop({
      scrollHeight: 1600,
      viewportHeight: 580,
      topPadding: 16,
      lastUserTop: 1416,
      lastAssistantTop: 1478,
    }),
    1020,
  )
  // Single-turn history with long answer starts right at the top (0)
  assert.equal(
    computeHistoryOpenScrollTop({
      scrollHeight: 1500,
      viewportHeight: 580,
      topPadding: 16,
      lastUserTop: 16,
      lastAssistantTop: 78,
    }),
    0,
  )
  // Session ending in an unanswered user message falls back to bottom
  assert.equal(
    computeHistoryOpenScrollTop({
      scrollHeight: 1200,
      viewportHeight: 580,
      topPadding: 16,
      lastUserTop: null,
      lastAssistantTop: null,
    }),
    620,
  )
})

test('AssistantChat does not unconditionally jump to bottom on message updates and keeps stable message keys', () => {
  const src = readFileSync(resolve(process.cwd(), 'src/components/assistant/AssistantChat.tsx'), 'utf-8')
  assert.equal(
    src.includes('el.scrollTop = messages.length ? el.scrollHeight : 0'),
    false,
    'AssistantChat must not unconditionally force scrollTop to scrollHeight whenever messages change',
  )
  assert.ok(src.includes('computeTurnSpacerHeight'), 'AssistantChat should reserve live turn space cleanly')
  assert.ok(src.includes('computeSendScrollTop'), 'AssistantChat should scroll explicitly on send')
  assert.ok(src.includes('computeHistoryOpenScrollTop'), 'AssistantChat should anchor history sessions on first load')
  assert.ok(src.includes('const msgKey = m.clientKey ?? m.id'), 'message list should use stable clientKey across onDone/refetch')
  assert.ok(src.includes('pendingSessionScrollRef'), 'history scroll should only run once per session switch')
})
