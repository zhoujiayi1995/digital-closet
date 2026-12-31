import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useReducedMotion } from 'framer-motion'
import { Image as ImageIcon, Pencil, Tag, X } from 'lucide-react'
import { UPLOAD_SLOT_LIST } from '../../lib/slots'
import { findNextUnassignedIndex, resolveActiveAfterRemove } from '../../lib/uploadCategory'
import {
  defaultUploadItemName,
  normalizeUploadItemName,
  resolveUploadItemName,
  previewUploadColorName,
} from '../../lib/uploadItemName'
import { BottomSheet } from '../ui/BottomSheet'

export interface UploadCategorySheetProps {
  open: boolean
  files: File[]
  selections: (number | null)[]
  names: (string | null)[]
  onSelect: (index: number, categoryId: number) => void
  onApplyAll: (categoryId: number) => void
  onNameChange: (index: number, name: string | null) => void
  onRemove?: (index: number) => void
  onCancel: () => void
  onConfirm: () => void
}

function FilePreview({ file, url, index }: { file: File; url?: string; index: number }) {
  const [broken, setBroken] = useState(false)

  useEffect(() => {
    setBroken(false)
  }, [url])

  if (!url || broken) {
    return (
      <div
        className="w-14 h-[72px] rounded-lg border-2 border-line-hard bg-sunken shrink-0 flex flex-col items-center justify-center gap-1 text-fg-tertiary"
        aria-hidden="true"
      >
        <ImageIcon size={18} strokeWidth={2} />
        <span className="text-[10px] font-mono tabular">#{index + 1}</span>
      </div>
    )
  }

  return (
    <img
      src={url}
      alt={file.name || `待上传图片 ${index + 1}`}
      onError={() => setBroken(true)}
      className="w-14 h-[72px] rounded-lg border-2 border-line-hard bg-image object-cover shrink-0"
    />
  )
}

