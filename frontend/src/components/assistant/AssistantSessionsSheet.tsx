import { useState } from 'react'
import { motion } from 'framer-motion'
import { History, Pencil, Trash2, X } from 'lucide-react'
import { AdvisorPageHeader } from './AdvisorPageHeader'
import { BottomSheet, type SheetDragProps } from '../ui/BottomSheet'

export interface AssistantSessionSummary {
  id: string
  title: string
  message_count: number
  preview?: string
  last_message_at?: string | null
}

interface AssistantSessionsSheetProps {
  open: boolean
  sessions: AssistantSessionSummary[]
  activeSessionId: string | null
  onSelectSession: (id: string, title: string) => void
  onRenameSession: (id: string, title: string) => Promise<void>
  onDeleteSession: (id: string) => Promise<void>
  onBack?: () => void
  onClose: () => void
}

export function AssistantSessionsSheet({
  open,
  onBack,
  onClose,
  ...rest
}: AssistantSessionsSheetProps) {
  if (onBack) {
    return open ? <SessionsSheetContent {...rest} onBack={onBack} onClose={onClose} /> : null
  }

  return (
    <BottomSheet open={open} onClose={onClose} ariaLabel="历史对话" sizing="auto" zClassName="z-50">
      {({ drag }) => (
        <SessionsSheetContent
          {...rest}
          drag={drag}
          onClose={onClose}
        />
      )}
    </BottomSheet>
  )
}

interface SessionsSheetContentProps extends Omit<AssistantSessionsSheetProps, 'open'> {
  drag?: SheetDragProps
}

function SessionsSheetContent({
  sessions,
  activeSessionId,
  onSelectSession,
  onRenameSession,
  onDeleteSession,
  onBack,
  onClose,
  drag,
}: SessionsSheetContentProps) {
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [deletingId, setDeletingId] = useState<string | null>(null)

  async function submitRename(id: string) {
    const next = renameDraft.trim()
    if (!next) {
      setRenamingId(null)
      return
    }
    try {
      await onRenameSession(id, next)
    } finally {
      setRenamingId(null)
    }
  }

  async function deleteSession(id: string) {
    if (deletingId) return
    setDeletingId(id)
    try {
      await onDeleteSession(id)
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <div className="flex-auto min-h-0 flex flex-col">
      {onBack ? (
        <AdvisorPageHeader title="历史对话" onBack={onBack} onClose={onClose} />
      ) : (
        <motion.header
          {...drag}
          className="px-4 pb-3 md:px-5 md:py-4 border-b-2 border-line-hard bg-elevated flex items-center justify-between gap-2 shrink-0 touch-none select-none"
        >
          <div className="flex items-center gap-2 min-w-0">
            <History size={16} className="text-accent-fg shrink-0" />
            <h2 className="display-title text-h2 leading-tight truncate">历史对话</h2>
          </div>
          <button
            type="button"
            aria-label="关闭"
            className="btn-icon min-w-[34px] min-h-[34px] shrink-0"
            onClick={onClose}
          >
            <X size={16} strokeWidth={2.2} />
          </button>
        </motion.header>
      )}

      <div className="flex-auto min-h-0 overflow-y-auto overscroll-contain no-scrollbar p-3.5 space-y-2 pb-[max(16px,env(safe-area-inset-bottom))]">
        {sessions.length === 0 ? (
          <p className="text-center text-body-sm text-fg-tertiary py-8">还没有历史对话</p>
        ) : (
          sessions.map((s) => {
            const active = s.id === activeSessionId
            const isRenaming = renamingId === s.id
            const isDeleting = deletingId === s.id
            return (
              <div
                key={s.id}
                className={`sticker-card p-3 space-y-2 ${active ? 'border-accent' : ''}`}
              >
                {isRenaming ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      void submitRename(s.id)
                    }}
                    className="flex gap-2"
                  >
                    <input
                      className="input py-1.5 text-body-sm flex-1"
                      maxLength={60}
                      autoFocus
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.preventDefault()
                          e.stopPropagation()
                          setRenamingId(null)
                        }
                      }}
                    />
                    <button type="submit" className="btn-primary min-h-[34px] px-3 text-caption">
                      保存
                    </button>
                  </form>
                ) : (
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      className="flex-1 text-left min-w-0"
                      onClick={() => onSelectSession(s.id, s.title)}
                    >
                      <div className="text-body-sm font-bold truncate">{s.title}</div>
                      {s.preview && (
                        <div className="text-caption text-fg-tertiary truncate mt-0.5">{s.preview}</div>
                      )}
                      <div className="font-mono text-[10px] text-fg-tertiary mt-1 tabular">
                        {s.message_count} 条消息
                      </div>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        aria-label="重命名"
                        className="p-1.5 text-fg-tertiary hover:text-fg"
                        onClick={() => {
                          setRenamingId(s.id)
                          setRenameDraft(s.title)
                        }}
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        aria-label="删除对话"
                        disabled={Boolean(deletingId)}
                        className="p-1.5 text-fg-tertiary hover:text-danger disabled:opacity-50"
                        onClick={() => {
                          setRenamingId(null)
                          void deleteSession(s.id)
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                )}

                {isDeleting && (
                  <div className="pt-2 border-t border-line">
                    <span className="text-[11px] text-fg-tertiary font-bold">删除中...</span>
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
