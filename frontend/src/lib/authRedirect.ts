const AUTH_PATHS = new Set(['/login', '/register', '/forgot-password', '/reset-password'])

export function sanitizeNextPath(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null
  if (trimmed.includes('\\') || /[\x00-\x1f\x7f]/.test(trimmed)) return null
  const pathname = trimmed.split(/[?#]/, 1)[0]
  if (AUTH_PATHS.has(pathname)) return null
  return trimmed
}

export function buildLoginRedirectUrl({
  expired,
  currentPath,
}: {
  expired: boolean
  currentPath?: string | null
}): string {
  const params = new URLSearchParams()
  if (expired) params.set('reason', 'expired')
  const sanitized = sanitizeNextPath(currentPath)
  if (sanitized && sanitized !== '/') params.set('next', sanitized)
  const query = params.toString()
  return query ? `/login?${query}` : '/login'
}

export type AuthErrorField = '' | 'email' | 'password' | 'current_password' | 'confirm_password'
export type AuthErrorMode = 'login' | 'register' | 'forgot' | 'reset' | 'change'

const FALLBACK_MESSAGES: Record<AuthErrorMode, string> = {
  login: '登录失败，请检查账号密码',
  register: '注册失败，请稍后重试',
  forgot: '发送失败，请稍后重试',
  reset: '重置失败，请稍后重试',
  change: '修改密码失败，请稍后重试',
}

export function classifyAuthError(
  err: unknown,
  mode: AuthErrorMode,
): { field: AuthErrorField; message: string } {
  const response = (
    err as {
      response?: {
        status?: number
        data?: { error?: { message?: string; code?: string; details?: { field: string }[] } }
      }
    }
  )?.response
  if (!response) {
    return { field: '', message: '无法连接服务器，请检查网络后重试' }
  }
  const { status, data } = response
  const error = data?.error
  if (status === 429 || error?.code === 'RATE_LIMITED') {
    return { field: '', message: '尝试次数过多，请约 1 分钟后再试' }
  }
  if (typeof status === 'number' && status >= 500 && error?.code !== 'PASSWORD_RESET_DISABLED') {
    return { field: '', message: '服务暂时不可用，请稍后再试' }
  }
  if (error?.code === 'PASSWORD_RESET_DISABLED') {
    return { field: '', message: '当前站点未开启邮件重置密码，请联系站点管理员' }
  }
  if (error?.code === 'RESET_TOKEN_INVALID') {
    return { field: '', message: '重置链接无效或已过期，请重新申请' }
  }
  if (error?.code === 'INVALID_CURRENT_PASSWORD') {
    return { field: 'current_password', message: '当前密码不正确' }
  }
  if (error?.code === 'PASSWORD_UNCHANGED') {
    return { field: 'password', message: '新密码不能与当前密码相同' }
  }
  if (error?.code === 'EMAIL_ALREADY_EXISTS') {
    return { field: 'email', message: '该邮箱已注册，可直接去登录' }
  }
  const detailField = error?.details?.[0]?.field
  if (detailField === 'email') {
    return { field: 'email', message: '邮箱地址无效，请检查用户名和域名' }
  }
  if (detailField === 'password' || detailField === 'new_password') {
    return { field: 'password', message: '密码需为 8 至 64 位，同时包含字母与数字' }
  }
  if (detailField === 'current_password') {
    return { field: 'current_password', message: '请输入当前密码' }
  }
  return {
    field: '',
    message: error?.message || FALLBACK_MESSAGES[mode],
  }
}
