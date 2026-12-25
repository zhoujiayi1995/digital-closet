import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios'

import { QueryClient } from '@tanstack/react-query'
import { useAiJobStore } from '../stores/aiJobStore'
import { useCanvasStore } from '../stores/canvasStore'
import { useUploadStore } from '../stores/uploadStore'

export const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } })
let sessionVersion = 0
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

export function changeSession(token: string | null, userId: string | null = null) {
  sessionUserId = userId
  sessionVersion++
  refreshing = null
  void queryClient.cancelQueries()
  queryClient.clear()
  useAiJobStore.getState().clearAll()
  useCanvasStore.getState().reset()
  useUploadStore.getState().reset()
  setAccessToken(token)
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

// Capture this before asynchronous file preparation, before Axios owns the request.
export function currentSession() {
  const version = sessionVersion
  return () => sessionVersion === version
}

export function getAccessToken() {
  return accessToken
}

export async function refreshAccessToken(): Promise<string | null> {
  const version = sessionVersion
  if (!refreshing) {
    refreshing = api
      .post('/auth/refresh')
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
      .catch(() => {
        if (version !== sessionVersion) return null
        changeSession(null)
        window.location.href = '/login'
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
