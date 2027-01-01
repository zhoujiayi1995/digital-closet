import api, {
  changeSession,
  sessionSignal,
  getAccessToken,
  queryClient,
  refreshAccessToken,
  updateAccessToken,
} from './client'
import { confirmDuplicateWear } from '../stores/duplicateWearStore'
import type { ThinkingDepth } from '../lib/thinkingDepth'

export const authApi = {
  register: (body: { email: string; password: string; nickname?: string }) =>
    api.post('/auth/register', { ...body, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }).then((r) => {
      changeSession(r.data.access_token, r.data.user.id)
      return r.data
    }),
  login: (body: { email: string; password: string }) =>
    api.post('/auth/login', body).then((r) => {
      changeSession(r.data.access_token, r.data.user.id)
      return r.data
    }),
  logout: () =>
    api.post('/auth/logout').finally(() => {
      changeSession(null)
    }),
  forgotPassword: (body: { email: string }): Promise<{ message: string }> =>
    api.post('/auth/forgot-password', body).then((r) => r.data),
  resetPassword: (body: { token: string; new_password: string }): Promise<{ message: string }> =>
    api.post('/auth/reset-password', body).then((r) => r.data),
  changePassword: (body: { current_password: string; new_password: string }) =>
    api.post('/auth/change-password', body).then((r) => {
      updateAccessToken(r.data.access_token)
      return r.data
    }),
}

export interface AiQuotaItem {
  key: string
  label: string
  description: string
  used: number
  limit: number
  remaining: number
  configured: boolean
}

export interface AiQuotaResponse {
  ai_enabled: boolean
  reset_at: string
  reset_in_seconds: number
  quotas: AiQuotaItem[]
}

export const meApi = {
  get: () => api.get('/me').then((r) => r.data),
  aiQuota: (): Promise<AiQuotaResponse> => api.get('/me/ai-quota').then((r) => r.data),
  patchProfile: (body: object) => api.patch('/me/profile', body).then((r) => r.data),
  uploadPortrait: (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return api.post('/me/portrait', form).then((r) => r.data)
  },
  deletePortrait: () => api.delete('/me/portrait').then((r) => r.data),
  patchSettings: (body: object) => api.patch('/me/settings', body).then((r) => r.data),
  clearData: (): Promise<{
    ok: boolean
    deleted: {
      items: number
      outfits: number
      wear_logs: number
      notes: number
      assistant_sessions: number
      images: number
    }
  }> => api.delete('/me/data').then((r) => r.data),
}

export const dictApi = {
  dictionaries: () => api.get('/meta/dictionaries').then((r) => r.data),
  categories: () => api.get('/categories').then((r) => r.data),
  aiCapabilities: () => api.get('/meta/ai-capabilities').then((r) => r.data),
  authCapabilities: (): Promise<{ password_reset_enabled: boolean; password_reset_expire_minutes: number }> =>
    api.get('/meta/auth-capabilities').then((r) => r.data),
}

export const itemsApi = {
  list: (params: Record<string, unknown>) => api.get('/items', { params }).then((r) => r.data),
  get: (id: string) => api.get(`/items/${id}`).then((r) => r.data),
  upload: (files: File[], allowCloud = false, categoryIds?: number[], names?: string[], force = false) => {
    const form = new FormData()
    files.forEach((f) => form.append('files', f))
    if (categoryIds?.length) {
      categoryIds.forEach((id) => form.append('category_ids', String(id)))
    }
    if (names?.length) {
      names.forEach((name) => form.append('names', name))
    }
    const params: { allow_cloud: boolean; force?: boolean } = { allow_cloud: allowCloud }
    if (force) params.force = true
    return api.post('/items/upload', form, { params }).then((r) => r.data)
  },
  checkDuplicates: (files: File[]) => {
    const form = new FormData()
    files.forEach((f) => form.append('files', f))
    return api.post('/items/check-duplicates', form).then((r) => r.data)
  },
  patch: (id: string, body: object) => api.patch(`/items/${id}`, body).then((r) => r.data),
  status: (id: string, status: string) => api.patch(`/items/${id}/status`, { status }).then((r) => r.data),
  skipSeg: (id: string) => api.post(`/items/${id}/skip-segmentation`).then((r) => r.data),
  resegment: (id: string, allowCloud = false) =>
    api.post(`/items/${id}/resegment`, null, { params: { allow_cloud: allowCloud } }).then((r) => r.data),
  recognizeAttributes: (id: string) => api.post(`/items/${id}/recognize-attributes`).then((r) => r.data),
  remove: (id: string) => api.delete(`/items/${id}`).then((r) => r.data),
  restore: (id: string, undo_token: string) => api.post(`/items/${id}/restore`, { undo_token }).then((r) => r.data),
  batch: (body: { item_ids: string[]; action: string; payload?: object }) =>
    api.post('/items/batch', body).then((r) => r.data),
  facets: () => api.get('/items/facets').then((r) => r.data),
  previewColors: (files: File[]) => {
    const form = new FormData()
    files.forEach((file) => form.append('files', file))
    return api.post('/items/preview-colors', form).then((r) => r.data)
  },
  identify: (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return api.post('/items/identify', form).then((r) => r.data)
  },
  similar: (params: { category_id: number; color?: string; color_hex?: string; warmth?: number; material?: string }) =>
    api.get('/items/similar', { params }).then((r) => r.data),
}

