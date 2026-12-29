import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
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
const { default: api, queryClient, getAccessToken, changeSession, clearUserDataState } = await vite.ssrLoadModule('/src/api/client.ts')
const { authApi, itemsApi, meApi } = await vite.ssrLoadModule('/src/api/index.ts')
const { useAiJobStore } = await vite.ssrLoadModule('/src/stores/aiJobStore.ts')
const { useCanvasStore } = await vite.ssrLoadModule('/src/stores/canvasStore.ts')
const { useUploadStore } = await vite.ssrLoadModule('/src/stores/uploadStore.ts')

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
})

function assertCleared() {
  assert.equal(queryClient.getQueryCache().getAll().length, 0)
  assert.equal(useCanvasStore.getState().outfitId, undefined)
  assert.equal(useCanvasStore.getState().name, '')
  assert.deepEqual(useAiJobStore.getState().trackedIds, [])
  assert.equal(storage.has('dc:ai_tracked_jobs'), false)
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

const { canRenderOutfit, hasCanvasChanges } =
  await vite.ssrLoadModule('/src/stores/canvasStore.ts')
const trousers = { clientId: 'x', item_id: 'green', pos_x: 10, pos_y: 20, width: 30, height: 60, rotation: 0 }
const jeans = { ...trousers, clientId: 'y', item_id: 'jeans' }

test('leave prompt tracks saved content, including partial undo, redo and independent changes', () => {
  const state = useCanvasStore.getState
  state().reset()
  state().setMeta({ outfitId: 'A-id', name: 'Look', background: 'pearl_light' }, false)
  state().setLayers([trousers], false)
  state().select('x')
  state().updateLayer('x', { pos_x: 222 })
  state().updateLayer('x', { pos_y: 111 })
  assert.equal(hasCanvasChanges(state()), true)
  state().undo()
  assert.equal(hasCanvasChanges(state()), true)
  state().undo()
  assert.equal(hasCanvasChanges(state()), false)
  state().redo()
  assert.equal(hasCanvasChanges(state()), true)
  state().setMeta({ name: 'Changed' })
  state().undo()
  assert.equal(hasCanvasChanges(state()), true)
  state().setMeta({ name: 'Look' })
  assert.equal(hasCanvasChanges(state()), false)
  state().setMeta({ background: 'pearl_dark' })
  state().redo()
  state().undo()
  assert.equal(hasCanvasChanges(state()), true)
  state().setMeta({ background: 'pearl_light' })
  state().updateLayer('x', { pos_x: 10.2 })
  assert.equal(hasCanvasChanges(state()), false)
})

test('AI rendering requires an existing outfit with the same non-empty set of garments', () => {
  const state = useCanvasStore.getState
  state().reset()
  state().addLayer(trousers)
  assert.equal(canRenderOutfit(state(), undefined), false)
  assert.equal(canRenderOutfit(state(), 'A-id'), false)
  state().setMeta({ outfitId: 'A-id' }, false)
  state().setLayers([trousers], false)
  const eligible = () => canRenderOutfit(state(), 'A-id')
  assert.equal(eligible(), true)
  assert.equal(canRenderOutfit(state(), 'another-id'), false)
  state().addLayer(jeans)
  assert.equal(eligible(), false)
  state().undo()
  assert.equal(eligible(), true)
  state().redo()
  assert.equal(eligible(), false)
  state().undo()
  state().setLayers([jeans])
  assert.equal(eligible(), false)
  state().undo()
  assert.equal(eligible(), true)
  state().removeLayer('x')
  assert.equal(eligible(), false)
  state().addLayer({ ...trousers, clientId: 're-added' })
  assert.equal(eligible(), true)
  state().setLayers([], false)
  assert.equal(eligible(), false)
})

test('unsaved layout and metadata changes allow AI rendering while preserving the leave prompt', () => {
  const state = useCanvasStore.getState
  state().reset()
  state().setMeta({ outfitId: 'A-id', name: 'Look', background: 'pearl_light' }, false)
  state().setLayers([trousers, jeans], false)
  state().updateLayer('x', { pos_x: 40, width: 60, height: 120, rotation: 15, flip_h: true })
  state().moveLayer('x', 'top')
  assert.equal(canRenderOutfit(state(), 'A-id'), true)
  assert.equal(hasCanvasChanges(state()), true)
  state().setMeta({ name: 'Updated', background: 'grid_light', occasions: ['sport'], seasons: ['spring'] })
  assert.equal(canRenderOutfit(state(), 'A-id'), true)
  state().removeLayer('y')
  assert.equal(canRenderOutfit(state(), 'A-id'), false)
  state().undo()
  assert.equal(canRenderOutfit(state(), 'A-id'), true)
  assert.equal(hasCanvasChanges(state()), true)
})

for (const status of [undefined, 429, 502]) {
  test('refresh preserves the session during ' + (status || 'network failure'), async () => {
    let redirect
    globalThis.window = { location: { replace: url => { redirect = url } } }
    api.defaults.adapter = async config => {
      if (config.url === '/auth/refresh') {
        throw new AxiosError('temporary failure', 'ERR_NETWORK', config, null, status ? { status } : undefined)
      }
      throw new AxiosError('expired', 'ERR_BAD_REQUEST', config, null, { status: 401 })
    }
    await assert.rejects(meApi.get(), /temporary failure/)
    assert.equal(getAccessToken(), 'token-A')
    assert.equal(queryClient.getQueryData(['me']).id, 'A')
    assert.equal(redirect, undefined)
  })
}

test('definitive refresh rejection clears the session and redirects once', async () => {
  const redirects = []
  globalThis.window = { location: { replace: url => { redirects.push(url) } } }
  api.defaults.adapter = async config => {
    throw new AxiosError('expired', 'ERR_BAD_REQUEST', config, null, { status: 401 })
  }
  await assert.rejects(meApi.get(), isCancel)
  assertCleared()
  assert.deepEqual(redirects, ['/login?reason=expired'])
})

test('expired session redirect preserves current path and query string', async () => {
  const redirects = []
  globalThis.window = {
    location: {
      pathname: '/canvas',
      search: '?id=42',
      hash: '',
      replace: url => { redirects.push(url) },
    },
  }
  api.defaults.adapter = async config => {
    throw new AxiosError('expired', 'ERR_BAD_REQUEST', config, null, { status: 401 })
  }
  await assert.rejects(meApi.get(), isCancel)
  assertCleared()
  assert.deepEqual(redirects, ['/login?reason=expired&next=%2Fcanvas%3Fid%3D42'])
})

test('unauthenticated first visit redirects without expired reason', async () => {
  const redirects = []
  changeSession(null)
  globalThis.window = {
    location: {
      pathname: '/',
      search: '',
      hash: '',
      replace: url => { redirects.push(url) },
    },
  }
  api.defaults.adapter = async config => {
    throw new AxiosError('unauthorized', 'ERR_BAD_REQUEST', config, null, { status: 401 })
  }
  await assert.rejects(meApi.get(), isCancel)
  assert.deepEqual(redirects, ['/login'])

  redirects.length = 0
  globalThis.window = {
    location: {
      pathname: '/wardrobe',
      search: '',
      hash: '',
      replace: url => { redirects.push(url) },
    },
  }
  await assert.rejects(meApi.get(), isCancel)
  assert.deepEqual(redirects, ['/login?next=%2Fwardrobe'])
})

test('two concurrent requests share one rotation, retrying a cookie race once', async () => {
  let refreshes = 0
  api.defaults.adapter = async config => {
    if (config.url === '/auth/refresh') {
      if (++refreshes === 1) {
        throw new AxiosError('rotating', 'ERR_BAD_REQUEST', config, null,
          { status: 409, data: { error: { code: 'REFRESH_IN_PROGRESS' } } })
      }
      return response(config, { access_token: 'next-A', user: { id: 'A' } })
    }
    if (config.headers.Authorization === 'Bearer next-A') return response(config, { id: 'A' })
    throw new AxiosError('expired', 'ERR_BAD_REQUEST', config, null, { status: 401 })
  }
  const results = await Promise.all([meApi.get(), meApi.get()])
  assert.deepEqual(results.map(r => r.id), ['A', 'A'])
  assert.equal(refreshes, 2)
  assert.equal(getAccessToken(), 'next-A')
})

const { assistantApi } = await vite.ssrLoadModule('/src/api/index.ts')
const { pollInterval, POLL_LIMIT_MS } = await vite.ssrLoadModule('/src/lib/jobPolling.ts')

test('polling backs off, expires and resumes with new work', () => {
  const q = {}
  assert.equal(pollInterval(q, 'a', 1500, 0), 1500)
  assert.equal(pollInterval(q, 'a', 1500, 30000), 3000)
  assert.equal(pollInterval(q, 'a', 1500, 300000), 15000)
  assert.equal(pollInterval(q, 'a', 1500, POLL_LIMIT_MS), false)
  assert.equal(pollInterval(q, 'b', 1500, POLL_LIMIT_MS), 1500)
  assert.equal(pollInterval(q, '', 1500, POLL_LIMIT_MS), false)
})

test('assistant detects truncated SSE, releases the body and stops at the first terminal event', async (t) => {
  for (const end of ['', 'done', 'error']) {
    const events = []
    const body = 'event: delta\r\ndata: {"text":"上衣"}\r\n\r\n' +
      (end ? 'event: ' + end + '\ndata: {}\n\nevent: delta\ndata: {"text":"later"}\n\n' : '')
    const response = new Response(body)
    t.mock.method(globalThis, 'fetch', async () => response)
    await assistantApi.streamMessage('chat', { content: 'hello' }, {
      onDelta: d => events.push(d.text),
      onDone: () => events.push('done'),
      onError: d => events.push(d.code || 'error'),
    })
    assert.deepEqual(events, ['上衣', end || 'STREAM_INTERRUPTED'])
    assert.equal(response.body.locked, false)
    t.mock.restoreAll()
  }
})

test('switching accounts aborts a pending reader and blocks stale SSE callbacks', async (t) => {
  let cancelled = false
  let signal
  const response = new Response(new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode('event: delta\ndata: {"text":"abc"}\n\n')) },
    cancel() { cancelled = true },
  }))
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    signal = options.signal
    return response
  })
  const events = []
  await assert.rejects(assistantApi.streamMessage('chat', { content: 'hello' }, {
    onDelta: () => changeSession('token-B', 'B'),
    onDone: () => events.push('done'),
    onError: () => events.push('error'),
  }), { name: 'AbortError' })
  assert.equal(signal.aborted, true)
  assert.equal(cancelled, true)
  assert.equal(response.body.locked, false)
  assert.deepEqual(events, [])
})

