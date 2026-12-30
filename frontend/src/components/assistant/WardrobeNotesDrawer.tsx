import { LoadError } from '../../components/ui/LoadError'
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { motion } from 'framer-motion'
import { BookOpen, Check, Pencil, Plus, Sparkles, Trash2, X } from 'lucide-react'
import { notesApi, type WardrobeNote } from '../../api'
import { extractApiError } from '../../lib/apiError'
import { AdvisorPageHeader } from './AdvisorPageHeader'
import { BottomSheet, type SheetDragProps } from '../ui/BottomSheet'
import { Skeleton } from '../ui/primitives'

const NOTE_MAX_LEN = 200

const EMPTY_EXAMPLES = [
  '外套优先短款或及胯，下装尽量提到腰线更显比例',
  '全身配色控制在三种以内，偏爱黑白灰和藏青低饱和度',
  '大风或雨天不穿麂皮外套和单层皮鞋',
]

export function WardrobeNotesDrawer({
  open,
  onBack,
  onClose,
}: {
  open: boolean
  onBack?: () => void
  onClose: () => void
}) {
  if (onBack) {
    return open ? <WardrobeNotesContent open onBack={onBack} onClose={onClose} /> : null
  }

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      ariaLabel="个人穿搭笔记"
      sizing="auto"
      desktopMode="drawer-right"
      zClassName="z-50"
    >
      {({ drag }) => (
        <WardrobeNotesContent
          open={open}
          onClose={onClose}
          drag={drag}
        />
      )}
    </BottomSheet>
  )
}