export const outfitsApi = {
  list: (params?: object) => api.get('/outfits', { params }).then((r) => r.data),
  nextDefaultName: () => api.get('/outfits/next-default-name').then((r) => r.data as { name: string }),
  get: (id: string) => api.get(`/outfits/${id}`).then((r) => r.data),
  create: (body: object) => api.post('/outfits', body).then((r) => r.data),
  put: (id: string, body: object) => api.put(`/outfits/${id}`, body).then((r) => r.data),
  patch: (id: string, body: object) => api.patch(`/outfits/${id}`, body).then((r) => r.data),
  remove: (id: string) => api.delete(`/outfits/${id}`).then((r) => r.data),
  duplicate: (id: string) => api.post(`/outfits/${id}/duplicate`).then((r) => r.data),
  createAiRender: (
    id: string,
    body: {
      mode: 'flatlay' | 'model'
      scene_preset?: string
      scene_hint?: string
      set_as_cover?: boolean
      use_portrait?: boolean
    },
  ) => api.post(`/outfits/${id}/ai-render`, body).then((r) => r.data),
  listAiRenders: (id: string) => api.get(`/outfits/${id}/ai-renders`).then((r) => r.data),
  setCoverMode: (id: string, render_id: string | null) =>
    api.patch(`/outfits/${id}/cover-mode`, { render_id }).then((r) => r.data),
  deleteAiRender: (id: string, renderId: string) =>
    api.delete(`/outfits/${id}/ai-renders/${renderId}`).then((r) => r.data),
}

export const weatherApi = {
  geocode: (q: string) => api.get('/weather/geocode', { params: { q } }).then((r) => r.data),
  current: () => api.get('/weather/current').then((r) => r.data),
  forecast: (days = 7) => api.get('/weather/forecast', { params: { days } }).then((r) => r.data),
}

export const calendarApi = {
  month: (start: string, end: string) =>
    api.get('/calendar', { params: { start_date: start, end_date: end } }).then((r) => r.data),
}

async function writeWear(send: (force: boolean) => Promise<{ data: unknown }>, force = false) {
  const signal = sessionSignal()
  let result
  try {
    result = await send(force)
  } catch (err) {
    const problem = (err as { response?: { data?: { error?: { code: string; message: string } } } }).response?.data?.error
    if (force || problem?.code !== 'DUPLICATE_WEAR_LOG') throw err
    const accepted = await confirmDuplicateWear(problem.message, signal)
    if (!accepted || signal.aborted) throw err
    result = await send(true)
  }
  const keys = ['item', 'stats', 'items', 'outfit', 'outfits', 'calendar', 'wear-suggestions', 'me']
  await Promise.all(keys.map((key) => queryClient.invalidateQueries({ queryKey: [key] })))
  return result.data
}

export const wearApi = {
  create: (body: object, force = false) => writeWear((again) => api.post(`/wear-logs?force=${again}`, body), force),
  update: (id: string, body: object, force = false) =>
    writeWear((again) => api.patch(`/wear-logs/${id}?force=${again}`, body), force),
  confirm: (id: string) => writeWear((again) => api.post(`/wear-logs/${id}/confirm?force=${again}`)),
  remove: (id: string) => writeWear(() => api.delete(`/wear-logs/${id}`)),
  suggestions: (date: string) => api.get('/wear-logs/suggestions', { params: { date } }).then((r) => r.data),
}

