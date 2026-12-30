import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createServer } from 'vite'

const read = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8')

const vite = await createServer({
  configFile: false,
  esbuild: { jsx: 'automatic' },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})

const { resolveViewportMode, TABLET_MIN_WIDTH, DESKTOP_MIN_WIDTH } = await vite.ssrLoadModule(
  '/src/hooks/useViewportMode.ts',
)

after(async () => {
  await vite.close()
})

test('resolveViewportMode classifies mobile, tablet, and desktop breakpoints accurately', () => {
  assert.equal(TABLET_MIN_WIDTH, 768)
  assert.equal(DESKTOP_MIN_WIDTH, 1024)
  assert.equal(resolveViewportMode(375), 'mobile')
  assert.equal(resolveViewportMode(640), 'mobile')
  assert.equal(resolveViewportMode(767), 'mobile')
  assert.equal(resolveViewportMode(768), 'tablet')
  assert.equal(resolveViewportMode(1023), 'tablet')
  assert.equal(resolveViewportMode(1024), 'desktop')
  assert.equal(resolveViewportMode(1440), 'desktop')
})

test('globals.css extends viewport backdrop and defines drawer/modal/sidebar surfaces on widescreen', () => {
  const css = read('src/styles/globals.css')
  assert.match(css, /@media\s*\(min-width:\s*768px\)\s*\{[\s\S]*background:\s*var\(--bg-base\);/)
  assert.match(css, /\.ambient-backdrop\s*\{[^}]*left:\s*0;[^}]*right:\s*0;[^}]*width:\s*auto;/)
  assert.match(css, /\.ambient-backdrop-stage\s*\{[^}]*max-width:\s*1520px;/)
  assert.match(css, /\.sheet-surface\[data-presentation='drawer-right'\]/)
  assert.match(css, /\.sheet-surface\[data-presentation='modal'\]/)
  assert.match(css, /\.side-nav-surface/)
  assert.match(css, /\.canvas-studio-panel/)
})

test('AppShell mounts SideNav on tablet/desktop (including /canvas) and keeps bottom dock mobile-only', () => {
  const shell = read('src/components/layout/AppShell.tsx')
  assert.match(shell, /pathname\.startsWith\('\/canvas'\)/)
  assert.match(shell, /<SideNav\b/)
  assert.doesNotMatch(shell, /\{!isCanvas && \(\s*<SideNav\b/)
  assert.match(shell, /md:hidden fixed bottom-\[max\(14px,env\(safe-area-inset-bottom\)\)\]/)
  assert.match(shell, /md:pl-\[var\(--nav-rail-w\)\] lg:pl-\[var\(--nav-sidebar-w\)\]/)

  const sideNav = read('src/components/layout/SideNav.tsx')
  assert.match(sideNav, /w-\[var\(--nav-rail-w\)\] lg:w-\[var\(--nav-sidebar-w\)\]/)
  assert.match(sideNav, /layoutId="side-nav-pill"/)
  assert.match(sideNav, /\/canvas/)
  assert.match(sideNav, /\/styling/)
  assert.match(sideNav, /\/calendar/)
  assert.match(sideNav, /\/stats/)
  assert.match(sideNav, /\/buy-check/)
})

test('Advisor and standalone wardrobe notes use the same responsive right drawer', () => {
  const sheet = read('src/components/ui/BottomSheet.tsx')
  assert.match(sheet, /desktopMode\?:\s*BottomSheetDesktopMode/)
  assert.match(sheet, /data-presentation=\{presentation\}/)
  assert.match(sheet, /md:w-\[420px\] lg:w-\[460px\]/)

  const advisor = read('src/components/assistant/AdvisorSheet.tsx')
  assert.match(advisor, /desktopMode="drawer-right"/)
  const notes = read('src/components/assistant/WardrobeNotesDrawer.tsx')
  assert.match(notes, /desktopMode="drawer-right"/)
})

test('wide advisor pages render inline with Back and Close, without a second dialog', async () => {
  const { WardrobeNotesDrawer } = await vite.ssrLoadModule('/src/components/assistant/WardrobeNotesDrawer.tsx')
  const { AssistantSessionsSheet } = await vite.ssrLoadModule('/src/components/assistant/AssistantSessionsSheet.tsx')
  const client = new QueryClient()
  client.setQueryData(['wardrobe-notes'], { items: [{ id: 'n1', content: '偏爱短款' }] })
  const props = { onBack: () => {}, onClose: () => {} }
  const render = (component, open) => renderToStaticMarkup(
    createElement(QueryClientProvider, { client },
      createElement(component, { ...props, open, sessions: [{ id: 's1', title: '通勤搭配', message_count: 2 }] }),
    ),
  )
  for (const [component, content] of [[WardrobeNotesDrawer, '偏爱短款'], [AssistantSessionsSheet, '通勤搭配']]) {
    const page = render(component, true)
    assert.ok(page.includes(content))
    assert.match(page, /返回对话/)
    assert.match(page, /关闭顾问/)
    assert.doesNotMatch(page, /role="dialog"/)
    assert.equal(render(component, false), '')
  }
  client.clear()
})

test('Canvas desktop studio provides 3-column desktop workbench with instant inline picker', () => {
  const canvas = read('src/pages/Canvas/CanvasPage.tsx')
  assert.match(canvas, /CanvasDesktopStudio/)
  assert.match(canvas, /useViewportMode/)

  const studio = read('src/pages/Canvas/CanvasDesktopStudio.tsx')
  assert.match(studio, /CanvasInlinePicker/)
  assert.match(studio, /xl:grid-cols-\[276px_minmax\(0,1fr\)_276px\]/)
  assert.match(studio, /aria-label="画布图层"/)
  assert.match(studio, /aria-label="画布背景风格"/)
  assert.match(studio, /aria-label="适用场合"/)

  const picker = read('src/components/outfit/CanvasInlinePicker.tsx')
  assert.match(picker, /reconcileCanvasLayers/)
  assert.match(picker, /MAX_CANVAS_LAYERS/)
  assert.match(picker, /onApply\(nextLayers,\s*nextSelectedId\)/)
})

test('OutfitAiRenderSheet adapts to compact modal when empty and two-column 3:4 studio stage when populated', () => {
  const css = read('src/styles/globals.css')
  assert.match(css, /\.ai-render-stage-viewport\s*\{[^}]*container-type:\s*size;/)
  assert.match(css, /\.ai-render-stage-frame\s*\{/)

  const canvas = read('src/pages/Canvas/CanvasPage.tsx')
  assert.match(canvas, /md:max-w-\[860px\] lg:max-w-\[960px\]/)
  assert.match(canvas, /md:max-w-\[520px\]/)
  assert.match(canvas, /ai-render-stage-viewport/)
  assert.match(canvas, /ai-render-stage-frame/)
  assert.match(canvas, /aria-label="上一张效果图"/)
  assert.match(canvas, /aria-label="下一张效果图"/)
})
