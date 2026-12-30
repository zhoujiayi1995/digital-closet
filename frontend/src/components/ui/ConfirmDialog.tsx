import type { ReactNode } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { AlertCircle, Loader2, X } from 'lucide-react'
import { SPRING_SNAPPY, SPRING_STAMP } from '../../lib/motion'

export interface ConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  icon?: ReactNode
  title: string
  description: string
  children?: ReactNode
  error?: string
  cancelLabel?: string
  confirmLabel: string
  busyLabel?: string
  busy?: boolean
  confirmDisabled?: boolean
  tone?: 'danger' | 'neutral' | 'violet'
  onConfirm: () => void | Promise<void>
}

export function ConfirmDialog({
  open,
  onOpenChange,
  icon,
  title,
  description,
  children,
  error,
  cancelLabel = '取消',
  confirmLabel,
  busyLabel,
  busy = false,
  confirmDisabled = false,
  tone = 'danger',
  onConfirm,
}: ConfirmDialogProps) {
  const reduceMotion = useReducedMotion()

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && busy) return
        onOpenChange(next)
      }}
    >
      <AnimatePresence>
        {open && (
          <Dialog.Portal forceMount>
            <Dialog.Overlay asChild forceMount>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: reduceMotion ? 0 : 0.16, ease: 'easeOut' }}
                className="fixed inset-0 z-[100] bg-[#050507]/72 backdrop-blur-[4px]"
              />
            </Dialog.Overlay>

            <div className="fixed inset-0 z-[101] flex items-center justify-center px-4 pt-[max(16px,env(safe-area-inset-top))] pb-[max(16px,env(safe-area-inset-bottom))] md:p-6 pointer-events-none">
              <Dialog.Content
                asChild
                forceMount
                onEscapeKeyDown={(e) => {
                  if (busy) e.preventDefault()
                }}
                onInteractOutside={(e) => {
                  if (busy) e.preventDefault()
                }}
              >
                <motion.div
                  data-tone={tone}
                  initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 12 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
                  transition={reduceMotion ? { duration: 0.12 } : SPRING_SNAPPY}
                  className="confirm-dialog-surface safe-dialog pointer-events-auto w-full max-w-[368px] md:max-w-[420px] text-fg p-5 md:p-6 space-y-4 outline-none"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {icon && (
                        <motion.span
                          data-tone={tone}
                          initial={reduceMotion ? false : { scale: 0.82, rotate: -10 }}
                          animate={{ scale: 1, rotate: -3 }}
                          transition={reduceMotion ? { duration: 0 } : SPRING_STAMP}
                          className="confirm-dialog-stamp"
                          aria-hidden="true"
                        >
                          {icon}
                        </motion.span>
                      )}
                      <Dialog.Title className="display-title text-[18px] leading-[24px] tracking-[-0.02em] text-fg">
                        {title}
                      </Dialog.Title>
                    </div>
                    <Dialog.Close asChild>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label="关闭"
                        className="btn-icon min-w-[34px] min-h-[34px] shrink-0"
                      >
                        <X size={16} strokeWidth={2.2} aria-hidden="true" />
                      </button>
                    </Dialog.Close>
                  </div>

                  <Dialog.Description className="text-body-sm text-fg-secondary leading-relaxed">
                    {description}
                  </Dialog.Description>

                  {children}

                  {error && (
                    <div
                      role="alert"
                      className="rounded-xl border border-[color-mix(in_srgb,var(--semantic-danger)_45%,transparent)] bg-[color-mix(in_srgb,var(--semantic-danger)_10%,transparent)] px-3 py-2 text-caption font-bold text-danger flex items-start gap-2"
                    >
                      <AlertCircle size={15} strokeWidth={2.2} className="shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{error}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <Dialog.Close asChild>
                      <button type="button" className="btn-ghost min-h-[44px]" disabled={busy}>
                        {cancelLabel}
                      </button>
                    </Dialog.Close>
                    <button
                      type="button"
                      aria-busy={busy}
                      className={
                        tone === 'danger'
                          ? 'btn-danger-solid min-h-[44px]'
                          : tone === 'violet'
                            ? 'btn-violet min-h-[44px] px-[18px] text-body-sm'
                            : 'btn-ink min-h-[44px]'
                      }
                      disabled={busy || confirmDisabled}
                      onClick={() => void onConfirm()}
                    >
                      {busy && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}
                      <span>{busy ? busyLabel || confirmLabel : confirmLabel}</span>
                    </button>
                  </div>
                </motion.div>
              </Dialog.Content>
            </div>
          </Dialog.Portal>
        )}
      </AnimatePresence>
    </Dialog.Root>
  )
}
