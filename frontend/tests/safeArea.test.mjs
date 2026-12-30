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

const { computeVisibleViewport } = await vite.ssrLoadModule('/src/hooks/useVisibleViewport.ts')
const { datePickerPosition } = await vite.ssrLoadModule('/src/components/ui/DatePicker.tsx')

after(async () => {
  await vite.close()
})

test('wide date picker follows the field and flips above when the calendar cannot fit below', () => {
  const viewport = { width: 1024, height: 900, paddingTop: 12, paddingBottom: 12 }
  const panel = { width: 400, height: 393 }
  const field = { top: 440, bottom: 480, right: 960 }
  assert.deepEqual(datePickerPosition(field, panel, viewport), { left: 560, top: 488, maxHeight: 400 })
  assert.deepEqual(datePickerPosition(field, { ...panel, height: 437 }, viewport), {
    left: 560, bottom: 468, maxHeight: 420,
  })
  assert.deepEqual(datePickerPosition({ top: 800, bottom: 840, right: 1024 }, panel, viewport), {
    left: 612, bottom: 108, maxHeight: 780,
  })
  assert.deepEqual(datePickerPosition({ top: 180, bottom: 220, right: 360 }, panel, {
    ...viewport, height: 500, paddingBottom: 32,
  }), { left: 12, top: 228, maxHeight: 240 })
})

test('computeVisibleViewport tracks keyboard inset and iOS visualViewport.offsetTop', () => {
  assert.deepEqual(computeVisibleViewport(852, null), { height: 852, keyboardInset: 0, offsetTop: 0 })
  assert.deepEqual(computeVisibleViewport(852, { height: 820, offsetTop: 0, scale: 1 }), {
    height: 852,
    keyboardInset: 0,
    offsetTop: 0,
  })
  assert.deepEqual(computeVisibleViewport(852, { height: 480, offsetTop: 120, scale: 1 }), {
    height: 480,
    keyboardInset: 252,
    offsetTop: 120,
  })
  assert.deepEqual(computeVisibleViewport(852, { height: 480, offsetTop: 60, scale: 1.5 }), {
    height: 852,
    keyboardInset: 0,
    offsetTop: 0,
  })
})

