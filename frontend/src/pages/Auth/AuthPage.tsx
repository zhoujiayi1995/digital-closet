import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { authApi } from '../../api'

export default function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [nickname, setNickname] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (password.length < 8 || !/[a-zA-Z]/.test(password) || !/\d/.test(password)) {
      setError('密码须 8 位以上，同时包含字母与数字')
      return
    }
    setLoading(true)
    try {
      if (mode === 'register') await authApi.register({ email, password, nickname: nickname || undefined })
      else await authApi.login({ email, password })
      navigate('/')
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: { message?: string; code?: string } } } })?.response?.data?.error
      if (msg?.code === 'EMAIL_ALREADY_EXISTS') setError('该邮箱已注册')
      else setError(msg?.message || '登录失败，请重试')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-svh bg-base px-6 py-16 max-w-md mx-auto page-enter">
      <div className="label">DIGITAL CLOSET</div>
      <h1 className="serif-display text-[40px] leading-[48px] mt-3 mb-12">
        {mode === 'login' ? '欢迎回来' : '开始整理衣柜'}
      </h1>
      <form onSubmit={submit} className="flex flex-col gap-6">
        <label>
          <div className="label mb-2">EMAIL</div>
          <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        {mode === 'register' && (
          <label>
            <div className="label mb-2">NICKNAME</div>
            <input className="input" value={nickname} onChange={(e) => setNickname(e.target.value)} maxLength={20} />
          </label>
        )}
        <label>
          <div className="label mb-2">PASSWORD</div>
          <input className="input" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p className="text-accent-alt text-[13px]">{error}</p>}
        <button className="btn-primary mt-4" disabled={loading}>
          {loading ? '处理中' : mode === 'login' ? '登录' : '注册并进入'}
        </button>
      </form>
      <p className="mt-8 text-fg-secondary text-[13px]">
        {mode === 'login' ? (
          <>
            还没有账号？ <button className="btn-text" onClick={() => navigate('/register')}>去注册</button>
          </>
        ) : (
          <>
            已有账号？ <button className="btn-text" onClick={() => navigate('/login')}>去登录</button>
          </>
        )}
      </p>
    </div>
  )
}
