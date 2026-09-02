import api, { setAccessToken } from './client'

export const authApi = {
  register: (body: { email: string; password: string; nickname?: string }) =>
    api.post('/auth/register', body).then((r) => {
      setAccessToken(r.data.access_token)
      return r.data
    }),
  login: (body: { email: string; password: string }) =>
    api.post('/auth/login', body).then((r) => {
      setAccessToken(r.data.access_token)
      return r.data
    }),
  logout: () => api.post('/auth/logout').finally(() => setAccessToken(null)),
}

export const meApi = {
  get: () => api.get('/me').then((r) => r.data),
  patchProfile: (body: object) => api.patch('/me/profile', body).then((r) => r.data),
  patchSettings: (body: object) => api.patch('/me/settings', body).then((r) => r.data),
}

export const dictApi = {
  dictionaries: () => api.get('/meta/dictionaries').then((r) => r.data),
  categories: () => api.get('/categories').then((r) => r.data),
}

export const itemsApi = {
  list: (params: Record<string, unknown>) => api.get('/items', { params }).then((r) => r.data),
  get: (id: string) => api.get(`/items/${id}`).then((r) => r.data),
  upload: (files: File[]) => {
    const form = new FormData()
    files.forEach((f) => form.append('files', f))
    return api.post('/items/upload', form).then((r) => r.data)
  },
  patch: (id: string, body: object) => api.patch(`/items/${id}`, body).then((r) => r.data),
  status: (id: string, status: string) => api.patch(`/items/${id}/status`, { status }).then((r) => r.data),
  skipSeg: (id: string) => api.post(`/items/${id}/skip-segmentation`).then((r) => r.data),
  resegment: (id: string) => api.post(`/items/${id}/resegment`).then((r) => r.data),
  remove: (id: string) => api.delete(`/items/${id}`).then((r) => r.data),
  restore: (id: string, undo_token: string) => api.post(`/items/${id}/restore`, { undo_token }).then((r) => r.data),
  facets: () => api.get('/items/facets').then((r) => r.data),
}

export const outfitsApi = {
  list: (params?: object) => api.get('/outfits', { params }).then((r) => r.data),
  get: (id: string) => api.get(`/outfits/${id}`).then((r) => r.data),
  create: (body: object) => api.post('/outfits', body).then((r) => r.data),
  put: (id: string, body: object) => api.put(`/outfits/${id}`, body).then((r) => r.data),
  patch: (id: string, body: object) => api.patch(`/outfits/${id}`, body).then((r) => r.data),
  remove: (id: string) => api.delete(`/outfits/${id}`).then((r) => r.data),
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

export const wearApi = {
  create: (body: object, force = false) => api.post(`/wear-logs?force=${force}`, body).then((r) => r.data),
  confirm: (id: string) => api.post(`/wear-logs/${id}/confirm`).then((r) => r.data),
  suggestions: () => api.get('/wear-logs/suggestions').then((r) => r.data),
}

export const statsApi = {
  overview: () => api.get('/stats/overview').then((r) => r.data),
  distribution: (dimension: string) => api.get('/stats/distribution', { params: { dimension } }).then((r) => r.data),
  items: (type: string) => api.get('/stats/items', { params: { type } }).then((r) => r.data),
}

export const stylingApi = {
  suggest: (body: object) => api.post('/styling/suggest', body).then((r) => r.data),
  get: (id: string) => api.get(`/styling/suggestions/${id}`).then((r) => r.data),
  adopt: (sid: string, oid: string, body: object) =>
    api.post(`/styling/suggestions/${sid}/outfits/${oid}/adopt`, body).then((r) => r.data),
  feedback: (body: object) => api.post('/styling/feedback', body).then((r) => r.data),
}

export const jobsApi = {
  list: (ids: string[]) => api.get('/jobs', { params: { ids: ids.join(',') } }).then((r) => r.data),
  get: (id: string) => api.get(`/jobs/${id}`).then((r) => r.data),
}
