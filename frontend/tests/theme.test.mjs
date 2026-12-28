import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createServer } from 'vite'

const storage = new Map()
const attrs = new Map()
const metas = new Map([
  ['theme-color', '#0C0D10'],
  ['color-scheme', 'dark'],
])

globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
}

globalThis.document = {
  documentElement: {
    setAttribute: (name, value) => attrs.set(name, value),
    getAttribute: (name) => attrs.get(name) ?? null,
    removeAttribute: (name) => attrs.delete(name),
  },
  querySelector: (selector) => {
    const match = selector.match(/^meta\[name="([^"]+)"\]$/)
    if (!match) return null
    const name = match[1]
    if (!metas.has(name)) return null
    return {
      setAttribute: (attr, value) => {
        if (attr === 'content') metas.set(name, value)
      },
      getAttribute: (attr) => (attr === 'content' ? metas.get(name) : null),
    }
  },
}

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})

const { createThemeSyncQueue, useThemeStore } = await vite.ssrLoadModule('/src/stores/themeStore.ts')

after(async () => {
  await vite.close()
})

beforeEach(() => {
  storage.clear()
  attrs.clear()
  metas.set('theme-color', '#0C0D10')
  metas.set('color-scheme', 'dark')
  useThemeStore.setState({ mode: 'dark', effectiveTheme: 'dark', syncError: '' })
})

test('tokens.css and index.html opt out of forced dark mode for light theme', () => {
  const tokens = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf-8')
  const lightBlockStart = tokens.indexOf("[data-theme='light']")
  assert.notEqual(lightBlockStart, -1)
  const lightBlock = tokens.slice(lightBlockStart)
  assert.match(lightBlock, /color-scheme:\s*only light;/)

  const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf-8')
  assert.match(html, /<meta\s+name="color-scheme"\s+content="dark"\s*\/>/)
  assert.match(html, /<meta\s+name="darkreader-lock"\s*\/>/)
  assert.match(html, /meta\[name="color-scheme"\]/)
  assert.match(html, /'only light'/)
})

test('setMode updates data-theme, theme-color, color-scheme meta and clears syncError', () => {
  useThemeStore.getState().setSyncError('同步失败')
  useThemeStore.getState().setMode('light')
  assert.equal(attrs.get('data-theme'), 'light')
  assert.equal(metas.get('theme-color'), '#F6F5F0')
  assert.equal(metas.get('color-scheme'), 'only light')
  assert.equal(useThemeStore.getState().syncError, '')

  useThemeStore.getState().setMode('dark')
  assert.equal(attrs.get('data-theme'), 'dark')
  assert.equal(metas.get('theme-color'), '#0C0D10')
  assert.equal(metas.get('color-scheme'), 'dark')
  assert.equal(useThemeStore.getState().syncError, '')
})

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

test('createThemeSyncQueue serializes rapid toggles and coalesces intermediate clicks', async () => {
  const sent = []
  const gates = []
  const synced = []
  const errors = []

  const queue = createThemeSyncQueue(
    (mode) => {
      sent.push(mode)
      const d = deferred()
      gates.push(d)
      return d.promise
    },
    {
      onSynced: (mode) => {
        synced.push(mode)
      },
      onError: (err, mode) => {
        errors.push({ err, mode })
      },
    },
  )

  const p1 = queue.enqueue('light')
  const p2 = queue.enqueue('dark')
  const p3 = queue.enqueue('system')
  assert.equal(p1, p2)
  assert.equal(p2, p3)
  assert.deepEqual(sent, ['light'])

  gates[0].resolve()
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(sent, ['light', 'system'])
  assert.deepEqual(synced, [])

  gates[1].resolve()
  await p1
  assert.deepEqual(synced, ['system'])
  assert.deepEqual(errors, [])
})

test('createThemeSyncQueue reports error only when no newer mode is queued', async () => {
  const gates = []
  const synced = []
  const errors = []

  const queue = createThemeSyncQueue(
    () => {
      const d = deferred()
      gates.push(d)
      return d.promise
    },
    {
      onSynced: (mode) => {
        synced.push(mode)
      },
      onError: (err, mode) => {
        errors.push({ err, mode })
      },
    },
  )

  // Single failing request surfaces error.
  const first = queue.enqueue('light')
  gates[0].reject(new Error('network down'))
  await first
  assert.equal(errors.length, 1)
  assert.equal(errors[0].mode, 'light')
  assert.deepEqual(synced, [])

  // Failing request superseded by a newer toggle suppresses stale error and retries latest.
  errors.length = 0
  const second = queue.enqueue('dark')
  queue.enqueue('system')
  gates[1].reject(new Error('timeout'))
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(errors.length, 0)
  gates[2].resolve()
  await second
  assert.deepEqual(errors, [])
  assert.deepEqual(synced, ['system'])
})

test('createThemeSyncQueue drops pending work and callbacks when session becomes invalid', async () => {
  let valid = true
  const sent = []
  const gates = []
  const synced = []
  const errors = []

  const queue = createThemeSyncQueue(
    (mode) => {
      sent.push(mode)
      const d = deferred()
      gates.push(d)
      return d.promise
    },
    {
      onSynced: (mode) => {
        synced.push(mode)
      },
      onError: (err, mode) => {
        errors.push({ err, mode })
      },
    },
  )

  const p = queue.enqueue('light', () => valid)
  queue.enqueue('dark', () => valid)
  valid = false
  gates[0].resolve()
  await p

  assert.deepEqual(sent, ['light'])
  assert.deepEqual(synced, [])
  assert.deepEqual(errors, [])
})
