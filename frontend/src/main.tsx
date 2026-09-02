import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App'
import { initTheme } from './stores/themeStore'
import './styles/globals.css'

try {
  initTheme()
} catch {
  document.documentElement.setAttribute('data-theme', 'light')
}

const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } })
const root = document.getElementById('root')

try {
  if (!root) throw new Error('root missing')
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <QueryClientProvider client={qc}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </QueryClientProvider>
    </React.StrictMode>,
  )
} catch (err) {
  if (root) root.textContent = `页面加载失败：${err instanceof Error ? err.message : String(err)}`
}