test('a stale 401 cannot replay a prompt with the new account', async (t) => {
  let requests = 0
  t.mock.method(globalThis, 'fetch', async () => {
    requests++
    changeSession('token-B', 'B')
    return new Response(null, { status: 401 })
  })
  await assert.rejects(assistantApi.streamMessage('chat', { content: 'hello' }, {}), { name: 'AbortError' })
  assert.equal(requests, 1)
  assert.equal(getAccessToken(), 'token-B')
})

test('meApi.clearData calls DELETE /me/data and clearUserDataState wipes cached data while keeping session', async () => {
  let calledMethod = ''
  let calledUrl = ''
  api.defaults.adapter = async (config) => {
    calledMethod = config.method
    calledUrl = config.url
    return response(config, {
      ok: true,
      deleted: { items: 3, outfits: 1, wear_logs: 2, notes: 1, assistant_sessions: 1, images: 5 },
    })
  }
  queryClient.setQueryData(['dictionaries'], { colors: [] })
  queryClient.setQueryData(['outfits'], ['A-outfit'])
  queryClient.setQueryData(['stats'], { total_items: 3 })
  useUploadStore.getState().patch({ message: 'old error', aiPromptDismissed: true })
  const prevEpoch = useAiJobStore.getState().resetEpoch

  const res = await meApi.clearData()
  assert.equal(calledMethod, 'delete')
  assert.equal(calledUrl, '/me/data')
  assert.equal(res.ok, true)

  clearUserDataState()

  // Session and shell-level metadata survive while user data caches and stores reset.
  assert.equal(getAccessToken(), 'token-A')
  assert.deepEqual(queryClient.getQueryData(['me']), { id: 'A', portrait: 'private' })
  assert.deepEqual(queryClient.getQueryData(['dictionaries']), { colors: [] })
  assert.equal(queryClient.getQueryData(['items']), undefined)
  assert.equal(queryClient.getQueryData(['outfits']), undefined)
  assert.equal(queryClient.getQueryData(['stats']), undefined)
  assert.equal(useCanvasStore.getState().outfitId, undefined)
  assert.equal(useCanvasStore.getState().name, '')
  assert.deepEqual(useAiJobStore.getState().trackedIds, [])
  assert.equal(useAiJobStore.getState().resetEpoch, prevEpoch + 1)
  assert.equal(useUploadStore.getState().message, '')
  assert.equal(useUploadStore.getState().aiPromptDismissed, false)
  assert.equal(storage.has('dc:ai_tracked_jobs'), false)
})

