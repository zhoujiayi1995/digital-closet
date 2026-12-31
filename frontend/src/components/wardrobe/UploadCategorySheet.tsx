import { useEffect, useMemo, useRef, useState } from 'react'
import { Image as ImageIcon, Tag, X } from 'lucide-react'
import { UPLOAD_SLOT_LIST } from '../../lib/slots'
import { BottomSheet } from '../ui/BottomSheet'

export interface UploadCategorySheetProps {
  open: boolean
  files: File[]
  selections: (number | null)[]
  onSelect: (index: number, categoryId: number) => void
  onApplyAll: (categoryId: number) => void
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
  onSelect,
  onApplyAll,
  onRemove,
  onCancel,
  onConfirm,
}: UploadCategorySheetProps) {
  const urlMapRef = useRef<Map<File, string>>(new Map())
  const [, setUrlVersion] = useState(0)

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
    const map = urlMapRef.current
    return () => {
      for (const url of map.values()) {
        URL.revokeObjectURL(url)
      }
      map.clear()
    }
  }, [])

  const assignedCount = useMemo(
    () => files.reduce((count, _, idx) => (typeof selections[idx] === 'number' ? count + 1 : count), 0),
    [files, selections],
  )
  const missingCount = files.length - assignedCount
  const allAssigned = files.length > 0 && missingCount === 0

  const sharedCategoryId = useMemo(() => {
    if (!files.length) return null
    const first = selections[0]
    if (typeof first !== 'number') return null
    return files.every((_, idx) => selections[idx] === first) ? first : null
  }, [files, selections])

  return (
    <BottomSheet
      open={open}
      onClose={onCancel}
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
                选好一级部位即可入柜参与搭配
              </p>
            </div>
            <button
              type="button"
              onClick={onCancel}
              aria-label="取消上传"
              className="btn-icon min-w-[34px] min-h-[34px] shrink-0"
            >
              <X size={16} strokeWidth={2.2} aria-hidden="true" />
            </button>
          </header>

          <div className="flex-1 min-h-0 overflow-y-auto px-4 md:px-5 py-3.5 space-y-3">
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
                      onClick={() => onApplyAll(slot.categoryId)}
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
                return (
                  <div
                    key={`${file.name}-${file.size}-${file.lastModified}-${idx}`}
                    className={`sticker-card card-flat p-3 flex items-start gap-3 transition-colors ${
                      selected === null ? 'border-line-strong' : 'border-line-hard'
                    }`}
                  >
                    <FilePreview file={file} url={previewUrl} index={idx} />
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[11px] font-mono text-fg-tertiary tabular shrink-0">
                            {idx + 1}.
                          </span>
                          <span className="text-caption font-bold truncate">
                            {file.name || `单品图片 ${idx + 1}`}
                          </span>
                          {selected === null && (
                            <span className="px-1.5 py-0.5 rounded bg-sunken border border-line-strong text-[10px] font-bold text-fg-secondary shrink-0">
                              必选
                            </span>
                          )}
                        </div>
                        {files.length > 1 && onRemove && (
                          <button
                            type="button"
                            aria-label={`移除第 ${idx + 1} 张图片`}
                            className="p-1 text-fg-tertiary hover:text-danger shrink-0"
                            onClick={() => onRemove(idx)}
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
                            onClick={() => onSelect(idx, slot.categoryId)}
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

          <footer className="shrink-0 px-4 md:px-5 pt-3 pb-[max(14px,env(safe-area-inset-bottom))] bg-elevated border-t border-line grid grid-cols-[auto_1fr] gap-2.5">
            <button
              type="button"
              className="btn-ghost min-h-[44px] px-4"
              onClick={onCancel}
            >
              取消
            </button>
            <button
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
          </footer>
        </>
      )}
    </BottomSheet>
  )
}
