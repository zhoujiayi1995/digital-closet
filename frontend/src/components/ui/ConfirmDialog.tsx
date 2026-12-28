import type { ReactNode } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { AlertCircle, Loader2 } from 'lucide-react'

export interface ConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  eyebrow?: string
  title: string
  description: string
  children?: ReactNode
  error?: string
  cancelLabel?: string
  confirmLabel: string
  busyLabel?: string
  busy?: boolean
  confirmDisabled?: boolean
  tone?: 'danger' | 'default'
  onConfirm: () => void | Promise<void>
}

export function ConfirmDialog({
  open,
  onOpenChange,
  eyebrow,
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
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && busy) return
        onOpenChange(next)
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/60" />
        <Dialog.Content
          onEscapeKeyDown={(e) => {
            if (busy) e.preventDefault()
          }}
          onInteractOutside={(e) => {
            if (busy) e.preventDefault()
          }}
          className={`fixed z-[101] left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[90%] max-w-[380px] sticker-card bg-elevated text-fg p-5 space-y-4 ${
            tone === 'danger' ? 'border-danger' : ''
          }`}
        >
          <div className="space-y-1.5">
            {eyebrow && (
              <div className={`label ${tone === 'danger' ? 'text-danger' : ''}`}>{eyebrow}</div>
            )}
            <Dialog.Title className="display-title text-h2 leading-snug">{title}</Dialog.Title>
            <Dialog.Description className="text-body-sm text-fg-secondary leading-relaxed">
              {description}
            </Dialog.Description>
          </div>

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
              <button type="button" className="btn-ghost min-h-[42px]" disabled={busy}>
                {cancelLabel}
              </button>
            </Dialog.Close>
            <button
              type="button"
              aria-busy={busy}
              className={tone === 'danger' ? 'btn-danger min-h-[42px]' : 'btn-primary min-h-[42px]'}
              disabled={busy || confirmDisabled}
              onClick={() => void onConfirm()}
            >
              {busy && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}
              <span>{busy ? busyLabel || confirmLabel : confirmLabel}</span>
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
