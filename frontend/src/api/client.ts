import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios'

import { QueryClient } from '@tanstack/react-query'
import { buildLoginRedirectUrl } from '../lib/authRedirect'
import { useAiJobStore } from '../stores/aiJobStore'
import { useCanvasStore } from '../stores/canvasStore'
import { useThemeStore } from '../stores/themeStore'
import { useUploadStore } from '../stores/uploadStore'

export const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } })
let sessionVersion = 0
let sessionController = new AbortController()
export const sessionSignal = () => sessionController.signal
type SessionRequest = InternalAxiosRequestConfig & { sessionVersion?: number; _retry?: boolean }

const api = axios.create({
  baseURL: '/api/v1',
  withCredentials: true,
  paramsSerializer: { indexes: null },
})

let sessionUserId: string | null = null
let accessToken: string | null = null
try {
  sessionUserId = sessionStorage.getItem('session_user_id')
  accessToken = sessionStorage.getItem('access_token')
} catch {
  accessToken = null
}
let refreshing: Promise<string | null> | null = null

const PRESERVED_QUERY_ROOTS = new Set([
  'me',
  'dictionaries',
  'categories',
  'ai-capabilities',
  'auth-capabilities',
  'weather',
])

export function changeSession(token: string | null, userId: string | null = null) {
  sessionUserId = userId
  sessionVersion++
  sessionController.abort()
  sessionController = new AbortController()
  refreshing = null
  setAccessToken(token)
  void queryClient.cancelQueries()
  queryClient.clear()
  useAiJobStore.getState().clearAll()
  useCanvasStore.getState().resetForSession()
  useThemeStore.getState().setSyncError('')
  useUploadStore.getState().reset()
}

/**
 * Clears cached wardrobe and usage state after wiping account data while keeping
 * the active login session and shell-level account/dictionary queries mounted.
 */
export function clearUserDataState() {
  void queryClient.cancelQueries({
    predicate: (query) => !PRESERVED_QUERY_ROOTS.has(String(query.queryKey[0])),
  })
  queryClient.removeQueries({
    predicate: (query) => !PRESERVED_QUERY_ROOTS.has(String(query.queryKey[0])),
  })
  useAiJobStore.getState().clearAll()
  useCanvasStore.getState().reset()
  useUploadStore.getState().reset()
  void queryClient.invalidateQueries({ queryKey: ['me'] })
  void queryClient.invalidateQueries({ queryKey: ['wardrobe-notes'] })
  void queryClient.invalidateQueries({ queryKey: ['assistant-sessions'] })
  void queryClient.invalidateQueries({ queryKey: ['assistant-daily-suggestions'] })
  void queryClient.invalidateQueries({ queryKey: ['global-ai-jobs'] })
  void queryClient.invalidateQueries({ queryKey: ['ai-quota'] })
}

function setAccessToken(token: string | null) {
  accessToken = token
  try {
    if (sessionUserId) sessionStorage.setItem('session_user_id', sessionUserId)
    else sessionStorage.removeItem('session_user_id')
    if (token) sessionStorage.setItem('access_token', token)
    else sessionStorage.removeItem('access_token')
  } catch {
    // Private browsing may only permit in-memory sessions.
  }
}

export function updateAccessToken(token: string) {
  setAccessToken(token)
}

// Capture this before asynchronous file preparation, before Axios owns the request.
export function currentSession() {
  const version = sessionVersion
  return () => sessionVersion === version
}

export function getAccessToken() {
  return accessToken
}

export function hasSessionHint() {
  return Boolean(accessToken || sessionUserId)
}

async function rotateCookie(version: number) {
  const rotate = async () => {
    if (version !== sessionVersion) throw new axios.CanceledError('登录状态已变更')
    return api.post('/auth/refresh')
  }
  // Serialize tabs sharing the same HttpOnly cookie. Older browsers may race.
  if (globalThis.navigator?.locks) return navigator.locks.request('closet-refresh', rotate)
  try {
    return await rotate()
  } catch (error) {
    if (!axios.isAxiosError(error) || error.response?.data?.error?.code !== 'REFRESH_IN_PROGRESS') throw error
    await new Promise((resolve) => setTimeout(resolve, 300))
    return rotate()
  }
}

export async function refreshAccessToken(): Promise<string | null> {
  const version = sessionVersion
  if (!refreshing) {
    refreshing = rotateCookie(version)
      .then((res) => {
        if (version !== sessionVersion) return null
        const previousId = sessionUserId ?? queryClient.getQueryData<{ id: string }>(['me'])?.id
        const nextId = res.data.user.id
        if (previousId && previousId !== nextId) {
          changeSession(res.data.access_token, nextId)
          window.location.replace('/')
          return null
        }
        sessionUserId = nextId
        setAccessToken(res.data.access_token)
        return res.data.access_token as string
      })
      .catch((error: unknown) => {
        if (version !== sessionVersion) return null
        if (!axios.isAxiosError(error) || error.response?.status !== 401) throw error
        const hadSession = Boolean(accessToken || sessionUserId || queryClient.getQueryData(['me']))
        const loc = typeof window !== 'undefined' ? window.location : undefined
        const currentPath =
          loc && typeof loc.pathname === 'string'
            ? `${loc.pathname}${loc.search || ''}${loc.hash || ''}`
            : undefined
        changeSession(null)
        window.location.replace(buildLoginRedirectUrl({ expired: hadSession, currentPath }))
        return null
      })
      .finally(() => {
        if (version === sessionVersion) refreshing = null
      })
  }
  return refreshing
}

api.interceptors.request.use((config: SessionRequest) => {
  config.sessionVersion = sessionVersion
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`
  return config
}, undefined, { synchronous: true })

function assertCurrent(config?: SessionRequest) {
  if (config && config.sessionVersion !== sessionVersion) throw new axios.CanceledError('登录状态已变更')
}

api.interceptors.response.use(
  (res) => {
    assertCurrent(res.config)
    return res
  },
  async (error: AxiosError) => {
    const original = error.config as SessionRequest
    assertCurrent(original)
    const status = error.response?.status
    const code = (error.response?.data as { error?: { code?: string } })?.error?.code
    if ((status === 401 || code === 'TOKEN_EXPIRED') && original && !original._retry && !original.url?.includes('/auth/')) {
      original._retry = true
      const token = await refreshAccessToken()
      assertCurrent(original)
      if (token) {
        original.headers.Authorization = `Bearer ${token}`
        return api(original)
      }
    }
    return Promise.reject(error)
  },
)

export default api
