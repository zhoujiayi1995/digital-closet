import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})

const { formatTempRange, roundTemp } = await vite.ssrLoadModule('/src/lib/temperature.ts')

after(async () => {
  await vite.close()
})

test('formatTempRange keeps the tilde apart from minus signs', () => {
  assert.equal(formatTempRange(-13.6, -5.8), '-14 ~ -6°')
  assert.equal(formatTempRange(-3, 4), '-3 ~ 4°')
  assert.equal(formatTempRange(18.4, 25.5, '°C'), '18 ~ 26°C')
})

test('temperature helpers handle missing readings and negative zero', () => {
  assert.equal(formatTempRange(undefined, 5), '-- ~ 5°')
  assert.equal(roundTemp(null), '--')
  assert.equal(roundTemp(Number.NaN), '--')
  assert.equal(roundTemp(-0.4), '0')
})
