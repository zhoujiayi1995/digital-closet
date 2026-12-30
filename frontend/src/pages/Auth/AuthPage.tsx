import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { AlertCircle, CheckCircle2, Eye, EyeOff, Loader2 } from 'lucide-react'
import { authApi, dictApi } from '../../api'
import { NeonSignboard } from '../../components/ui/NeonSignboard'
import { AmbientBackdrop } from '../../components/layout/AmbientBackdrop'
import { classifyAuthError, sanitizeNextPath } from '../../lib/authRedirect'
import { PAGE_TRANSITION } from '../../lib/motion'

export default function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [nickname, setNickname] = useState('')
  const [error, setError] = useState('')
  const [field, setField] = useState('')
  const [loading, setLoading] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [forgotOpen, setForgotOpen] = useState(false)

  const emailRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  const authCaps = useQuery({
    queryKey: ['auth-capabilities'],
    queryFn: dictApi.authCapabilities,
    staleTime: 5 * 60_000,
    retry: false,
    enabled: mode === 'login',
  })
  const resetEnabled = Boolean(authCaps.data?.password_reset_enabled)

  const reason = mode === 'login' ? searchParams.get('reason') : null
  const expiredNotice = reason === 'expired'
  const resetSuccessNotice = reason === 'password_reset'
  const rawNext = sanitizeNextPath(searchParams.get('next'))
  const nextPath = rawNext ?? '/'
  const switchQuery = rawNext && rawNext !== '/' ? `?next=${encodeURIComponent(rawNext)}` : ''

  useEffect(() => {
    setError('')
    setField('')
    setPassword('')
    setShowPassword(false)
    setForgotOpen(false)
  }, [mode])

  function focusField(target: '' | 'email' | 'password' | 'current_password' | 'confirm_password') {
    if (target === 'email') emailRef.current?.focus()
    else if (target === 'password') passwordRef.current?.focus()
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setField('')
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setField('email')
      setError('请输入完整邮箱，例如 you@example.com')
      emailRef.current?.focus()
      return
    }
    if (!password || (mode === 'register' && (password.length < 8 || password.length > 64 || !/[a-zA-Z]/.test(password) || !/\d/.test(password)))) {
      setField('password')
      setError(mode === 'login' ? '请输入密码' : '密码需为 8 至 64 位，同时包含字母与数字')
      passwordRef.current?.focus()
      return
    }
    setLoading(true)
    try {
      if (mode === 'register') await authApi.register({ email: email.trim(), password, nickname: nickname.trim() || undefined })
      else await authApi.login({ email: email.trim(), password })
      navigate(nextPath, { replace: true })
    } catch (err: unknown) {
      const classified = classifyAuthError(err, mode)
      setField(classified.field)
      setError(classified.message)
      focusField(classified.field)
    } finally {
      setLoading(false)
    }
  }

  const fieldFeedback = error && (
    <p id="auth-error" role="alert" className="text-danger text-caption font-bold mt-1.5">
      {error}
    </p>
  )
  const showPasswordError = field === 'password' && Boolean(error)
  const showFormError = !field && Boolean(error)
  const showForgotHelp = mode === 'login' && !resetEnabled && forgotOpen
  // Align button top gap with the visual gap between two input boxes (gap-4 + caption label + mb-1.5).
  const submitSpacingClass =
    showPasswordError || showFormError || showForgotHelp
      ? ''
      : 'mt-[calc(var(--text-caption-leading)+6px)]'

  return (
    <div className="min-h-[100dvh] w-full bg-base sm:bg-outer md:bg-base flex justify-center md:block">
      <div className="w-full max-w-[430px] md:max-w-none min-h-[100dvh] bg-base text-fg relative isolate sm:border-x-2 sm:border-line-hard sm:shadow-md md:border-x-0 md:shadow-none flex flex-col overflow-x-clip">
        <AmbientBackdrop variant="auth" />
        <div
          aria-hidden="true"
          className="pwa-status-shield fixed top-0 inset-x-0 z-40 pointer-events-none"
        />

        <div className="relative flex-1 flex flex-col justify-between pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
          <motion.main
            initial={PAGE_TRANSITION.initial}
            animate={PAGE_TRANSITION.animate}
            transition={PAGE_TRANSITION.transition}
            className="w-full max-w-[430px] lg:max-w-[920px] mx-auto px-5 py-8 my-auto"
          >
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_420px] gap-7 lg:gap-12 items-center">
              <div className="lg:text-left">
                <NeonSignboard
                  brand="OOTD Studio"
                  title={mode === 'login' ? '欢迎回来' : '开启灵感衣橱'}
                  className="lg:mb-6"
                />
                <div className="hidden lg:flex flex-wrap justify-center gap-2 mt-5">
                  <span className="sticker-badge sticker-badge-acid -rotate-2">WEATHER SMART</span>
                  <span className="sticker-badge sticker-badge-violet rotate-1">AI STYLIST</span>
                  <span className="sticker-badge sticker-badge-dark -rotate-1">COLLAGE STUDIO</span>
                </div>
                <p className="hidden lg:block text-body-sm text-fg-secondary text-center mt-5 max-w-[340px] mx-auto leading-relaxed">
                  把每一件衣服装进数字画布，按温度与场合一键试搭、记录灵感与穿着规律。
                </p>
              </div>

              <div>

            {expiredNotice && (
              <div
                role="status"
                className="mb-4 bg-sunken border border-line-strong rounded-md px-3.5 py-2.5 text-body-sm text-fg flex items-start gap-2"
              >
                <AlertCircle size={16} strokeWidth={2.1} className="shrink-0 mt-0.5 text-fg-secondary" aria-hidden="true" />
                <span>登录状态已过期，请重新登录以继续</span>
              </div>
            )}

            {resetSuccessNotice && (
              <div
                role="status"
                className="mb-4 bg-[color-mix(in_srgb,var(--semantic-success)_12%,var(--bg-elevated))] border border-[color-mix(in_srgb,var(--semantic-success)_45%,transparent)] rounded-md px-3.5 py-2.5 text-body-sm text-fg flex items-start gap-2"
              >
                <CheckCircle2 size={16} strokeWidth={2.1} className="shrink-0 mt-0.5 text-success" aria-hidden="true" />
                <span>密码已重置，请使用新密码登录</span>
              </div>
            )}

            <form onSubmit={submit} className="sticker-card p-5 flex flex-col gap-4" noValidate>
              <div>
                <label htmlFor="auth-email" className="block text-caption font-bold text-fg-secondary mb-1.5">
                  邮箱
                </label>
                <input
                  ref={emailRef}
                  id="auth-email"
                  name="email"
                  className="input"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  required
                  aria-invalid={field === 'email'}
                  aria-describedby={field === 'email' ? 'auth-error' : undefined}
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value)
                    if (field === 'email' || (!field && error)) {
                      setField('')
                      setError('')
                    }
                  }}
                />
                {field === 'email' && fieldFeedback}
              </div>

              {mode === 'register' && (
                <div>
                  <label htmlFor="auth-nickname" className="block text-caption font-bold text-fg-secondary mb-1.5">
                    昵称（选填）
                  </label>
                  <input
                    id="auth-nickname"
                    name="nickname"
                    className="input"
                    autoComplete="nickname"
                    placeholder="怎么称呼你"
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    maxLength={20}
                  />
                </div>
              )}

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label htmlFor="auth-password" className="text-caption font-bold text-fg-secondary">
                    密码
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      aria-expanded={resetEnabled ? undefined : forgotOpen}
                      aria-controls={resetEnabled ? undefined : 'forgot-password-help'}
                      onClick={() => {
                        if (resetEnabled) navigate('/forgot-password', { state: { email: email.trim() } })
                        else setForgotOpen((prev) => !prev)
                      }}
                      className="min-h-[44px] -my-3 px-1 inline-flex items-center text-caption font-bold text-fg-secondary hover:text-fg underline underline-offset-4 transition-colors"
                    >
                      忘记密码？
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    ref={passwordRef}
                    id="auth-password"
                    name="password"
                    className="input pr-12"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    placeholder={mode === 'login' ? '请输入密码' : '8 至 64 位，含字母和数字'}
                    required
                    aria-invalid={field === 'password'}
                    aria-describedby={field === 'password' ? 'auth-error' : undefined}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value)
                      if (field === 'password' || (!field && error)) {
                        setField('')
                        setError('')
                      }
                    }}
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? '隐藏密码' : '显示密码'}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-0.5 top-1/2 -translate-y-1/2 w-11 h-11 inline-flex items-center justify-center rounded-md text-fg-secondary hover:text-fg transition-colors"
                  >
                    {showPassword ? (
                      <EyeOff size={18} strokeWidth={2} aria-hidden="true" />
                    ) : (
                      <Eye size={18} strokeWidth={2} aria-hidden="true" />
                    )}
                  </button>
                </div>
                {showPasswordError && fieldFeedback}
                {showForgotHelp && (
                  <div
                    id="forgot-password-help"
                    role="region"
                    aria-label="找回密码说明"
                    className="mt-2 bg-sunken border border-line rounded-md px-3 py-2 text-caption text-fg-secondary leading-relaxed"
                  >
                    本应用为私密自建衣橱，暂未接入邮件找回密码。如需重置密码，请联系站点管理员处理；连续尝试失败被临时限制时，请约 1 分钟后再试。
                  </div>
                )}
              </div>

              {showFormError && (
                <div
                  id="auth-error"
                  role="alert"
                  className="bg-[color-mix(in_srgb,var(--semantic-danger)_10%,transparent)] border border-[color-mix(in_srgb,var(--semantic-danger)_40%,transparent)] rounded-md px-3 py-2 text-danger text-caption font-bold flex items-start gap-2"
                >
                  <AlertCircle size={16} strokeWidth={2.1} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                aria-busy={loading}
                className={`btn-primary w-full ${submitSpacingClass}`}
                disabled={loading}
              >
                {loading && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                <span>
                  {loading
                    ? mode === 'login'
                      ? '正在登录...'
                      : '正在注册...'
                    : mode === 'login'
                      ? '登录进入'
                      : '注册并开始搭配'}
                </span>
              </button>
            </form>

            <p className="mt-6 text-center text-fg-secondary text-body-sm">
              {mode === 'login' ? (
                <>
                  还没有账号？{' '}
                  <button
                    type="button"
                    className="btn-text min-h-[44px] px-2 -my-2.5"
                    onClick={() => navigate(`/register${switchQuery}`)}
                  >
                    去注册 →
                  </button>
                </>
              ) : (
                <>
                  已有账号？{' '}
                  <button
                    type="button"
                    className="btn-text min-h-[44px] px-2 -my-2.5"
                    onClick={() => navigate(`/login${switchQuery}`)}
                  >
                    去登录 →
                  </button>
                </>
              )}
            </p>
              </div>
            </div>
          </motion.main>

          <div className="pb-6 text-center font-mono text-[10px] text-fg-tertiary">PRIVATE STYLING STUDIO</div>
        </div>
      </div>
    </div>
  )
}