export function UploadCategorySheet({
  open,
  files,
  selections,
  names,
  onSelect,
  onApplyAll,
  onNameChange,
  onRemove,
  onCancel,
  onConfirm,
}: UploadCategorySheetProps) {
  const reduceMotion = useReducedMotion()
  const urlMapRef = useRef<Map<File, string>>(new Map())
  const [, setUrlVersion] = useState(0)

  const listRef = useRef<HTMLDivElement>(null)
  const cardRefs = useRef<(HTMLDivElement | null)[]>([])
  const confirmBtnRef = useRef<HTMLButtonElement>(null)
  const scrollTimerRef = useRef<number | null>(null)
  const hintTimerRef = useRef<number | null>(null)
  const wasOpenRef = useRef(false)

  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [dismissHint, setDismissHint] = useState(false)
  const [colorNames, setColorNames] = useState<(string | null)[]>([])
  const nameInputRefs = useRef<(HTMLInputElement | null)[]>([])

  const clearScrollTimer = useCallback(() => {
    if (scrollTimerRef.current !== null) {
      window.clearTimeout(scrollTimerRef.current)
      scrollTimerRef.current = null
    }
  }, [])

  const clearHintTimer = useCallback(() => {
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current)
      hintTimerRef.current = null
    }
  }, [])

  const clearTimers = useCallback(() => {
    clearScrollTimer()
    clearHintTimer()
  }, [clearScrollTimer, clearHintTimer])

  useEffect(() => {
    const map = urlMapRef.current
    const currentSet = new Set(files)
    let changed = false

    for (const [file, url] of map.entries()) {
      if (!currentSet.has(file)) {
        URL.revokeObjectURL(url)
        map.delete(file)
        changed = true
      }
    }

    if (open) {
      for (const file of files) {
        if (!map.has(file)) {
          try {
            map.set(file, URL.createObjectURL(file))
            changed = true
          } catch {
            // Non-blob objects fall back to the placeholder thumbnail.
          }
        }
      }
    }

    if (changed) setUrlVersion((v) => v + 1)
  }, [files, open])

  useEffect(() => {
    if (!open) {
      setColorNames([])
      return
    }
    let cancelled = false
    setColorNames(files.map(() => null))
    files.forEach((file, idx) => {
      void previewUploadColorName(file).then((colorName) => {
        if (cancelled || !colorName) return
        setColorNames((prev) => {
          if (prev.length !== files.length) return prev
          const next = prev.slice()
          next[idx] = colorName
          return next
        })
      })
    })
    return () => {
      cancelled = true
    }
  }, [files, open])

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      const firstUnassigned = selections.findIndex((v) => typeof v !== 'number')
      setActiveIndex(files.length > 1 && firstUnassigned !== -1 ? firstUnassigned : null)
      setConfirmDiscard(false)
      setDismissHint(false)
    } else if (!open && wasOpenRef.current) {
      clearTimers()
      setActiveIndex(null)
      setConfirmDiscard(false)
      setDismissHint(false)
    }
    wasOpenRef.current = open
  }, [open, files.length, selections, clearTimers])

  useEffect(() => {
    const map = urlMapRef.current
    return () => {
      clearTimers()
      for (const url of map.values()) {
        URL.revokeObjectURL(url)
      }
      map.clear()
    }
  }, [clearTimers])

  const assignedCount = useMemo(
    () => files.reduce((count, _, idx) => (typeof selections[idx] === 'number' ? count + 1 : count), 0),
    [files, selections],
  )
  const missingCount = files.length - assignedCount
  const allAssigned = files.length > 0 && missingCount === 0
  const hasProgress = assignedCount > 0

  const sharedCategoryId = useMemo(() => {
    if (!files.length) return null
    const first = selections[0]
    if (typeof first !== 'number') return null
    return files.every((_, idx) => selections[idx] === first) ? first : null
  }, [files, selections])

  const focusCard = useCallback(
    (idx: number) => {
      setActiveIndex(idx)
      const list = listRef.current
      const card = cardRefs.current[idx]
      if (!card) return
      if (list) {
        const listRect = list.getBoundingClientRect()
        const cardRect = card.getBoundingClientRect()
        const currentTop = list.scrollTop + (cardRect.top - listRect.top)
        const targetTop = Math.max(0, currentTop - (list.clientHeight - cardRect.height) / 2)
        list.scrollTo({ top: targetTop, behavior: reduceMotion ? 'auto' : 'smooth' })
      }
      card.focus({ preventScroll: true })
    },
    [reduceMotion],
  )

  const handleSelect = useCallback(
    (idx: number, categoryId: number) => {
      setConfirmDiscard(false)
      setDismissHint(false)
      clearHintTimer()
      const wasUnassigned = typeof selections[idx] !== 'number'
      onSelect(idx, categoryId)
      const nextSelections = selections.map((v, i) => (i === idx ? categoryId : v))
      const nextIdx = findNextUnassignedIndex(nextSelections, idx)

      if (files.length > 1 && wasUnassigned) {
        clearScrollTimer()
        scrollTimerRef.current = window.setTimeout(() => {
          scrollTimerRef.current = null
          if (nextIdx !== null) {
            focusCard(nextIdx)
          } else {
            setActiveIndex(null)
            confirmBtnRef.current?.focus({ preventScroll: true })
          }
        }, reduceMotion ? 0 : 140)
      } else if (nextIdx === null) {
        setActiveIndex(null)
      }
    },
    [clearHintTimer, clearScrollTimer, files.length, focusCard, onSelect, reduceMotion, selections],
  )

  const handleApplyAll = useCallback(
    (categoryId: number) => {
      setConfirmDiscard(false)
      setDismissHint(false)
      clearTimers()
      setActiveIndex(null)
      onApplyAll(categoryId)
      scrollTimerRef.current = window.setTimeout(() => {
        scrollTimerRef.current = null
        confirmBtnRef.current?.focus({ preventScroll: true })
      }, 0)
    },
    [clearTimers, onApplyAll],
  )

  const handleRemove = useCallback(
    (idx: number) => {
      setConfirmDiscard(false)
      setDismissHint(false)
      clearTimers()
      const remaining = selections.filter((_, i) => i !== idx)
      setActiveIndex(remaining.length > 1 ? resolveActiveAfterRemove(remaining, idx) : null)
      onRemove?.(idx)
    },
    [clearTimers, onRemove, selections],
  )

  const handleDismissBlocked = useCallback(() => {
    clearHintTimer()
    setDismissHint(true)
    hintTimerRef.current = window.setTimeout(() => {
      hintTimerRef.current = null
      setDismissHint(false)
    }, 3000)
  }, [clearHintTimer])

  const handleRequestCancel = useCallback(() => {
    if (files.length > 1 && assignedCount > 0) {
      clearHintTimer()
      setDismissHint(false)
      setConfirmDiscard(true)
      return
    }
    onCancel()
  }, [assignedCount, clearHintTimer, files.length, onCancel])

  return (
    <BottomSheet
      open={open}
      onClose={handleRequestCancel}
      closeOnBackdrop={!hasProgress}
      closeOnDrag={!hasProgress}
      closeOnEscape={!hasProgress}
      onDismissBlocked={handleDismissBlocked}
      ariaLabel="选择单品部位"
      sizing="auto"
      desktopMode="modal"
      desktopMaxWidthClass="md:max-w-[560px]"
    >
      {({ drag }) => (
        <>
          <header
            {...drag}
            className="shrink-0 px-4 md:px-5 py-3.5 bg-elevated hairline flex items-start justify-between gap-3"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <Tag size={16} strokeWidth={2.4} className="text-accent-fg shrink-0" aria-hidden="true" />
                <h2 className="display-title text-h2 text-fg">选择单品部位</h2>
                <span
                  className={`sticker-badge tabular ${
                    allAssigned ? 'sticker-badge-acid' : 'sticker-badge-dark'
                  }`}
                >
                  {files.length > 1 ? `已选 ${assignedCount} / ${files.length}` : '必选'}
                </span>
              </div>
              <p className="text-caption text-fg-secondary mt-1">
                全部单品选好部位即可入柜参与搭配
              </p>
            </div>
            <button
              type="button"
              onClick={handleRequestCancel}
              aria-label="取消上传"
              className="btn-icon min-w-[34px] min-h-[34px] shrink-0"
            >
              <X size={16} strokeWidth={2.2} aria-hidden="true" />
            </button>
          </header>

          <div
            ref={listRef}
            className="flex-1 min-h-0 overflow-y-auto px-4 md:px-5 py-3.5 space-y-3"
          >
            {files.length > 1 && (
              <div className="sticker-card card-flat p-3 bg-sunken">
                <div className="text-caption font-bold text-fg-secondary mb-2">全部设为</div>
                <div className="flex flex-wrap gap-1.5">
                  {UPLOAD_SLOT_LIST.map((slot) => (
                    <button
                      key={slot.key}
                      type="button"
                      className={`chip min-h-[32px] px-2.5 text-caption ${
                        sharedCategoryId === slot.categoryId ? 'chip-on' : ''
                      }`}
                      onClick={() => handleApplyAll(slot.categoryId)}
                    >
                      {slot.short}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2.5">
              {files.map((file, idx) => {
                const selected = selections[idx] ?? null
                const previewUrl = urlMapRef.current.get(file)
                const isCurrentActive = files.length > 1 && idx === activeIndex && selected === null
                const defaultName = defaultUploadItemName({
                  colorName: colorNames[idx],
                  categoryId: selected,
                })
                const displayName = resolveUploadItemName({
                  customName: names[idx],
                  colorName: colorNames[idx],
                  categoryId: selected,
                })
                return (
                  <div
                    key={`${file.name}-${file.size}-${file.lastModified}-${idx}`}
                    ref={(el) => { cardRefs.current[idx] = el }}
                    tabIndex={-1}
                    className={`sticker-card card-flat p-3 flex items-start gap-3 transition-colors outline-none ${
                      isCurrentActive
                        ? 'border-accent bg-elevated'
                        : selected === null
                          ? 'border-line-strong'
                          : 'border-line-hard'
                    }`}
                  >
                    <FilePreview file={file} url={previewUrl} index={idx} />
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0 flex-1">
                          <span className="text-[11px] font-mono text-fg-tertiary tabular shrink-0">
                            {idx + 1}.
                          </span>
                          <div
                            className="upload-item-name min-w-0"
                            data-title={names[idx] ?? displayName}
                            onClick={() => nameInputRefs.current[idx]?.focus()}
                          >
                            <input
                              ref={(el) => { nameInputRefs.current[idx] = el }}
                              className="upload-item-name-input"
                              value={names[idx] ?? displayName}
                              maxLength={50}
                              aria-label={`第 ${idx + 1} 件单品名称`}
                              onChange={(e) => onNameChange(idx, e.target.value)}
                              onBlur={(e) => {
                                const next = normalizeUploadItemName(e.target.value)
                                onNameChange(idx, next && next !== defaultName ? next : null)
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                              }}
                            />
                            <Pencil
                              size={13}
                              strokeWidth={2.2}
                              className="upload-item-name-pencil shrink-0 pointer-events-none"
                              aria-hidden="true"
                            />
                          </div>
                          {selected === null && (
                            isCurrentActive ? (
                              <span className="px-1.5 py-0.5 rounded bg-accent text-[#0b0c0f] text-[10px] font-bold shrink-0">
                                当前待选
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded bg-sunken border border-line-strong text-[10px] font-bold text-fg-secondary shrink-0">
                                必选
                              </span>
                            )
                          )}
                        </div>
                        {files.length > 1 && onRemove && (
                          <button
                            type="button"
                            aria-label={`移除第 ${idx + 1} 张图片`}
                            className="p-1 text-fg-tertiary hover:text-danger shrink-0"
                            onClick={() => handleRemove(idx)}
                          >
                            <X size={14} strokeWidth={2.2} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {UPLOAD_SLOT_LIST.map((slot) => (
                          <button
                            key={slot.key}
                            type="button"
                            aria-pressed={selected === slot.categoryId}
                            className={`chip min-h-[32px] px-2.5 text-caption ${
                              selected === slot.categoryId ? 'chip-on' : ''
                            }`}
                            onClick={() => handleSelect(idx, slot.categoryId)}
                          >
                            {slot.short}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          <footer className="shrink-0 px-4 md:px-5 pt-3 pb-[max(14px,env(safe-area-inset-bottom))] bg-elevated border-t border-line">
            {confirmDiscard ? (
              <div className="space-y-2.5">
                <p className="text-caption font-bold text-fg">
                  已为 {assignedCount} 件选好部位，确定放弃本次上传？
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    className="btn-ghost min-h-[44px]"
                    onClick={() => setConfirmDiscard(false)}
                  >
                    继续选择
                  </button>
                  <button
                    type="button"
                    className="btn-danger min-h-[44px]"
                    onClick={onCancel}
                  >
                    放弃上传
                  </button>
                </div>
              </div>
            ) : (
              <>
                {dismissHint && (
                  <p role="status" className="text-caption font-bold text-fg-secondary mb-2">
                    已保留已选部位，如需放弃请点击「取消」
                  </p>
                )}
                <div className="grid grid-cols-[auto_1fr] gap-2.5">
                  <button
                    type="button"
                    className="btn-ghost min-h-[44px] px-4"
                    onClick={handleRequestCancel}
                  >
                    取消
                  </button>
                  <button
                    ref={confirmBtnRef}
                    type="button"
                    className="btn-primary min-h-[44px]"
                    disabled={!allAssigned}
                    onClick={onConfirm}
                  >
                    {allAssigned
                      ? files.length > 1
                        ? `开始上传（${files.length} 件）`
                        : '开始上传'
                      : `还有 ${missingCount} 件未选部位`}
                  </button>
                </div>
              </>
            )}
          </footer>
        </>
      )}
    </BottomSheet>
  )
}
