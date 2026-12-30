import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createServer } from 'vite'

const read = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8')

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})

const { describeItemAiConfirm } = await vite.ssrLoadModule('/src/lib/uploadConsent.ts')

after(async () => {
  await vite.close()
})

test('describeItemAiConfirm returns accurate copy for resegment and recognize flows', () => {
  assert.deepEqual(
    describeItemAiConfirm({ kind: 'resegment', cloudSeg: true, cloudAttr: true }),
    {
      title: '使用云端 AI 重新抠图？',
      description: '将单品图片发送给第三方 AI 服务重新抠图，并在完成后自动识别属性，是否继续？',
      hint: '原始图片会被保留，完成后可随时在抠图与原图间切换',
      confirmLabel: '开始抠图',
      busyLabel: '正在提交...',
    },
  )

  assert.equal(
    describeItemAiConfirm({ kind: 'resegment', cloudSeg: true, cloudAttr: false }).description,
    '将单品图片发送给第三方 AI 服务重新抠图去背景，是否继续？',
  )

  assert.equal(
    describeItemAiConfirm({ kind: 'resegment', cloudSeg: false, cloudAttr: true }).description,
    '重新抠图完成后，将单品图片发送给第三方 AI 服务识别属性，是否继续？',
  )

  assert.deepEqual(describeItemAiConfirm({ kind: 'recognize' }), {
    title: '使用云端 AI 识别属性？',
    description: '将单品图片发送给第三方 AI 服务识别品类、颜色、厚薄与材质，是否继续？',
    hint: '识别完成后将自动刷新当前单品信息',
    confirmLabel: '开始识别',
    busyLabel: '正在提交...',
  })
})

test('ItemDetailPage uses custom violet ConfirmDialog instead of window.confirm for AI actions', () => {
  const src = read('src/pages/ItemDetail/ItemDetailPage.tsx')
  assert.equal(src.includes('window.confirm'), false, 'ItemDetailPage must not call native window.confirm')
  assert.match(src, /import\s+\{\s*ConfirmDialog\s*\}\s+from\s+'\.\.\/\.\.\/components\/ui\/ConfirmDialog'/)
  assert.match(src, /<ConfirmDialog\b[\s\S]*tone="violet"/)
  assert.match(src, /setAiConfirm\(\{\s*kind:\s*'resegment'/)
  assert.match(src, /setAiConfirm\(\{\s*kind:\s*'recognize'/)
  assert.match(src, /onConfirm=\{handleConfirmAiAction\}/)
})

test('ConfirmDialog supports violet tone and responsive mobile/widescreen sizing', () => {
  const src = read('src/components/ui/ConfirmDialog.tsx')
  assert.match(src, /tone\?:\s*'danger'\s*\|\s*'neutral'\s*\|\s*'violet'/)
  assert.match(src, /safe-dialog/)
  assert.match(src, /max-w-\[368px\]\s+md:max-w-\[420px\]/)
  assert.match(src, /p-5\s+md:p-6/)
  assert.match(src, /pt-\[max\(16px,env\(safe-area-inset-top\)\)\]/)
  assert.match(src, /pb-\[max\(16px,env\(safe-area-inset-bottom\)\)\]/)
  assert.match(src, /btn-violet min-h-\[44px\]/)
})

test('globals.css defines dark and light violet styles for ConfirmDialog and btn-violet busy state', () => {
  const css = read('src/styles/globals.css')
  assert.match(css, /\.confirm-dialog-surface\[data-tone='violet'\]/)
  assert.match(css, /\[data-theme='light'\]\s+\.confirm-dialog-surface\[data-tone='violet'\]/)
  assert.match(css, /\.confirm-dialog-stamp\[data-tone='violet'\]/)
  assert.match(css, /\.btn-violet\[aria-busy='true'\]:disabled/)
})