export const statsApi = {
  overview: () => api.get('/stats/overview').then((r) => r.data),
  distribution: (dimension: string) => api.get('/stats/distribution', { params: { dimension } }).then((r) => r.data),
  items: (type: string) => api.get('/stats/items', { params: { type } }).then((r) => r.data),
  temperature: () => api.get('/stats/temperature').then((r) => r.data),
  sustainability: () => api.get('/stats/sustainability').then((r) => r.data),
}

export const stylingApi = {
  today: (date: string, occasion?: string) =>
    api.get('/styling/today', { params: { date, occasion } }).then((r) => r.data),
}

export const jobsApi = {
  list: (ids: string[]) => api.get('/jobs', { params: { ids: ids.join(',') } }).then((r) => r.data),
  query: (params: { ids?: string[]; active?: boolean; job_type?: string[]; target_id?: string }) =>
    api
      .get('/jobs', {
        params: {
          ids: params.ids && params.ids.length ? params.ids.join(',') : undefined,
          active: params.active ? true : undefined,
          job_type: params.job_type && params.job_type.length ? params.job_type : undefined,
          target_id: params.target_id || undefined,
        },
      })
      .then((r) => r.data),
  get: (id: string) => api.get(`/jobs/${id}`).then((r) => r.data),
}

export interface WardrobeNote {
  id: string
  content: string
  source: 'manual' | 'assistant'
  created_at?: string | null
  updated_at?: string | null
}

export interface WardrobeNotesResponse {
  items: WardrobeNote[]
  total: number
  max_total: number
}

export interface DailyQuickPrompt {
  tag: string
  title: string
  text: string
}

export interface DailySuggestionsResponse {
  date: string
  generation_mode: 'ai' | 'fallback'
  generated_at?: string | null
  is_cached: boolean
  ai_available: boolean
  can_refresh: boolean
  manual_refresh_used: number
  manual_refresh_limit: number
  manual_refresh_remaining: number
  quick_prompts: DailyQuickPrompt[]
}

export const notesApi = {
  list: (): Promise<WardrobeNotesResponse> => api.get('/notes').then((r) => r.data),
  create: (body: { content: string }): Promise<WardrobeNote> => api.post('/notes', body).then((r) => r.data),
  update: (id: string, body: { content: string }): Promise<WardrobeNote> =>
    api.patch(`/notes/${id}`, body).then((r) => r.data),
  remove: (id: string) => api.delete(`/notes/${id}`).then((r) => r.data),
}

export interface AssistantStreamHandlers {
  onStatus?: (data: { stage?: string; label?: string }) => void
  onTool?: (data: { name: string; label: string; state: 'running' | 'done' }) => void
  onDelta?: (data: { text: string }) => void
  onCards?: (data: {
    clean_content?: string
    body?: import('../lib/assistantBody').AdvisorBody | null
    referenced_items: any[]
    suggested_outfits: any[]
    note_proposals: any[]
    tool_traces?: any[]
  }) => void
  onDone?: (data: {
    user_message_id: string
    assistant_message_id: string
    session_id: string
    session_title: string
    model_name?: string
    latency_ms?: number
  }) => void
  onError?: (data: { code?: string; message: string }) => void
}

async function fetchStreamWithAuth(url: string, body: object, signal: AbortSignal): Promise<Response> {
  const doFetch = (token: string | null) =>
    fetch(url, {
      method: 'POST',
      credentials: 'include',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    })

  let resp = await doFetch(getAccessToken())
  signal.throwIfAborted()
  if (resp.status === 401) {
    const refreshed = await refreshAccessToken()
    signal.throwIfAborted()
    if (refreshed) {
      resp = await doFetch(refreshed)
    }
  }
  return resp
}

