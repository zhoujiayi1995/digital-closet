import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8')

function extractBlock(css, selectorPattern, fromIndex = 0) {
  const match = css.slice(fromIndex).match(selectorPattern)
  assert.ok(match, `missing CSS block matching ${selectorPattern}`)
  const start = fromIndex + match.index + match[0].length
  let depth = 1
  let i = start
  while (i < css.length && depth > 0) {
    if (css[i] === '{') depth++
    else if (css[i] === '}') depth--
    i++
  }
  return css.slice(start, i - 1)
}

test('ambient backdrop is fixed and extended beyond the viewport with progressive lvh support', () => {
  const css = read('src/styles/globals.css')

  const backdrop = extractBlock(css, /\.ambient-backdrop\s*\{/)
  assert.match(backdrop, /--backdrop-bleed-y:\s*max\(180px,\s*24vh\);/)
  assert.match(backdrop, /--backdrop-bleed-x:\s*48px;/)
  assert.match(backdrop, /--backdrop-stage-h:\s*100vh;/)
  assert.match(backdrop, /position:\s*fixed;/)
  assert.match(backdrop, /top:\s*calc\(-1\s*\*\s*var\(--backdrop-bleed-y\)\);/)
  assert.match(backdrop, /bottom:\s*calc\(-1\s*\*\s*var\(--backdrop-bleed-y\)\);/)
  assert.match(backdrop, /left:\s*calc\(-1\s*\*\s*var\(--backdrop-bleed-x\)\);/)
  assert.match(backdrop, /right:\s*calc\(-1\s*\*\s*var\(--backdrop-bleed-x\)\);/)
  assert.match(backdrop, /min-height:\s*calc\(var\(--backdrop-stage-h\)\s*\+\s*var\(--backdrop-bleed-y\)\s*\*\s*2\);/)
  assert.match(backdrop, /overflow:\s*hidden;/)
  assert.match(backdrop, /background-color:\s*var\(--bg-base\);/)
  assert.doesNotMatch(backdrop, /lvh/, 'lvh must live inside @supports to avoid CSS variable IACVT')

  const supportsBlock = extractBlock(css, /@supports\s*\(height:\s*100lvh\)\s*\{/)
  assert.match(supportsBlock, /\.ambient-backdrop\s*\{/)
  assert.match(supportsBlock, /--backdrop-bleed-y:\s*max\(180px,\s*24lvh\);/)
  assert.match(supportsBlock, /--backdrop-stage-h:\s*100lvh;/)

  const componentDesktopBlock = extractBlock(
    css,
    /@media\s*\(min-width:\s*640px\)\s*\{/,
    css.indexOf('.ambient-backdrop'),
  )
  assert.match(componentDesktopBlock, /\.ambient-backdrop\s*\{/)
  assert.match(componentDesktopBlock, /--backdrop-bleed-x:\s*0px;/)
  assert.match(componentDesktopBlock, /left:\s*50%;/)
  assert.match(componentDesktopBlock, /right:\s*auto;/)
  assert.match(componentDesktopBlock, /width:\s*calc\(430px\s*-\s*4px\);/)
  assert.match(componentDesktopBlock, /transform:\s*translateX\(-50%\);/)
})

test('backdrop artwork starts below the top safe area without moving its bottom edge', () => {
  const stage = extractBlock(read('src/styles/globals.css'), /\.ambient-backdrop-stage\s*\{/)

  assert.match(stage, /--backdrop-safe-top:\s*env\(safe-area-inset-top,\s*0px\);/)
  assert.match(stage, /top:\s*calc\(var\(--backdrop-bleed-y\)\s*\+\s*var\(--backdrop-safe-top\)\);/)
  assert.match(stage, /height:\s*calc\(var\(--backdrop-stage-h\)\s*-\s*var\(--backdrop-safe-top\)\);/)
})

test('ambient backdrop stage lets glows bleed cleanly and does not use sticky or 100dvh', () => {
  const css = read('src/styles/globals.css')
  const stage = extractBlock(css, /\.ambient-backdrop-stage\s*\{/)

  assert.match(stage, /position:\s*absolute;/)
  assert.match(stage, /overflow:\s*visible;/)
  assert.doesNotMatch(stage, /position:\s*sticky/)
  assert.doesNotMatch(stage, /100dvh/)
  assert.doesNotMatch(stage, /overflow:\s*hidden/)
})

test('grid parallax fills the extended backdrop outside ambient-backdrop-stage', () => {
  const css = read('src/styles/globals.css')
  const grid = extractBlock(css, /\.ambient-grid-parallax\s*\{/)
  assert.match(grid, /inset:\s*-72px;/)

  const tsx = read('src/components/layout/AmbientBackdrop.tsx')
  const gridIdx = tsx.indexOf('ambient-grid-parallax')
  const stageIdx = tsx.indexOf('ambient-backdrop-stage')
  assert.ok(gridIdx > 0, 'missing ambient-grid-parallax in AmbientBackdrop.tsx')
  assert.ok(stageIdx > 0, 'missing ambient-backdrop-stage in AmbientBackdrop.tsx')
  assert.ok(gridIdx < stageIdx, 'ambient-grid-parallax must appear before ambient-backdrop-stage')
})

test('switching between long and short tabs keeps the shell and parallax layers horizontally stable', () => {
  const css = read('src/styles/globals.css')
  assert.match(extractBlock(css, /html\s*\{/), /scrollbar-gutter:\s*stable;/)
  assert.match(css, /\.ambient-neon-wash-wrap\s*\{[^}]*translate3d\(0,\s*var\(--bg-scroll-far-y\),\s*0\)/)
  assert.match(css, /\.ambient-graffiti-near\s*\{[^}]*translate3d\(0,\s*var\(--bg-scroll-near-y\),\s*0\)/)
})

test('Radix scroll locks do not reserve a second scrollbar gutter on the page', () => {
  const css = read('src/styles/globals.css')
  const stable = extractBlock(css, /@supports\s*\(scrollbar-gutter:\s*stable\)\s*\{/)
  const locked = extractBlock(stable, /html\s+body\[data-scroll-locked\]\s*\{/)
  assert.match(locked, /margin-right:\s*0\s*!important;/)
})

test('mobile root and shell wrappers match --bg-base while desktop retains --bg-outer', () => {
  const css = read('src/styles/globals.css')
  const rootBase = extractBlock(css, /html,\s*body,\s*#root\s*\{/)
  assert.match(rootBase, /background:\s*var\(--bg-base\);/)

  const baseDesktopBlock = extractBlock(css, /@media\s*\(min-width:\s*640px\)\s*\{/)
  assert.match(baseDesktopBlock, /html,\s*body,\s*#root\s*\{/)
  assert.match(baseDesktopBlock, /background:\s*var\(--bg-outer\);/)

  for (const file of [
    'src/components/layout/AppShell.tsx',
    'src/pages/Auth/AuthPage.tsx',
    'src/App.tsx',
  ]) {
    const src = read(file)
    assert.match(src, /bg-base sm:bg-outer/, `${file} should use bg-base sm:bg-outer`)
    assert.doesNotMatch(src, /(?<!sm:)bg-outer/, `${file} must not contain bare mobile bg-outer`)
  }
})
