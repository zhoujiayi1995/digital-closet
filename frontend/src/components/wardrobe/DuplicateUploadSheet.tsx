import { useEffect, useMemo, useRef, useState } from 'react'
import { Copy, ExternalLink, Image as ImageIcon, X } from 'lucide-react'
import {
  resolveDuplicateSelection,
  type DuplicateCheckResultItem,
} from '../../lib/uploadDuplicates'
import type { UploadEntry } from '../../lib/uploadBatches'
import { BottomSheet } from '../ui/BottomSheet'
import { ItemThumb } from '../ui/primitives'

const STATUS_BADGE: Record<string, string> = {
  stored: '已收纳',
  processing: '处理中',
  pending_review: '待确认',
  review_failed: '抠图失败',
  pending_disposal: '待处理',
}

function formatDate(iso?: string | null): string | null {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function FileThumb({ file, url, index }: { file?: File; url?: string; index: number }) {
  const [broken, setBroken] = useState(false)

  useEffect(() => {
    setBroken(false)
  }, [url])

  if (!url || broken) {
    return (
      <div
        className="w-16 h-[84px] rounded-lg border-2 border-line-hard bg-sunken shrink-0 flex flex-col items-center justify-center gap-1 text-fg-tertiary"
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
      alt={file?.name || `待上传图片 ${index + 1}`}
      onError={() => setBroken(true)}
      className="w-16 h-[84px] rounded-lg border-2 border-line-hard bg-image object-cover shrink-0"
    />
  )
}

export interface DuplicateUploadSheetProps {
  open: boolean
  files: File[]
  checks: DuplicateCheckResultItem[]
  onCancel: () => void
  onConfirm: (entries: UploadEntry[]) => void
  onInspectItem?: (itemId: string) => void
}

export function DuplicateUploadSheet({
  open,
  files,
  checks,
  onCancel,
  onConfirm,
  onInspectItem,
}: DuplicateUploadSheetProps) {
  const urlMapRef = useRef<Map<File, string>>(new Map())
  const [, setUrlVersion] = useState(0)
  const [keepSet, setKeepSet] = useState<Set<number>>(() => new Set())

  useEffect(() => {
    if (open) setKeepSet(new Set())
  }, [open, files])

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
            // Fall back to icon placeholder when preview URL cannot be created.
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

  const duplicateItems = useMemo(
    () =>
      files
        .map((file, index) => ({
          file,
          index,
          duplicate: checks[index]?.duplicate ?? null,
        }))
        .filter((entry): entry is { file: File; index: number; duplicate: NonNullable<DuplicateCheckResultItem['duplicate']> } => entry.duplicate !== null),
    [files, checks],
  )

  const newCount = files.length - duplicateItems.length
  const isSingleDuplicate = files.length === 1 && duplicateItems.length === 1
  const skippedCount = duplicateItems.length - keepSet.size

  function toggleKeep(index: number) {
    setKeepSet((prev) => {
      const next = new Set(prev)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }

  function confirmWithSet(targetSet: Set<number>) {
    const entries = resolveDuplicateSelection(files, checks, targetSet)
    if (!entries.length) {
      onCancel()
      return
    }
    onConfirm(entries)
  }

  const title = isSingleDuplicate
    ? duplicateItems[0].duplicate.duplicate_type === 'existing'
      ? '这张图片衣橱里已经有了'
      : '检测到重复图片'
    : newCount === 0
      ? `这 ${files.length} 张图片都已存在`
      : `发现 ${duplicateItems.length} 张重复图片`

  const subtitle = isSingleDuplicate
    ? '避免重复录入与消耗处理额度，你可以先查看已有单品'
    : '已默认跳过重复照片，需要重新录入的可以单独点「仍要上传」'

  return (
    <BottomSheet
      open={open}
      onClose={onCancel}
      ariaLabel="检测到重复单品图片"
      sizing="auto"
      desktopMode="modal"
      desktopMaxWidthClass="md:max-w-[540px]"
    >
      {({ drag }) => (
        <>
          <header
            {...drag}
            className="shrink-0 px-4 md:px-5 py-3.5 bg-elevated hairline flex items-start justify-between gap-3"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <Copy size={16} strokeWidth={2.4} className="text-warning shrink-0" aria-hidden="true" />
                <h2 className="display-title text-h2 text-fg">{title}</h2>
                {!isSingleDuplicate && (
                  <span
                    className={`sticker-badge tabular ${
                      skippedCount > 0 ? 'sticker-badge-dark' : 'sticker-badge-acid'
                    }`}
                  >
                    已跳过 {skippedCount} 张
                  </span>
                )}
              </div>
              <p className="text-caption text-fg-secondary mt-1">{subtitle}</p>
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
            {duplicateItems.map(({ file, index, duplicate }) => {
              const keep = keepSet.has(index)
              const existing = duplicate.existing_item
              const refIndex = duplicate.duplicate_of_index
              const refFile = typeof refIndex === 'number' ? files[refIndex] : undefined
              const matchLabel =
                duplicate.duplicate_type === 'within_batch'
                  ? '同批重复'
                  : duplicate.match_type === 'exact'
                    ? '原图相同'
                    : '画面一致'
              const statusLabel = existing?.status ? STATUS_BADGE[existing.status] : null
              const addedDate = formatDate(existing?.created_at)

              return (
                <div
                  key={`${file.name}-${file.size}-${file.lastModified}-${index}`}
                  className={`sticker-card card-flat p-3 space-y-2.5 transition-colors ${
                    keep ? 'border-accent bg-elevated' : 'border-line-hard bg-sunken/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                      <span className="text-[11px] font-mono text-fg-tertiary tabular">
                        #{index + 1}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-warning/15 text-warning border border-warning/35 text-[10px] font-bold">
                        {matchLabel}
                      </span>
                      {statusLabel && (
                        <span className="px-1.5 py-0.5 rounded bg-elevated border border-line-strong text-[10px] font-bold text-fg-secondary">
                          {statusLabel}
                        </span>
                      )}
                    </div>
                    {!isSingleDuplicate && (
                      <button
                        type="button"
                        aria-pressed={keep}
                        onClick={() => toggleKeep(index)}
                        className={`chip min-h-[28px] px-2.5 text-[11px] shrink-0 ${
                          keep ? 'chip-on' : ''
                        }`}
                      >
                        {keep ? '仍要上传' : '已跳过'}
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileThumb
                        file={file}
                        url={urlMapRef.current.get(file)}
                        index={index}
                      />
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-[10px] font-mono text-fg-tertiary">待上传</div>
                        <div className="text-caption font-bold text-fg truncate">
                          {file.name || `图片 ${index + 1}`}
                        </div>
                      </div>
                    </div>

                    {duplicate.duplicate_type === 'existing' && existing ? (
                      <div className="flex items-center gap-2.5 min-w-0">
                        <ItemThumb
                          src={existing.thumb_url ?? undefined}
                          alt={existing.name}
                          className="w-16 h-[84px] rounded-lg shrink-0"
                        />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="text-[10px] font-mono text-fg-tertiary">衣橱已有</div>
                          <div className="text-caption font-bold text-fg truncate">
                            {existing.name || '未命名单品'}
                          </div>
                          <div className="text-[11px] text-fg-secondary truncate">
                            {existing.category_name}
                            {addedDate ? ` · ${addedDate}` : ''}
                          </div>
                          {onInspectItem && (
                            <button
                              type="button"
                              onClick={() => onInspectItem(existing.id)}
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-accent-fg hover:underline pt-0.5"
                            >
                              查看单品
                              <ExternalLink size={11} strokeWidth={2.4} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2.5 min-w-0">
                        <FileThumb
                          file={refFile}
                          url={refFile ? urlMapRef.current.get(refFile) : undefined}
                          index={refIndex ?? 0}
                        />
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-[10px] font-mono text-fg-tertiary">
                            同批第 {(refIndex ?? 0) + 1} 张
                          </div>
                          <div className="text-caption font-bold text-fg truncate">
                            {refFile?.name || `图片 ${(refIndex ?? 0) + 1}`}
                          </div>
                          <div className="text-[11px] text-fg-secondary">
                            与前面照片相同
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          <footer className="shrink-0 px-4 md:px-5 pt-3 pb-[max(14px,env(safe-area-inset-bottom))] bg-elevated border-t border-line">
            {isSingleDuplicate ? (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  className="btn-ghost min-h-[44px]"
                  onClick={() => confirmWithSet(new Set([duplicateItems[0].index]))}
                >
                  仍然上传
                </button>
                <button
                  type="button"
                  className="btn-primary min-h-[44px]"
                  onClick={onCancel}
                >
                  不传了
                </button>
              </div>
            ) : newCount > 0 ? (
              <div className="grid grid-cols-[auto_1fr] gap-2.5">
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
                  onClick={() => confirmWithSet(keepSet)}
                >
                  {keepSet.size === 0
                    ? `跳过重复，上传其余 ${newCount} 张`
                    : `上传 ${newCount + keepSet.size} 张（含 ${keepSet.size} 张重复）`}
                </button>
              </div>
            ) : keepSet.size === 0 ? (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  className="btn-ghost min-h-[44px]"
                  onClick={() => confirmWithSet(new Set(duplicateItems.map((d) => d.index)))}
                >
                  仍然全部上传
                </button>
                <button
                  type="button"
                  className="btn-primary min-h-[44px]"
                  onClick={onCancel}
                >
                  取消上传
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-[auto_1fr] gap-2.5">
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
                  onClick={() => confirmWithSet(keepSet)}
                >
                  上传已选 {keepSet.size} 张
                </button>
              </div>
            )}
          </footer>
        </>
      )}
    </BottomSheet>
  )
}
