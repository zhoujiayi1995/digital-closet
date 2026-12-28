import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})

const { createSheetLayerManager } = await vite.ssrLoadModule('/src/lib/sheetLayer.ts')

after(async () => {
  await vite.close()
})

function makeHost() {
  const root = { inert: false }
  let bodyOverflow = 'auto'
  let activeElement = null
  const escapeListeners = new Set()

  const host = {
    getRoot: () => root,
    getBodyOverflow: () => bodyOverflow,
    setBodyOverflow: (value) => {
      bodyOverflow = value
    },
    getActiveElement: () => activeElement,
    addEscapeListener: (listener) => {
      escapeListeners.add(listener)
      return () => escapeListeners.delete(listener)
    },
  }

  function makeButton(id, parentSheet = null) {
    const btn = {
      id,
      isConnected: true,
      focusCount: 0,
      focus() {
        this.focusCount += 1
        activeElement = this
      },
      closest(selector) {
        if (selector === '[inert]' && parentSheet?.inert) return parentSheet
        return null
      },
    }
    return btn
  }

  function makeSheet(id, children = []) {
    const sheet = {
      id,
      inert: true,
      focusCount: 0,
      focus() {
        this.focusCount += 1
        activeElement = this
      },
      contains(node) {
        return children.includes(node)
      },
    }
    return sheet
  }

  function dispatchEscape(extra = {}) {
    let prevented = Boolean(extra.defaultPrevented)
    const event = {
      key: 'Escape',
      isComposing: false,
      ...extra,
      get defaultPrevented() {
        return prevented
      },
      preventDefault() {
        prevented = true
      },
    }
    for (const listener of [...escapeListeners]) listener(event)
    return event
  }

  return {
    host,
    root,
    getBodyOverflow: () => bodyOverflow,
    setActiveElement: (el) => {
      activeElement = el
    },
    getActiveElement: () => activeElement,
    listenerCount: () => escapeListeners.size,
    makeButton,
    makeSheet,
    dispatchEscape,
  }
}

test('single sheet locks root and scroll, handles Escape, and restores opener focus', () => {
  const env = makeHost()
  const manager = createSheetLayerManager(env.host)
  const trigger = env.makeButton('open-city')
  env.setActiveElement(trigger)

  const sheet = env.makeSheet('city-sheet')
  let escaped = 0
  const release = manager.acquire(sheet, { onEscape: () => { escaped += 1 } })

  assert.equal(env.root.inert, true)
  assert.equal(env.getBodyOverflow(), 'hidden')
  assert.equal(sheet.inert, false)
  assert.equal(env.getActiveElement(), sheet)
  assert.equal(env.listenerCount(), 1)

  const ev = env.dispatchEscape()
  assert.equal(escaped, 1)
  assert.equal(ev.defaultPrevented, true)

  release()
  // Releasing twice is a no-op
  release()

  assert.equal(env.root.inert, false)
  assert.equal(env.getBodyOverflow(), 'auto')
  assert.equal(sheet.inert, true)
  assert.equal(env.getActiveElement(), trigger)
  assert.equal(env.listenerCount(), 0)
})

