import { after, test } from 'node:test'
import assert from 'node:assert/strict'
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
const { stripMarkdownPlain } = await vite.ssrLoadModule('/src/lib/markdownPlain.ts')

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

test('stripMarkdownPlain removes markdown syntax while keeping temperatures and normal text', () => {
  assert.equal(
    stripMarkdownPlain('**先看今晚实际情况**：北京今天阴，-9.5℃～-0.9℃...'),
    '先看今晚实际情况：北京今天阴，-9.5℃～-0.9℃...',
  )
  assert.equal(
    stripMarkdownPlain(
      '### 一、建议\n> 风大\n- **外套**：`黑色皮夹克`[[item:11111111-1111-1111-1111-111111111111]]\n- [围巾](https://x.test) ~~旧款~~ *新款*\n---',
    ),
    '一、建议 风大 外套：黑色皮夹克 围巾 旧款 新款',
  )
  assert.equal(
    stripMarkdownPlain('**先看今晚实际情况**：北京今天阴，**建议穿厚羽绒'),
    '先看今晚实际情况：北京今天阴，建议穿厚羽绒',
  )
  assert.equal(
    stripMarkdownPlain('温差 10~15℃，3 * 4 次，款式 my_coat_01，#OOTD'),
    '温差 10~15℃，3 * 4 次，款式 my_coat_01，#OOTD',
  )
})