test('every top-level shell, auth page, error boundary, and fallback renders full-width status shield and safe-area padding', () => {
  const html = read('index.html')
  assert.match(html, /viewport-fit=cover/)
  assert.match(html, /apple-mobile-web-app-capable"\s+content="yes"/)
  assert.match(html, /apple-mobile-web-app-status-bar-style"\s+content="black-translucent"/)

  const appShell = read('src/components/layout/AppShell.tsx')
  const shieldCount = (appShell.match(/pwa-status-shield fixed top-0 inset-x-0/g) || []).length
  assert.equal(shieldCount, 2, 'AppShell should render full-width pwa-status-shield in both loading/error and ready states')
  assert.match(appShell, /pt-\[env\(safe-area-inset-top\)\]\s+pb-\[env\(safe-area-inset-bottom\)\]/)

  const app = read('src/App.tsx')
  assert.equal((app.match(/pwa-status-shield fixed top-0 inset-x-0/g) || []).length, 2)
  assert.match(app, /pt-\[max\(24px,env\(safe-area-inset-top\)\)\]/)

  for (const authFile of [
    'src/pages/Auth/AuthPage.tsx',
    'src/pages/Auth/ForgotPasswordPage.tsx',
    'src/pages/Auth/ResetPasswordPage.tsx',
  ]) {
    const src = read(authFile)
    assert.match(src, /pwa-status-shield fixed top-0 inset-x-0/, `${authFile} should use full-width status shield`)
    assert.match(src, /pt-\[env\(safe-area-inset-top\)\]/, `${authFile} should offset top safe area`)
    assert.match(src, /pb-\[env\(safe-area-inset-bottom\)\]/, `${authFile} should offset bottom safe area`)
  }
})

test('all bottom sheets, drawers, lightboxes, and dialogs respect top and bottom safe areas and portal to document.body', () => {
  const bottomSheet = read('src/components/ui/BottomSheet.tsx')
  assert.match(bottomSheet, /max\(8px, env\(safe-area-inset-top, 0px\)\)/)
  assert.match(bottomSheet, /viewport\.offsetTop/)
  assert.match(bottomSheet, /maxHeight:\s*'100%'/)

  const focusPicker = read('src/components/assistant/FocusItemPicker.tsx')
  assert.match(focusPicker, /useVisibleViewport\(open\)/)
  assert.match(focusPicker, /max\(8px, env\(safe-area-inset-top, 0px\)\)/)
  assert.match(focusPicker, /max-h-\[min\(82dvh,100%\)\]/)

  const chat = read('src/components/assistant/AssistantChat.tsx')
  assert.match(chat, /pt-\[max\(16px,env\(safe-area-inset-top\)\)\]\s+pb-\[max\(16px,env\(safe-area-inset-bottom\)\)\]/)
  assert.match(chat, /max-h-\[min\(85dvh,100%\)\]/)

  const datePicker = read('src/components/ui/DatePicker.tsx')
  assert.match(datePicker, /items-end justify-center/, 'date picker should bottom-align on phones')
  assert.match(datePicker, /style=\{isWide \? position : undefined\}/)
  assert.match(datePicker, /pt-\[max\(12px,env\(safe-area-inset-top\)\)\]/)
  assert.match(datePicker, /pb-\[max\(12px,env\(safe-area-inset-bottom\)\)\]/)
  assert.match(datePicker, /max-h-full overflow-y-auto no-scrollbar/)

  const wardrobe = read('src/pages/Wardrobe/WardrobePage.tsx')
  assert.match(wardrobe, /filterOpen && createPortal\(/)
  assert.match(wardrobe, /pt-\[max\(12px,env\(safe-area-inset-top\)\)\]/)
  assert.match(wardrobe, /max-h-\[min\(78dvh,100%\)\]/)
  assert.match(wardrobe, /pb-\[max\(20px,env\(safe-area-inset-bottom\)\)\]/)

  const canvas = read('src/pages/Canvas/CanvasPage.tsx')
  assert.match(canvas, /<ConfirmDialog\s+open=\{leaveOpen\}/)
  assert.match(canvas, /<ConfirmDialog\s+open=\{deleteOpen\}/)
  assert.equal(canvas.match(/\{sharedOverlays\}/g)?.length, 2, 'both layouts mount the same dialogs')
  assert.doesNotMatch(canvas, /!mt-0/, 'portaled dialogs should not need !mt-0 workaround')

  const me = read('src/pages/Settings/MePage.tsx')
  assert.match(me, /portraitPreviewOpen && hasPortrait && createPortal\(/)
  assert.doesNotMatch(me, /!mt-0/, 'portaled portrait preview should not need !mt-0 workaround')

  assert.match(read('src/components/ui/ConfirmDialog.tsx'), /safe-dialog/)
  assert.match(read('src/components/wardrobe/UploadCloudDialog.tsx'), /<ConfirmDialog/)
})

test('canvas toolbar scrolls with the page in browser and standalone modes', () => {
  const canvas = read('src/pages/Canvas/CanvasPage.tsx')
  const header = canvas.match(/<header\b[^>]*>/)?.[0]
  assert.ok(header, 'expected canvas toolbar')
  assert.doesNotMatch(header, /\b(sticky|fixed|data-stuck)\b/)

  const css = read('src/styles/globals.css')
  assert.doesNotMatch(css, /\.canvas-toolbar\b[^{}]*\{[^}]*\b(position:\s*(sticky|fixed)|scroll-padding-top:)/)
  assert.match(css, /scroll-padding-top:\s*env\(safe-area-inset-top,\s*0px\);/)
  assert.match(read('src/components/ui/AiJobDock.tsx'), /top-\[calc\(66px\+env\(safe-area-inset-top\)\)\]/)
})