export const assistantApi = {
  dailySuggestions: (): Promise<DailySuggestionsResponse> =>
    api.get('/assistant/daily-suggestions').then((r) => r.data),
  refreshDailySuggestions: (): Promise<DailySuggestionsResponse> =>
    api.post('/assistant/daily-suggestions/refresh').then((r) => r.data),
  listSessions: (limit = 30) => api.get('/assistant/sessions', { params: { limit } }).then((r) => r.data),
  createSession: (title?: string) => api.post('/assistant/sessions', title ? { title } : {}).then((r) => r.data),
  getSession: (id: string) => api.get(`/assistant/sessions/${id}`).then((r) => r.data),
  renameSession: (id: string, title: string) => api.patch(`/assistant/sessions/${id}`, { title }).then((r) => r.data),
  deleteSession: (id: string) => api.delete(`/assistant/sessions/${id}`).then((r) => r.data),
  discardAttachment: (id: string) => api.delete(`/assistant/attachments/${encodeURIComponent(id)}`),
  uploadAttachment: (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return api.post('/assistant/attachments', form).then((r) => r.data)
  },
  adoptOutfit: (messageId: string, outfitIndex: number, body: { action: 'to_canvas' | 'save'; name?: string }) =>
    api.post(`/assistant/messages/${messageId}/outfits/${outfitIndex}/adopt`, body).then((r) => r.data),
  acceptNote: (
    messageId: string,
    proposalIndex: number,
    body?: { content?: string },
  ) => api.post(`/assistant/messages/${messageId}/notes/${proposalIndex}/accept`, body || {}).then((r) => r.data),
  dismissNote: (messageId: string, proposalIndex: number) =>
    api.post(`/assistant/messages/${messageId}/notes/${proposalIndex}/dismiss`).then((r) => r.data),
  streamMessage: async (
    sessionId: string,
    body: {
      content: string
      focused_item_ids?: string[]
      attachment_image_id?: string | null
      thinking_depth?: ThinkingDepth
    },
    handlers: AssistantStreamHandlers,
    signal?: AbortSignal,
  ) => {
    const account = sessionSignal()
    const controller = new AbortController()
    const cancel = () => controller.abort()
    signal?.throwIfAborted()
    account.addEventListener('abort', cancel)
    signal?.addEventListener('abort', cancel)
    try {
      await readReply(sessionId, body, handlers, controller.signal)
    } finally {
      account.removeEventListener('abort', cancel)
      signal?.removeEventListener('abort', cancel)
    }
  },
}

async function readReply(sessionId: string, body: object, handlers: AssistantStreamHandlers, signal: AbortSignal) {
  const resp = await fetchStreamWithAuth(`/api/v1/assistant/sessions/${sessionId}/messages`, body, signal)
  signal.throwIfAborted()
  if (!resp.ok) {
    let msg = '发送失败，请稍后重试'
    let code: string | undefined
    try {
      const errJson = await resp.json()
      msg = errJson?.error?.message || errJson?.detail || msg
      code = errJson?.error?.code
    } catch {
      // ignore parse failure
    }
    signal.throwIfAborted()
    handlers.onError?.({ code, message: msg })
    return
  }
  if (!resp.body) {
    handlers.onError?.({ message: '流式响应不可用' })
    return
  }
  const reader = resp.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''

  let terminal = false
  const dispatchBlock = (rawBlock: string) => {
    const lines = rawBlock.split(/\r?\n/)
    let eventName = 'message'
    const dataLines: string[] = []
    for (const line of lines) {
      if (!line || line.startsWith(':')) continue
      if (line.startsWith('event:')) eventName = line.slice(6).trim()
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
    }
    if (!dataLines.length) return
    let parsed: any
    try {
      parsed = JSON.parse(dataLines.join('\n'))
    } catch {
      return
    }
    switch (eventName) {
      case 'status':
        handlers.onStatus?.(parsed)
        break
      case 'tool':
        handlers.onTool?.(parsed)
        break
      case 'delta':
        handlers.onDelta?.(parsed)
        break
      case 'cards':
        handlers.onCards?.(parsed)
        break
      case 'done':
        terminal = true
        handlers.onDone?.(parsed)
        break
      case 'error':
        terminal = true
        handlers.onError?.(parsed)
        break
    }
  }

  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', cancel)
  try {
    while (!terminal) {
      const { value, done } = await reader.read()
      signal.throwIfAborted()
      buffer += decoder.decode(value, { stream: !done })
      const blocks = buffer.split(/\r?\n\r?\n/)
      buffer = done ? '' : blocks.pop() || ''
      for (const block of blocks) {
        signal.throwIfAborted()
        if (block.trim()) dispatchBlock(block)
        if (terminal) return
      }
      if (done) {
        handlers.onError?.({ code: 'STREAM_INTERRUPTED', message: '回答中断，请重试' })
        return
      }
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    cancel()
    reader.releaseLock()
  }
}
