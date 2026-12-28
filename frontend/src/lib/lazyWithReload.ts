import { lazy, type ComponentType } from 'react'

const RELOAD_KEY = 'dc:chunk_reload_at'

export function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return (
    msg.includes('Importing a module script failed') ||
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('ChunkLoadError')
  )
}

export function appErrorCopy(err: unknown): { title: string; body: string; action: string } {
  if (isChunkLoadError(err)) {
    return {
      title: '页面已更新',
      body: '刷新后即可继续使用。',
      action: '立即刷新',
    }
  }
  return {
    title: '页面暂时打不开',
    body: '刷新后再试一次。',
    action: '重新加载',
  }
}

/** React.lazy that reloads once when a deploy has replaced the chunk it asks for. */
export function lazyWithReload<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>) {
  return lazy(async () => {
    try {
      return await factory()
    } catch (err) {
      if (isChunkLoadError(err)) {
        try {
          const last = Number(sessionStorage.getItem(RELOAD_KEY) || '0')
          if (Date.now() - last > 10_000) {
            sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
            window.location.reload()
            return await new Promise<{ default: T }>(() => {})
          }
        } catch {
          window.location.reload()
        }
      }
      throw err
    }
  })
}
