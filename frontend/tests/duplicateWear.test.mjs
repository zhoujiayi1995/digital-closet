import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { AxiosError } from 'axios'

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
const { default: api, changeSession, queryClient } = await vite.ssrLoadModule('/src/api/client.ts')
const { wearApi } = await vite.ssrLoadModule('/src/api/index.ts')
const { useDuplicateWearPrompt } = await vite.ssrLoadModule('/src/stores/duplicateWearStore.ts')
const attempts = []
const duplicate = { code: 'DUPLICATE_WEAR_LOG', message: '这天已安排过该组合' }

beforeEach(() => {
  changeSession('test', 'A')
  attempts.length = 0
  api.defaults.adapter = async config => {
    attempts.push(config.url)
    if (!config.url.endsWith('force=true')) {
      throw new AxiosError('duplicate', 'ERR_BAD_REQUEST', config, null, { status: 409, data: { error: duplicate } })
    }
    return { config, status: 200, data: { id: 'log' }, headers: {}, statusText: 'OK' }
  }
})

after(async () => {
  queryClient.clear()
  await vite.close()
})

async function getPrompt() {
  await new Promise(resolve => setImmediate(resolve))
  const prompt = useDuplicateWearPrompt.getState()
  assert.equal(prompt?.message, duplicate.message)
  assert.equal(attempts.length, 1)
  return prompt
}

test('duplicate wear requires explicit consent and replays the same request only once', async () => {
  const request = wearApi.create({ log_type: 'planned', item_ids: ['i'] })
  const prompt = await getPrompt()
  prompt.answer(true)
  prompt.answer(true)
  assert.deepEqual(await request, { id: 'log' })
  assert.deepEqual(attempts, ['/wear-logs?force=false', '/wear-logs?force=true'])
  assert.equal(useDuplicateWearPrompt.getState(), null)
})

test('cancelling a duplicate edit keeps the caller on the existing non-success path', async () => {
  const request = wearApi.update('log', { item_ids: ['i'] })
  const prompt = await getPrompt()
  prompt.answer(false)
  await assert.rejects(request, /duplicate/)
  assert.deepEqual(attempts, ['/wear-logs/log?force=false'])
  assert.equal(useDuplicateWearPrompt.getState(), null)
})

test('changing accounts while a duplicate confirmation is open invalidates the old answer', async () => {
  const request = wearApi.confirm('log')
  const prompt = await getPrompt()
  changeSession('test2', 'B')
  prompt.answer(true)
  await assert.rejects(request, /duplicate/)
  assert.equal(useDuplicateWearPrompt.getState(), null)
  assert.deepEqual(attempts, ['/wear-logs/log/confirm?force=false'])
})