test('stacked sheets keep root locked until all close and only close the topmost on Escape', () => {
  const env = makeHost()
  const manager = createSheetLayerManager(env.host)
  const dockBtn = env.makeButton('dock-advisor')
  env.setActiveElement(dockBtn)

  const advisorHistoryBtn = env.makeButton('advisor-history')
  const advisor = env.makeSheet('advisor', [advisorHistoryBtn])
  const history = env.makeSheet('history')

  let advisorEscaped = 0
  let historyEscaped = 0

  const releaseAdvisor = manager.acquire(advisor, { onEscape: () => { advisorEscaped += 1 } })
  // User focuses the history button inside advisor and opens history sheet
  advisorHistoryBtn.focus()
  const releaseHistory = manager.acquire(history, { onEscape: () => { historyEscaped += 1 } })

  assert.equal(env.root.inert, true)
  assert.equal(advisor.inert, true)
  assert.equal(history.inert, false)
  assert.equal(env.getActiveElement(), history)

  // Escape while editing (defaultPrevented) or composing does not dismiss
  env.dispatchEscape({ defaultPrevented: true })
  env.dispatchEscape({ isComposing: true })
  assert.equal(historyEscaped, 0)
  assert.equal(advisorEscaped, 0)

  // Normal Escape hits only the topmost sheet
  env.dispatchEscape()
  assert.equal(historyEscaped, 1)
  assert.equal(advisorEscaped, 0)

  // Closing history restores advisor without unlocking root or body scroll
  releaseHistory()
  assert.equal(env.root.inert, true)
  assert.equal(env.getBodyOverflow(), 'hidden')
  assert.equal(advisor.inert, false)
  assert.equal(history.inert, true)
  assert.equal(env.getActiveElement(), advisorHistoryBtn)

  // Closing advisor unlocks everything and restores dock focus
  releaseAdvisor()
  assert.equal(env.root.inert, false)
  assert.equal(env.getBodyOverflow(), 'auto')
  assert.equal(advisor.inert, true)
  assert.equal(env.getActiveElement(), dockBtn)
})

test('out-of-order release (e.g. back navigation closing parent before child) still restores root cleanly', () => {
  const env = makeHost()
  const manager = createSheetLayerManager(env.host)
  const dockBtn = env.makeButton('dock-advisor')
  env.setActiveElement(dockBtn)

  const advisor = env.makeSheet('advisor')
  const innerBtn = env.makeButton('advisor-notes', advisor)
  const notes = env.makeSheet('notes')

  const releaseAdvisor = manager.acquire(advisor)
  innerBtn.focus()
  const releaseNotes = manager.acquire(notes)

  // Parent cleans up first, child second
  releaseAdvisor()
  assert.equal(env.root.inert, true)
  assert.equal(env.getBodyOverflow(), 'hidden')
  assert.equal(notes.inert, false)

  releaseNotes()
  assert.equal(env.root.inert, false)
  assert.equal(env.getBodyOverflow(), 'auto')
  assert.equal(notes.inert, true)
  assert.equal(advisor.inert, true)
  assert.equal(env.listenerCount(), 0)
  // Opener inside closed inert advisor should not regain focus
  assert.notEqual(env.getActiveElement(), innerBtn)
})

test('scroll lock compensates disappearing classic scrollbar width once across stacked sheets and restores on close', () => {
  const root = { inert: false }
  let bodyOverflow = ''
  let bodyPaddingRight = ''
  let compVar = 0
  let activeElement = null

  const host = {
    getRoot: () => root,
    getBodyOverflow: () => bodyOverflow,
    setBodyOverflow: (value) => {
      bodyOverflow = value
    },
    // Classic 15px scrollbar disappears when body overflow becomes hidden
    getScrollbarWidth: () => (bodyOverflow === 'hidden' ? 0 : 15),
    getBodyPaddingRight: () => bodyPaddingRight,
    getComputedBodyPaddingRight: () => parseFloat(bodyPaddingRight) || 0,
    setBodyPaddingRight: (value) => {
      bodyPaddingRight = value
    },
    setScrollbarCompVar: (px) => {
      compVar = px
    },
    getActiveElement: () => activeElement,
    addEscapeListener: () => () => {},
  }

  const manager = createSheetLayerManager(host)
  const sheet1 = { inert: true, focus() {}, contains: () => false }
  const sheet2 = { inert: true, focus() {}, contains: () => false }

  const release1 = manager.acquire(sheet1)
  assert.equal(bodyOverflow, 'hidden')
  assert.equal(bodyPaddingRight, '15px')
  assert.equal(compVar, 15)

  // Second stacked sheet must not double-compensate
  const release2 = manager.acquire(sheet2)
  assert.equal(bodyPaddingRight, '15px')
  assert.equal(compVar, 15)

  release2()
  assert.equal(bodyPaddingRight, '15px')
  assert.equal(compVar, 15)

  release1()
  assert.equal(bodyOverflow, '')
  assert.equal(bodyPaddingRight, '')
  assert.equal(compVar, 0)
})
