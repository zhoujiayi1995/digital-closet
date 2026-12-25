import { useState } from 'react'
import { motion } from 'framer-motion'
import { History, Pencil, Trash2, X } from 'lucide-react'
import { stripMarkdownPlain } from '../../lib/markdownPlain'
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
  onClose: () => void
}

export function AssistantSessionsSheet({
  open,
  onClose,
  ...rest
}: AssistantSessionsSheetProps) {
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
  drag: SheetDragProps
}

function SessionsSheetContent({
  sessions,
  activeSessionId,
  onSelectSession,
  onRenameSession,
  onDeleteSession,
  onClose,
  drag,
}: SessionsSheetContentProps) {
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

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

  async function confirmDelete(id: string) {
    try {
      await onDeleteSession(id)
    } finally {
      setConfirmDeleteId(null)
    }
  }

  return (
    <div className="flex-auto min-h-0 flex flex-col">
      <motion.header
        {...drag}
        className="px-4 pb-3 border-b-2 border-line-hard bg-elevated flex items-center justify-between gap-2 shrink-0 touch-none select-none"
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

      <div className="flex-auto min-h-0 overflow-y-auto overscroll-contain no-scrollbar p-3.5 space-y-2 pb-[max(16px,env(safe-area-inset-bottom))]">
        {sessions.length === 0 ? (
          <p className="text-center text-body-sm text-fg-tertiary py-8">还没有历史对话</p>
        ) : (
          sessions.map((s) => {
            const active = s.id === activeSessionId
            const isRenaming = renamingId === s.id
            const isDeleting = confirmDeleteId === s.id
            const preview = s.preview ? stripMarkdownPlain(s.preview) : ''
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
                      {preview && (
                        <div className="text-caption text-fg-tertiary truncate mt-0.5">{preview}</div>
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
                          setConfirmDeleteId(null)
                        }}
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        aria-label="删除对话"
                        className="p-1.5 text-fg-tertiary hover:text-danger"
                        onClick={() => {
                          setConfirmDeleteId(isDeleting ? null : s.id)
                          setRenamingId(null)
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                )}

                {isDeleting && (
                  <div className="pt-2 border-t border-line flex items-center justify-between gap-2">
                    <span className="text-[11px] text-danger font-bold">删除将同时清理本会话参考图</span>
                    <div className="flex gap-1.5 shrink-0">
                      <button
                        type="button"
                        className="btn-ghost min-h-[28px] px-2 text-[11px]"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className="btn-danger min-h-[28px] px-2.5 text-[11px]"
                        onClick={() => void confirmDelete(s.id)}
                      >
                        确认删
                      </button>
                    </div>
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
