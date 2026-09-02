import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios'

const api = axios.create({
  baseURL: '/api/v1',
  withCredentials: true,
})

let accessToken: string | null = null
try {
  accessToken = sessionStorage.getItem('access_token')
} catch {
  accessToken = null
}
let refreshing: Promise<string | null> | null = null

export function setAccessToken(token: string | null) {
  accessToken = token
  if (token) sessionStorage.setItem('access_token', token)
  else sessionStorage.removeItem('access_token')
}

export function getAccessToken() {
  return accessToken
}

api.interceptors.request.use((config) => {
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`
  return config
})

api.interceptors.response.use(
  (res) => res,
  async (error: AxiosError) => {
    const original = error.config as InternalAxiosRequestConfig & { _retry?: boolean }
    const status = error.response?.status
    const code = (error.response?.data as { error?: { code?: string } })?.error?.code
    if ((status === 401 || code === 'TOKEN_EXPIRED') && original && !original._retry && !original.url?.includes('/auth/')) {
      original._retry = true
      if (!refreshing) {
        refreshing = api
          .post('/auth/refresh')
          .then((res) => {
            setAccessToken(res.data.access_token)
            return res.data.access_token as string
          })
          .catch(() => {
            setAccessToken(null)
            window.location.href = '/login'
            return null
          })
          .finally(() => {
            refreshing = null
          })
      }
      const token = await refreshing
      if (token) {
        original.headers.Authorization = `Bearer ${token}`
        return api(original)
      }
    }
    return Promise.reject(error)
  },
)

export default api
