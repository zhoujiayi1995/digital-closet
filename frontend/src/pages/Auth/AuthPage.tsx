import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { authApi } from '../../api'
import { MarqueeTicker } from '../../components/ui/primitives'
import { NeonSignboard } from '../../components/ui/NeonSignboard'
import { AmbientBackdrop } from '../../components/layout/AmbientBackdrop'
import { PAGE_TRANSITION } from '../../lib/motion'

export default function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [nickname, setNickname] = useState('')
  const [error, setError] = useState('')
  const [field, setField] = useState('')
  const [loading, setLoading] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setField('')
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setField('email')
      setError('请输入完整邮箱，例如 you@example.com')
      return
    }
    if (!password || (mode === 'register' && (password.length < 8 || password.length > 64 || !/[a-zA-Z]/.test(password) || !/\d/.test(password)))) {
      setField('password')
      setError(mode === 'login' ? '请输入密码' : '密码需为 8 至 64 位，同时包含字母与数字')
      return
    }
    setLoading(true)
    try {
      if (mode === 'register') await authApi.register({ email: email.trim(), password, nickname: nickname.trim() || undefined })
      else await authApi.login({ email: email.trim(), password })
      navigate('/')
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: { message?: string; code?: string; details?: { field: string }[] } } } })?.response?.data
        ?.error
      const invalid = msg?.code === 'EMAIL_ALREADY_EXISTS' ? 'email' : msg?.details?.[0]?.field
      if (invalid === 'email') {
        setField(invalid)
        setError(msg?.code === 'EMAIL_ALREADY_EXISTS' ? '该邮箱已注册，可直接去登录' : '邮箱地址无效，请检查用户名和域名')
      } else if (invalid === 'password') {
        setField(invalid)
        setError('密码需为 8 至 64 位，同时包含字母与数字')
      } else {
        setError(msg?.message || (mode === 'login' ? '登录失败，请检查账号密码' : '注册失败，请稍后重试'))
      }
    } finally {
      setLoading(false)
    }
  }

  const feedback = error && <p id="auth-error" role="alert" className="text-danger text-caption font-bold mt-1.5">{error}</p>
  const showPasswordHint = mode === 'register' && !field
  const showPasswordError = field === 'password' && Boolean(error)
  const showFormError = !field && Boolean(error)
  // Align button top gap with the visual gap between two input boxes (gap-4 + caption label + mb-1.5).
  const submitSpacingClass = showPasswordHint
    ? 'mt-1'
    : showPasswordError || showFormError
      ? ''
      : 'mt-[calc(var(--text-caption-leading)+6px)]'

  return (
    <div className="min-h-[100dvh] w-full bg-outer flex justify-center">
      <div className="w-full max-w-[430px] min-h-[100dvh] bg-base text-fg relative isolate sm:border-x-2 sm:border-line-hard sm:shadow-md flex flex-col overflow-x-clip">
        <AmbientBackdrop variant="auth" />
        <div
          aria-hidden="true"
          className="pwa-status-shield fixed top-0 left-1/2 -translate-x-1/2 z-40 w-full max-w-[430px] pointer-events-none"
        />

        <div className="relative flex-1 flex flex-col justify-between pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
          <div className="pt-8">
            <MarqueeTicker items={['OOTD STUDIO', 'MIX & MATCH', 'STREET COLLAGE', 'DIGITAL CLOSET']} />
          </div>

        <motion.div
          initial={PAGE_TRANSITION.initial}
          animate={PAGE_TRANSITION.animate}
          transition={PAGE_TRANSITION.transition}
          className="px-5 py-8 my-auto"
        >
          <NeonSignboard
            brand="OOTD Studio"
            title={mode === 'login' ? '欢迎回来' : '开启灵感衣橱'}
            className="mb-7"
          />

          <form onSubmit={submit} onChange={() => { setField(''); setError('') }} className="sticker-card p-5 flex flex-col gap-4" noValidate>
            <label>
              <div className="text-caption font-bold text-fg-secondary mb-1.5">邮箱</div>
              <input
                className="input"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                required
                aria-invalid={field === 'email'}
                aria-describedby={field === 'email' ? 'auth-error' : undefined}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              {field === 'email' && feedback}
            </label>

            {mode === 'register' && (
              <label>
                <div className="text-caption font-bold text-fg-secondary mb-1.5">昵称（选填）</div>
                <input
                  className="input"
                  autoComplete="nickname"
                  placeholder="怎么称呼你"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  maxLength={20}
                />
              </label>
            )}

            <label>
              <div className="text-caption font-bold text-fg-secondary mb-1.5">密码</div>
              <input
                className="input"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                placeholder={mode === 'login' ? '请输入密码' : '8 至 64 位，含字母和数字'}
                required
                aria-invalid={field === 'password'}
                aria-describedby={field === 'password' ? 'auth-error' : mode === 'register' && !field ? 'password-hint' : undefined}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              {showPasswordError && feedback}
              {showPasswordHint && (
                <p id="password-hint" className="text-micro text-fg-tertiary mt-1.5">
                  8 至 64 位，需同时包含字母与数字
                </p>
              )}
            </label>

            {showFormError && feedback}

            <button className={`btn-primary w-full ${submitSpacingClass}`} disabled={loading}>
              {loading ? '处理中...' : mode === 'login' ? '登录进入' : '注册并开始搭配'}
            </button>
          </form>

          <p className="mt-6 text-center text-fg-secondary text-body-sm">
            {mode === 'login' ? (
              <>
                还没有账号？{' '}
                <button type="button" className="btn-text" onClick={() => navigate('/register')}>
                  去注册 →
                </button>
              </>
            ) : (
              <>
                已有账号？{' '}
                <button type="button" className="btn-text" onClick={() => navigate('/login')}>
                  去登录 →
                </button>
              </>
            )}
          </p>
        </motion.div>

          <div className="pb-6 text-center font-mono text-[10px] text-fg-tertiary">PRIVATE STYLING STUDIO</div>
        </div>
      </div>
    </div>
  )
}
