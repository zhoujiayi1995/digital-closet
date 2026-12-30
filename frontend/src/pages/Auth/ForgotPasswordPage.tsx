import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react'
import { authApi, dictApi } from '../../api'
import { NeonSignboard } from '../../components/ui/NeonSignboard'
import { AmbientBackdrop } from '../../components/layout/AmbientBackdrop'
import { classifyAuthError } from '../../lib/authRedirect'
import { PAGE_TRANSITION } from '../../lib/motion'

export default function ForgotPasswordPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const initialEmail = ((location.state as { email?: string } | null)?.email || '').trim()

  const [email, setEmail] = useState(initialEmail)
  const [error, setError] = useState('')
  const [field, setField] = useState<'' | 'email'>('')
  const [loading, setLoading] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [cooldown, setCooldown] = useState(0)

  const emailRef = useRef<HTMLInputElement>(null)
  const submitSpacingClass = error ? '' : 'mt-[calc(var(--text-caption-leading)+6px)]'

  const authCaps = useQuery({
    queryKey: ['auth-capabilities'],
    queryFn: dictApi.authCapabilities,
    staleTime: 5 * 60_000,
    retry: false,
  })
  const expireMinutes = authCaps.data?.password_reset_expire_minutes ?? 15

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [cooldown])

  async function sendReset(targetEmail: string) {
    setError('')
    setField('')
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      setField('email')
      setError('请输入完整邮箱，例如 you@example.com')
      emailRef.current?.focus()
      return
    }
    setLoading(true)
    try {
      await authApi.forgotPassword({ email: targetEmail })
      setSubmitted(true)
      setCooldown(60)
    } catch (err: unknown) {
      const classified = classifyAuthError(err, 'forgot')
      setField(classified.field === 'email' ? 'email' : '')
      setError(classified.message)
      if (classified.field === 'email') emailRef.current?.focus()
    } finally {
      setLoading(false)
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    void sendReset(email.trim())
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
            <NeonSignboard brand="OOTD Studio" title="找回密码" className="mb-7" />

            {submitted ? (
              <div className="sticker-card p-5 space-y-4">
                <div
                  role="status"
                  className="bg-[color-mix(in_srgb,var(--semantic-success)_12%,var(--bg-elevated))] border border-[color-mix(in_srgb,var(--semantic-success)_45%,transparent)] rounded-md px-3.5 py-3 text-body-sm text-fg flex items-start gap-2.5"
                >
                  <CheckCircle2 size={18} strokeWidth={2.1} className="shrink-0 mt-0.5 text-success" aria-hidden="true" />
                  <div className="space-y-1">
                    <p className="font-bold">重置邮件已发出</p>
                    <p className="text-caption text-fg-secondary leading-relaxed">
                      如果该邮箱已注册，我们已向 <span className="font-mono text-fg">{email.trim()}</span> 发送一次性重置链接，请在{' '}
                      {expireMinutes} 分钟内查收收件箱或垃圾邮件箱。
                    </p>
                  </div>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="bg-[color-mix(in_srgb,var(--semantic-danger)_10%,transparent)] border border-[color-mix(in_srgb,var(--semantic-danger)_40%,transparent)] rounded-md px-3 py-2 text-danger text-caption font-bold flex items-start gap-2"
                  >
                    <AlertCircle size={16} strokeWidth={2.1} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                )}

                <div className="flex flex-col gap-2.5">
                  <button
                    type="button"
                    className="btn-primary w-full"
                    onClick={() => navigate('/login', { replace: true })}
                  >
                    返回登录
                  </button>
                  <button
                    type="button"
                    className="btn-ghost w-full min-h-[44px]"
                    disabled={loading || cooldown > 0}
                    onClick={() => void sendReset(email.trim())}
                  >
                    {loading && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                    <span>{cooldown > 0 ? `${cooldown} 秒后可重新发送` : '重新发送链接'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="sticker-card p-5 flex flex-col gap-4" noValidate>
                <p className="text-caption text-fg-secondary leading-relaxed">
                  输入你注册时使用的邮箱，我们会发送一条 {expireMinutes} 分钟内有效的一次性重置链接。
                </p>

                <div>
                  <label htmlFor="forgot-email" className="block text-caption font-bold text-fg-secondary mb-1.5">
                    邮箱
                  </label>
                  <input
                    ref={emailRef}
                    id="forgot-email"
                    name="email"
                    className="input"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    required
                    aria-invalid={field === 'email'}
                    aria-describedby={field === 'email' ? 'forgot-error' : undefined}
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value)
                      if (field === 'email' || (!field && error)) {
                        setField('')
                        setError('')
                      }
                    }}
                  />
                  {field === 'email' && error && (
                    <p id="forgot-error" role="alert" className="text-danger text-caption font-bold mt-1.5">
                      {error}
                    </p>
                  )}
                </div>

                {!field && error && (
                  <div
                    id="forgot-error"
                    role="alert"
                    className="bg-[color-mix(in_srgb,var(--semantic-danger)_10%,transparent)] border border-[color-mix(in_srgb,var(--semantic-danger)_40%,transparent)] rounded-md px-3 py-2 text-danger text-caption font-bold flex items-start gap-2"
                  >
                    <AlertCircle size={16} strokeWidth={2.1} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                )}

                <button type="submit" aria-busy={loading} className={`btn-primary w-full ${submitSpacingClass}`} disabled={loading}>
                  {loading && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                  <span>{loading ? '正在发送...' : '发送重置链接'}</span>
                </button>
              </form>
            )}

            <p className="mt-6 text-center text-fg-secondary text-body-sm">
              想起密码了？{' '}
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