test('MePage places 清空数据 above 退出登录 and gates both behind ConfirmDialog', () => {
  const meSrc = readFileSync(resolve(process.cwd(), 'src/pages/Settings/MePage.tsx'), 'utf-8')
  const dialogSrc = readFileSync(resolve(process.cwd(), 'src/components/ui/ConfirmDialog.tsx'), 'utf-8')

  const clearBtnIdx = meSrc.indexOf('aria-labelledby="clear-data-title"')
  const logoutBtnIdx = meSrc.indexOf('aria-labelledby="logout-title"')
  assert.match(meSrc, /id="clear-data-title"[^>]*>清空数据</)
  assert.match(meSrc, /id="logout-title"[^>]*>退出登录</)
  assert.ok(clearBtnIdx > 0, 'MePage should render 清空数据 button')
  assert.ok(logoutBtnIdx > 0, 'MePage should render 退出登录 button')
  assert.ok(clearBtnIdx < logoutBtnIdx, '清空数据 button should appear above 退出登录 button')

  assert.ok(meSrc.includes('setClearDataConfirmOpen(true)'), '清空数据 button should open confirm dialog')
  assert.ok(meSrc.includes('setLogoutConfirmOpen(true)'), '退出登录 button should open confirm dialog')
  assert.ok(meSrc.includes('onConfirm={handleConfirmClearData}'), 'clear data dialog should execute clear on confirm')
  assert.ok(meSrc.includes('onConfirm={handleConfirmLogout}'), 'logout dialog should execute logout on confirm')
  assert.equal(dialogSrc.includes('bg-danger/'), false, 'ConfirmDialog should avoid broken Tailwind v3 hex var alpha utilities')
  assert.equal(dialogSrc.includes('border-danger/'), false, 'ConfirmDialog should avoid broken Tailwind v3 hex var alpha utilities')
})
