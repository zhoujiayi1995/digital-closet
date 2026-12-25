import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from './api/client'
import { MotionConfig } from 'framer-motion'
import App from './App'
import { initTheme } from './stores/themeStore'
import './styles/globals.css'

const RELOAD_KEY = 'dc:chunk_reload_at'

function reloadOnceOnStaleChunk() {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) || '0')
    if (Date.now() - last > 10_000) {
      sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
      window.location.reload()
    }
  } catch {
    window.location.reload()
  }
}

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault()
  reloadOnceOnStaleChunk()
})

try {
  initTheme()
} catch {
  document.documentElement.setAttribute('data-theme', 'dark')
}

const root = document.getElementById('root')

try {
  if (!root) throw new Error('root missing')
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <MotionConfig reducedMotion="user">
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </QueryClientProvider>
      </MotionConfig>
    </React.StrictMode>,
  )
} catch (err) {
  if (root) root.textContent = `页面加载失败：${err instanceof Error ? err.message : String(err)}`
}
