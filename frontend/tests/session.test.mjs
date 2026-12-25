import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { AxiosError, isCancel } from 'axios'

const storage = new Map()
globalThis.sessionStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
}
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
const { default: api, queryClient, getAccessToken, changeSession } = await vite.ssrLoadModule('/src/api/client.ts')
const { authApi, itemsApi, meApi } = await vite.ssrLoadModule('/src/api/index.ts')
const { useAiJobStore } = await vite.ssrLoadModule('/src/stores/aiJobStore.ts')
const { useCanvasStore } = await vite.ssrLoadModule('/src/stores/canvasStore.ts')

after(async () => {
  queryClient.clear()
  await vite.close()
})

function response(config, data) {
  return { config, status: 200, data, headers: {}, statusText: 'OK' }
}

beforeEach(() => {
  changeSession('token-A', 'A')
  queryClient.setQueryData(['me'], { id: 'A', portrait: 'private' })
  queryClient.setQueryData(['items'], ['A-shirt'])
  useCanvasStore.getState().setMeta({ name: 'A-outfit', outfitId: 'A-id' })
  useAiJobStore.getState().trackJob('A-job')
  useAiJobStore.getState().setLastSuggestionId('A-suggestion')
})

function assertCleared() {
  assert.equal(queryClient.getQueryCache().getAll().length, 0)
  assert.equal(useCanvasStore.getState().outfitId, undefined)
  assert.equal(useCanvasStore.getState().name, '')
  assert.deepEqual(useAiJobStore.getState().trackedIds, [])
  assert.equal(useAiJobStore.getState().lastSuggestionId, null)
  assert.equal(storage.has('dc:ai_tracked_jobs'), false)
  assert.equal(storage.has('dc:ai_last_suggestion'), false)
}

test('logout clears private state even if server logout fails', async () => {
  api.defaults.adapter = async () => { throw new Error('offline') }
  await assert.rejects(authApi.logout(), /offline/)
  assertCleared()
  assert.equal(getAccessToken(), null)
})

for (const method of ['login', 'register']) {
  test(method + ' rejects old responses and fetches the new profile', async () => {
    let resolveOld
    api.defaults.adapter = async (config) => {
      if (config.url.startsWith('/auth/')) return response(config, { access_token: 'token-B', user: { id: 'B' } })
      if (config.headers.Authorization === 'Bearer token-A') {
        return new Promise(resolve => { resolveOld = () => resolve(response(config, { id: 'A' })) })
      }
      assert.equal(config.headers.Authorization, 'Bearer token-B')
      return response(config, { id: 'B' })
    }
    const pending = meApi.get()
    await authApi[method]({ email: 'b@example.com', password: 'test-only' })
    assertCleared()
    resolveOld()
    await assert.rejects(pending, isCancel)
    const profile = await queryClient.fetchQuery({ queryKey: ['me'], queryFn: meApi.get })
    assert.equal(profile.id, 'B')
  })
}

test('a refresh for another account cannot replay a mutation', async () => {
  let attempts = 0
  let redirect
  globalThis.window = { location: { replace: (url) => { redirect = url } } }
  api.defaults.adapter = async (config) => {
    if (config.url === '/auth/refresh') return response(config, { access_token: 'token-B', user: { id: 'B' } })
    attempts++
    throw new AxiosError('expired', 'ERR_BAD_REQUEST', config, null, { status: 401 })
  }
  await assert.rejects(itemsApi.patch('A-shirt', { name: 'edit' }), isCancel)
  assert.equal(attempts, 1)
  assert.equal(redirect, '/')
  assertCleared()
})

test('a missing job is removed from both polling and the active job display', () => {
  const state = useAiJobStore.getState
  state().ingestJobs([], ['A-job'])
  assert.deepEqual(state().trackedIds, [])
  assert.equal(state().jobsById['A-job'], undefined)
  assert.equal(storage.has('dc:ai_tracked_jobs'), false)
})

test('all jobs over the 40 ID request size are followed to completion', async () => {
  const { fetchTrackedJobs } = await vite.ssrLoadModule('/src/hooks/useGlobalJobMonitor.ts')
  const state = useAiJobStore.getState
  state().trackJobs(Array.from({ length: 80 }, (_, i) => ({ id: 'job-' + i })))
  const requests = []
  api.defaults.adapter = async (config) => {
    const ids = config.params.ids.split(',')
    requests.push([ids.length, config.params.active])
    return response(config, { jobs: ids.map(id => ({ id, status: 'succeeded' })) })
  }
  const { jobs, queriedIds } = await fetchTrackedJobs(state().trackedIds)
  assert.deepEqual(requests, [[40, true], [40, undefined], [1, undefined]])
  assert.equal(state().ingestJobs(jobs, queriedIds).newlyFinished.length, 81)
  assert.deepEqual(state().trackedIds, [])
  assert.ok(Object.values(state().jobsById).every(j => j.status === 'succeeded'))
})

test('a completed child job is not reactivated by its parent in the same poll', () => {
  const state = useAiJobStore.getState
  state().trackJob('child')
  state().ingestJobs([
    { id: 'child', status: 'succeeded', job_type: 'attribute_recognition' },
    { id: 'A-job', status: 'succeeded', job_type: 'segmentation', result: { attribute_job_id: 'child' } },
  ], ['A-job', 'child'])
  assert.deepEqual(state().trackedIds, [])
})

test('rendering requires a saved canvas matching the selected outfit', async () => {
  const { canRenderOutfit } = await vite.ssrLoadModule('/src/stores/canvasStore.ts')
  const state = useCanvasStore.getState
  state().setLayers([{ clientId: 'x', item_id: 'shirt' }], false)
  assert.equal(canRenderOutfit(state(), 'A-id'), true)
  assert.equal(canRenderOutfit(state(), 'another-id'), false)
  state().removeLayer('x')
  assert.equal(canRenderOutfit(state(), 'A-id'), false)
  state().setLayers([{ clientId: 'y', item_id: 'coat' }], false)
  state().setMeta({ occasions: ['sport'] })
  assert.equal(canRenderOutfit(state(), 'A-id'), false)
})
