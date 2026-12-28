import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})

const { isChunkLoadError, appErrorCopy } = await vite.ssrLoadModule('/src/lib/lazyWithReload.ts')

after(async () => {
  await vite.close()
})

test('chunk load failures keep the refresh-after-update copy', () => {
  const err = new Error('Failed to fetch dynamically imported module: /assets/HomePage.js')
  assert.equal(isChunkLoadError(err), true)
  assert.deepEqual(appErrorCopy(err), {
    title: '页面已更新',
    body: '刷新后即可继续使用。',
    action: '立即刷新',
  })
})

test('runtime crashes hide the raw exception and ask for a reload', () => {
  const err = new TypeError("Cannot read properties of undefined (reading 'length')")
  assert.equal(isChunkLoadError(err), false)
  assert.deepEqual(appErrorCopy(err), {
    title: '页面暂时打不开',
    body: '刷新后再试一次。',
    action: '重新加载',
  })
})