function WardrobeNotesContent({
  open,
  onBack,
  onClose,
  drag,
}: {
  open: boolean
  onBack?: () => void
  onClose: () => void
  drag?: SheetDragProps
}) {
  const qc = useQueryClient()
  const [draft, setDraft] = useState('')
  const [adding, setAdding] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [savingId, setSavingId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [error, setError] = useState('')

  const notesQ = useQuery({
    queryKey: ['wardrobe-notes'],
    queryFn: () => notesApi.list(),
    enabled: open,
  })

  const allNotes = notesQ.data?.items || []
  const totalNotes = notesQ.data?.total ?? allNotes.length
  const maxTotal = notesQ.data?.max_total ?? 30
  const reachedLimit = totalNotes >= maxTotal

  async function handleAdd(e?: React.FormEvent) {
    e?.preventDefault()
    const text = draft.trim()
    if (!text) {
      setError('请先写下要记录的内容')
      return
    }
    if (adding || reachedLimit) return
    setAdding(true)
    setError('')
    try {
      await notesApi.create({ content: text })
      setDraft('')
      await qc.invalidateQueries({ queryKey: ['wardrobe-notes'] })
    } catch (err) {
      setError(extractApiError(err, '添加失败，请重试'))
    } finally {
      setAdding(false)
    }
  }

  function startEdit(note: WardrobeNote) {
    setEditingId(note.id)
    setEditDraft(note.content)
    setError('')
  }

  function cancelEdit() {
    setEditingId(null)
    setEditDraft('')
    setError('')
  }

  async function saveEdit(noteId: string) {
    const text = editDraft.trim()
    if (!text) {
      setError('笔记内容不能为空')
      return
    }
    setSavingId(noteId)
    setError('')
    try {
      await notesApi.update(noteId, { content: text })
      await qc.invalidateQueries({ queryKey: ['wardrobe-notes'] })
      setEditingId(null)
      setEditDraft('')
    } catch (err) {
      setError(extractApiError(err, '保存失败，请重试'))
    } finally {
      setSavingId(null)
    }
  }

  async function removeNote(noteId: string) {
    if (deletingId) return
    setDeletingId(noteId)
    setError('')
    try {
      await notesApi.remove(noteId)
      await qc.invalidateQueries({ queryKey: ['wardrobe-notes'] })
      if (editingId === noteId) cancelEdit()
    } catch (err) {
      setError(extractApiError(err, '删除失败，请重试'))
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <div className="flex-auto min-h-0 flex flex-col">
      {/* Header */}
      {onBack ? (
        <AdvisorPageHeader
          title="个人穿搭笔记"
          count={`${totalNotes}/${maxTotal} 条`}
          onBack={onBack}
          onClose={onClose}
        />
      ) : (
        <motion.header
          {...drag}
          className="px-4 pt-1 pb-3 md:px-5 md:py-4 border-b-2 border-line-hard bg-elevated flex items-center justify-between gap-3 shrink-0 touch-none select-none"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-[10px] bg-accent-violet text-accent-violet-ink border border-[#0b0c0f] shadow-hard-sm flex items-center justify-center shrink-0">
              <BookOpen size={17} strokeWidth={2.2} />
            </span>
            <div className="min-w-0">
              <h2 className="display-title text-h2 leading-tight">个人穿搭笔记</h2>
              <p className="font-mono text-[10px] text-fg-tertiary tabular mt-0.5">
                {totalNotes}/{maxTotal} 条
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭笔记"
            className="btn-icon min-w-[36px] min-h-[36px] shrink-0"
            onClick={onClose}
          >
            <X size={16} strokeWidth={2.2} />
          </button>
        </motion.header>
      )}

      {/* Scope hint */}
      <div className="px-4 md:px-5 py-2.5 bg-sunken border-b border-line flex items-center gap-2 text-caption text-fg-secondary shrink-0">
        <Sparkles size={14} strokeWidth={2.2} className="text-accent-fg shrink-0" />
        <span>自动用于「衣橱顾问」，问答与搭配都会优先遵守。</span>
      </div>

      {/* Body */}
      <div className="flex-auto min-h-0 overflow-y-auto overscroll-contain px-4 md:px-5 py-4 space-y-3.5 pb-[max(18px,env(safe-area-inset-bottom))]">
        {error && (
          <p
            role="alert"
            className="px-3 py-2 rounded-xl border border-danger bg-danger/10 text-danger text-caption font-bold"
          >
            {error}
          </p>
        )}

        {/* 顶部常驻快捷输入框 */}
        {reachedLimit ? (
          <div className="px-3.5 py-2.5 rounded-xl bg-sunken border border-line text-caption text-fg-secondary">
            已保存 {maxTotal} 条（上限），删除不需要的笔记后可继续添加。
          </div>
        ) : (
          <form onSubmit={handleAdd} className="rounded-xl bg-elevated border-2 border-line-hard p-3.5 space-y-2.5">
            <label className="sr-only" htmlFor="quick-note-input">
              添加个人穿搭习惯或风格偏好
            </label>
            <textarea
              id="quick-note-input"
              rows={2}
              maxLength={NOTE_MAX_LEN}
              className="input bg-sunken border border-line py-2.5 px-3 text-body-sm resize-none"
              placeholder="写一条穿搭习惯或风格偏好，如：外套偏爱短款显比例、全身不超过三种颜色..."
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value)
                if (error) setError('')
              }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void handleAdd()
                }
              }}
            />
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] text-fg-tertiary tabular">
                {draft.length}/{NOTE_MAX_LEN}
              </span>
              <button
                type="submit"
                disabled={adding || !draft.trim()}
                className="btn-primary min-h-[34px] px-3.5 text-caption"
              >
                <Plus size={14} strokeWidth={2.5} />
                {adding ? '添加中...' : '添加'}
              </button>
            </div>
          </form>
        )}

        {/* Notes list */}
        {notesQ.isError && !notesQ.data ? (
          <LoadError label="衣橱笔记" retry={() => void notesQ.refetch()} />
        ) : notesQ.isLoading ? (
          <div className="space-y-2.5">
            <Skeleton className="h-20 w-full rounded-xl" />
            <Skeleton className="h-20 w-full rounded-xl" />
          </div>
        ) : allNotes.length === 0 ? (
          <div className="sticker-card p-4 space-y-2.5">
            <div className="text-body-sm font-bold">还没有穿搭笔记</div>
            <p className="text-caption text-fg-secondary leading-relaxed">
              随手记下你的穿衣习惯、版型或配色偏好，后续问答与搭配都会自动遵守。
            </p>
            <ul className="space-y-1.5 pt-1 border-t border-line text-[11px] text-fg-tertiary">
              {EMPTY_EXAMPLES.map((example) => (
                <li key={example} className="leading-relaxed">
                  · {example}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="space-y-2.5">
            {allNotes.map((note) => {
              const isEditing = editingId === note.id
              const isSaving = savingId === note.id
              const isDeleting = deletingId === note.id

              return (
                <article key={note.id} className="sticker-card card-flat p-4 space-y-2.5">
                  {isEditing ? (
                    <div className="space-y-2">
                      <textarea
                        rows={3}
                        maxLength={NOTE_MAX_LEN}
                        autoFocus
                        className="input py-2 text-body-sm resize-none"
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
                            e.preventDefault()
                            void saveEdit(note.id)
                          } else if (e.key === 'Escape') {
                            e.preventDefault()
                            e.stopPropagation()
                            cancelEdit()
                          }
                        }}
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] text-fg-tertiary tabular">
                          {editDraft.length}/{NOTE_MAX_LEN}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isSaving}
                            className="btn-ghost min-h-[30px] px-2.5 text-caption"
                            onClick={cancelEdit}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            disabled={isSaving || !editDraft.trim()}
                            className="btn-primary min-h-[30px] px-3 text-caption"
                            onClick={() => void saveEdit(note.id)}
                          >
                            <Check size={13} strokeWidth={2.5} />
                            {isSaving ? '保存中...' : '保存'}
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      <p className="wardrobe-note-content text-body-sm text-fg leading-relaxed whitespace-pre-wrap break-words">
                        {note.content}
                      </p>

                      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-line">
                        <span className="text-[10px] font-bold text-fg-tertiary">
                          {isDeleting ? '删除中...' : note.source === 'assistant' ? '对话记住' : ''}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={Boolean(deletingId)}
                            className="inline-flex items-center gap-1 rounded-md text-[11px] font-bold text-fg-secondary hover:text-fg hover:bg-sunken px-2 py-1 transition-colors disabled:opacity-50"
                            onClick={() => startEdit(note)}
                          >
                            <Pencil size={12} strokeWidth={2} />
                            编辑
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(deletingId)}
                            className="inline-flex items-center gap-1 rounded-md text-[11px] font-bold text-fg-tertiary hover:text-danger hover:bg-sunken px-2 py-1 transition-colors disabled:opacity-50"
                            onClick={() => {
                              setEditingId(null)
                              void removeNote(note.id)
                            }}
                          >
                            <Trash2 size={12} strokeWidth={2} />
                            删除
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
