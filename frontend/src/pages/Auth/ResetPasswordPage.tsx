import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { AlertCircle, Eye, EyeOff, Loader2 } from 'lucide-react'
import { authApi } from '../../api'
import { NeonSignboard } from '../../components/ui/NeonSignboard'
import { AmbientBackdrop } from '../../components/layout/AmbientBackdrop'
import { classifyAuthError } from '../../lib/authRedirect'
import { PAGE_TRANSITION } from '../../lib/motion'

export default function ResetPasswordPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [token] = useState(() => (searchParams.get('token') || '').trim())
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [field, setField] = useState<'' | 'password' | 'confirm_password'>('')
  const [error, setError] = useState('')
  const [tokenInvalid, setTokenInvalid] = useState(false)
  const [loading, setLoading] = useState(false)

  const passwordRef = useRef<HTMLInputElement>(null)
  const confirmRef = useRef<HTMLInputElement>(null)
  const submitSpacingClass =
    (field === 'confirm_password' && error) || (!field && error)
      ? ''
      : 'mt-[calc(var(--text-caption-leading)+6px)]'

  // Scrub the one-time token from the URL bar and history immediately after capturing it in state.
  useEffect(() => {
    if (window.location.search.includes('token=')) {
      window.history.replaceState({}, '', '/reset-password')
    }
  }, [])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setField('')
    if (password.length < 8 || password.length > 64 || !/[a-zA-Z]/.test(password) || !/\d/.test(password)) {
      setField('password')
      setError('密码需为 8 至 64 位，同时包含字母与数字')
      passwordRef.current?.focus()
      return
    }
    if (password !== confirmPassword) {
      setField('confirm_password')
      setError('两次输入的密码不一致')
      confirmRef.current?.focus()
      return
    }
    setLoading(true)
    try {
      await authApi.resetPassword({ token, new_password: password })
      navigate('/login?reason=password_reset', { replace: true })
    } catch (err: unknown) {
      const code = (err as { response?: { data?: { error?: { code?: string } } } })?.response?.data?.error?.code
      if (code === 'RESET_TOKEN_INVALID') {
        setTokenInvalid(true)
      }
      const classified = classifyAuthError(err, 'reset')
      if (classified.field === 'password') {
        setField('password')
        passwordRef.current?.focus()
      }
      setError(classified.message)
    } finally {
      setLoading(false)
    }
  }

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
            className="w-full max-w-[430px] mx-auto px-5 py-8 my-auto"
          >
            <NeonSignboard brand="OOTD Studio" title="设置新密码" className="mb-7" />

            {!token || tokenInvalid ? (
              <div className="sticker-card p-5 space-y-4">
                <div
                  role="alert"
                  className="bg-[color-mix(in_srgb,var(--semantic-danger)_10%,transparent)] border border-[color-mix(in_srgb,var(--semantic-danger)_40%,transparent)] rounded-md px-3.5 py-3 text-danger text-body-sm font-bold flex items-start gap-2.5"
                >
                  <AlertCircle size={18} strokeWidth={2.1} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{error || '重置链接无效或已过期，请重新申请'}</span>
                </div>
                <button
                  type="button"
                  className="btn-primary w-full"
                  onClick={() => navigate('/forgot-password', { replace: true })}
                >
                  重新申请重置链接
                </button>
              </div>
            ) : (
              <form onSubmit={submit} className="sticker-card p-5 flex flex-col gap-4" noValidate>
                <div>
                  <label htmlFor="reset-password" className="block text-caption font-bold text-fg-secondary mb-1.5">
                    新密码
                  </label>
                  <div className="relative">
                    <input
                      ref={passwordRef}
                      id="reset-password"
                      name="new_password"
                      className="input pr-12"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      placeholder="8 至 64 位，含字母和数字"
                      required
                      aria-invalid={field === 'password'}
                      aria-describedby={field === 'password' ? 'reset-error' : undefined}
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
                      aria-label={showPassword ? '隐藏新密码' : '显示新密码'}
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
                  {field === 'password' && error && (
                    <p id="reset-error" role="alert" className="text-danger text-caption font-bold mt-1.5">
                      {error}
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="reset-confirm-password" className="block text-caption font-bold text-fg-secondary mb-1.5">
                    确认新密码
                  </label>
                  <div className="relative">
                    <input
                      ref={confirmRef}
                      id="reset-confirm-password"
                      name="confirm_password"
                      className="input pr-12"
                      type={showConfirm ? 'text' : 'password'}
                      autoComplete="new-password"
                      placeholder="再次输入新密码"
                      required
                      aria-invalid={field === 'confirm_password'}
                      aria-describedby={field === 'confirm_password' ? 'reset-error' : undefined}
                      value={confirmPassword}
                      onChange={(e) => {
                        setConfirmPassword(e.target.value)
                        if (field === 'confirm_password' || (!field && error)) {
                          setField('')
                          setError('')
                        }
                      }}
                    />
                    <button
                      type="button"
                      aria-label={showConfirm ? '隐藏确认密码' : '显示确认密码'}
                      aria-pressed={showConfirm}
                      onClick={() => setShowConfirm((prev) => !prev)}
                      className="absolute right-0.5 top-1/2 -translate-y-1/2 w-11 h-11 inline-flex items-center justify-center rounded-md text-fg-secondary hover:text-fg transition-colors"
                    >
                      {showConfirm ? (
                        <EyeOff size={18} strokeWidth={2} aria-hidden="true" />
                      ) : (
                        <Eye size={18} strokeWidth={2} aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  {field === 'confirm_password' && error && (
                    <p id="reset-error" role="alert" className="text-danger text-caption font-bold mt-1.5">
                      {error}
                    </p>
                  )}
                </div>

                {!field && error && (
                  <div
                    id="reset-error"
                    role="alert"
                    className="bg-[color-mix(in_srgb,var(--semantic-danger)_10%,transparent)] border border-[color-mix(in_srgb,var(--semantic-danger)_40%,transparent)] rounded-md px-3 py-2 text-danger text-caption font-bold flex items-start gap-2"
                  >
                    <AlertCircle size={16} strokeWidth={2.1} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                )}

                <button type="submit" aria-busy={loading} className={`btn-primary w-full ${submitSpacingClass}`} disabled={loading}>
                  {loading && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                  <span>{loading ? '正在保存...' : '确认重置密码'}</span>
                </button>
              </form>
            )}

            <p className="mt-6 text-center text-fg-secondary text-body-sm">
              <button
                type="button"
                className="btn-text min-h-[44px] px-2 -my-2.5"
                onClick={() => navigate('/login')}
              >
                返回登录 →
              </button>
            </p>
          </motion.main>

          <div className="pb-6 text-center font-mono text-[10px] text-fg-tertiary">PRIVATE STYLING STUDIO</div>
        </div>
      </div>
    </div>
  )
}
