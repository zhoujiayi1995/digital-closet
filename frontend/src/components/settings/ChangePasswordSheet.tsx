import { useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { AlertCircle, Eye, EyeOff, Loader2, X } from 'lucide-react'
import { authApi } from '../../api'
import { BottomSheet, type SheetDragProps } from '../ui/BottomSheet'
import { classifyAuthError, type AuthErrorField } from '../../lib/authRedirect'

export function ChangePasswordSheet({
  open,
  onClose,
  onSuccess,
}: {
  open: boolean
  onClose: () => void
  onSuccess: () => void
}) {
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      ariaLabelledBy="change-password-title"
      sizing="auto"
      zClassName="z-50"
    >
      {({ drag }) => (
        <ChangePasswordContent onClose={onClose} onSuccess={onSuccess} drag={drag} />
      )}
    </BottomSheet>
  )
}

function ChangePasswordContent({
  onClose,
  onSuccess,
  drag,
}: {
  onClose: () => void
  onSuccess: () => void
  drag: SheetDragProps
}) {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showCurrent, setShowCurrent] = useState(false)
  const [showNew, setShowNew] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [field, setField] = useState<AuthErrorField>('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const currentRef = useRef<HTMLInputElement>(null)
  const newRef = useRef<HTMLInputElement>(null)
  const confirmRef = useRef<HTMLInputElement>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setField('')
    setError('')
    if (!currentPassword) {
      setField('current_password')
      setError('请输入当前密码')
      currentRef.current?.focus()
      return
    }
    if (
      newPassword.length < 8 ||
      newPassword.length > 64 ||
      !/[a-zA-Z]/.test(newPassword) ||
      !/\d/.test(newPassword)
    ) {
      setField('password')
      setError('密码需为 8 至 64 位，同时包含字母与数字')
      newRef.current?.focus()
      return
    }
    if (newPassword === currentPassword) {
      setField('password')
      setError('新密码不能与当前密码相同')
      newRef.current?.focus()
      return
    }
    if (newPassword !== confirmPassword) {
      setField('confirm_password')
      setError('两次输入的新密码不一致')
      confirmRef.current?.focus()
      return
    }
    setLoading(true)
    try {
      await authApi.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      })
      onSuccess()
      onClose()
    } catch (err: unknown) {
      const classified = classifyAuthError(err, 'change')
      setField(classified.field)
      setError(classified.message)
      if (classified.field === 'current_password') currentRef.current?.focus()
      else if (classified.field === 'password') newRef.current?.focus()
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex-auto min-h-0 flex flex-col">
      <motion.header
        {...drag}
        className="px-4 pb-3 border-b-2 border-line-hard bg-elevated flex items-center justify-between gap-2 shrink-0 touch-none select-none"
      >
        <div className="min-w-0">
          <div className="label">SECURITY</div>
          <h2 id="change-password-title" className="display-title text-h2 leading-tight mt-0.5">
            修改密码
          </h2>
        </div>
        <button
          type="button"
          className="btn-icon min-w-[36px] min-h-[36px] shrink-0"
          aria-label="关闭"
          onClick={onClose}
        >
          <X size={17} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </motion.header>

      <div className="flex-auto min-h-0 overflow-y-auto overscroll-contain px-4 py-4 pb-[max(24px,env(safe-area-inset-bottom))]">
        <form onSubmit={submit} className="flex flex-col gap-3.5" noValidate>
          <p className="text-caption text-fg-secondary leading-relaxed">
            修改成功后，当前设备保持登录，其他已登录设备需重新登录。
          </p>

          <div>
            <label
              htmlFor="change-current-password"
              className="block text-caption font-bold text-fg-secondary mb-1.5"
            >
              当前密码
            </label>
            <div className="relative">
              <input
                ref={currentRef}
                id="change-current-password"
                name="current_password"
                className="input pr-12"
                type={showCurrent ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="请输入当前密码"
                required
                aria-invalid={field === 'current_password'}
                aria-describedby={field === 'current_password' ? 'change-pw-error' : undefined}
                value={currentPassword}
                onChange={(e) => {
                  setCurrentPassword(e.target.value)
                  if (field === 'current_password' || (!field && error)) {
                    setField('')
                    setError('')
                  }
                }}
              />
              <button
                type="button"
                aria-label={showCurrent ? '隐藏当前密码' : '显示当前密码'}
                aria-pressed={showCurrent}
                onClick={() => setShowCurrent((prev) => !prev)}
                className="absolute right-0.5 top-1/2 -translate-y-1/2 w-11 h-11 inline-flex items-center justify-center rounded-md text-fg-secondary hover:text-fg transition-colors"
              >
                {showCurrent ? (
                  <EyeOff size={18} strokeWidth={2} aria-hidden="true" />
                ) : (
                  <Eye size={18} strokeWidth={2} aria-hidden="true" />
                )}
              </button>
            </div>
            {field === 'current_password' && error && (
              <p id="change-pw-error" role="alert" className="text-danger text-caption font-bold mt-1.5">
                {error}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="change-new-password"
              className="block text-caption font-bold text-fg-secondary mb-1.5"
            >
              新密码
            </label>
            <div className="relative">
              <input
                ref={newRef}
                id="change-new-password"
                name="new_password"
                className="input pr-12"
                type={showNew ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="8 至 64 位，含字母和数字"
                required
                aria-invalid={field === 'password'}
                aria-describedby={field === 'password' ? 'change-pw-error' : undefined}
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value)
                  if (field === 'password' || (!field && error)) {
                    setField('')
                    setError('')
                  }
                }}
              />
              <button
                type="button"
                aria-label={showNew ? '隐藏新密码' : '显示新密码'}
                aria-pressed={showNew}
                onClick={() => setShowNew((prev) => !prev)}
                className="absolute right-0.5 top-1/2 -translate-y-1/2 w-11 h-11 inline-flex items-center justify-center rounded-md text-fg-secondary hover:text-fg transition-colors"
              >
                {showNew ? (
                  <EyeOff size={18} strokeWidth={2} aria-hidden="true" />
                ) : (
                  <Eye size={18} strokeWidth={2} aria-hidden="true" />
                )}
              </button>
            </div>
            {field === 'password' && error && (
              <p id="change-pw-error" role="alert" className="text-danger text-caption font-bold mt-1.5">
                {error}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="change-confirm-password"
              className="block text-caption font-bold text-fg-secondary mb-1.5"
            >
              确认新密码
            </label>
            <div className="relative">
              <input
                ref={confirmRef}
                id="change-confirm-password"
                name="confirm_password"
                className="input pr-12"
                type={showConfirm ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="再次输入新密码"
                required
                aria-invalid={field === 'confirm_password'}
                aria-describedby={field === 'confirm_password' ? 'change-pw-error' : undefined}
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
              <p id="change-pw-error" role="alert" className="text-danger text-caption font-bold mt-1.5">
                {error}
              </p>
            )}
          </div>

          {!field && error && (
            <div
              id="change-pw-error"
              role="alert"
              className="bg-[color-mix(in_srgb,var(--semantic-danger)_10%,transparent)] border border-[color-mix(in_srgb,var(--semantic-danger)_40%,transparent)] rounded-md px-3 py-2 text-danger text-caption font-bold flex items-start gap-2"
            >
              <AlertCircle size={16} strokeWidth={2.1} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <button type="submit" aria-busy={loading} className="btn-primary w-full mt-1" disabled={loading}>
            {loading && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
            <span>{loading ? '正在保存...' : '保存新密码'}</span>
          </button>
        </form>
      </div>
    </div>
  )
}
