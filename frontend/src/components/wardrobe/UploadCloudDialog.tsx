import { useCallback, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Sparkles } from 'lucide-react'
import { dictApi, meApi } from '../../api'
import { currentSession } from '../../api/client'
import { useMe } from '../../hooks/useMe'
import { UPLOAD_PICK_LIMIT } from '../../lib/uploadBatches'
import {
  buildUploadConsentPatch,
  describeUploadDialogAi,
  requiresUploadCategory,
  resolveUploadCloudMode,
  type AiCapabilities,
} from '../../lib/uploadConsent'
import type { UploadEntry } from '../../lib/uploadBatches'
import {
  checkUploadDuplicates,
  type DuplicateCheckResultItem,
} from '../../lib/uploadDuplicates'
import { normalizeUploadItemName } from '../../lib/uploadItemName'
import { uploadToWardrobe } from '../../lib/wardrobeUpload'
import { useUploadStore } from '../../stores/uploadStore'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { DuplicateUploadSheet } from './DuplicateUploadSheet'
import { UploadCategorySheet } from './UploadCategorySheet'

type StoreQueueKey = 'failed' | 'quotaBlocked' | 'duplicates'

export interface OpenCategoryPickerOptions {
  initialCategories?: (number | null)[]
  initialNames?: (string | null)[]
  initialAllowDuplicates?: boolean[]
  onConfirmConsent?: () => void
  clearStoreKey?: StoreQueueKey
}

export function useWardrobeUpload({
  onStarted,
  onNote,
}: {
  onStarted?: () => void
  onNote?: (note: string) => void
} = {}) {
  const { data: me } = useMe()
  const qc = useQueryClient()
  const uploading = useUploadStore((s) => s.active)
  const fileRef = useRef<HTMLInputElement>(null)
  const checkingRef = useRef(false)

  const [checking, setChecking] = useState(false)
  const [duplicateReview, setDuplicateReview] = useState<{
    files: File[]
    checks: DuplicateCheckResultItem[]
  } | null>(null)

  const [pendingEntries, setPendingEntries] = useState<UploadEntry[]>([])
  const [dialogCaps, setDialogCaps] = useState<AiCapabilities | null>(null)
  const [rememberChoice, setRememberChoice] = useState(false)

  const [categoryFiles, setCategoryFiles] = useState<File[]>([])
  const [categorySelections, setCategorySelections] = useState<(number | null)[]>([])
  const [categoryNames, setCategoryNames] = useState<(string | null)[]>([])
  const [categoryAllowDuplicates, setCategoryAllowDuplicates] = useState<boolean[]>([])
  const [categoryAllowCloud, setCategoryAllowCloud] = useState(false)
  const [categoryClearStoreKey, setCategoryClearStoreKey] = useState<StoreQueueKey | null>(null)
  const categoryPendingConsentRef = useRef<(() => void) | null>(null)

  const openCategoryPicker = useCallback(
    (files: File[], allowCloud: boolean, options?: OpenCategoryPickerOptions) => {
      if (!files.length) return
      setCategoryFiles(files)
      setCategorySelections(
        files.map((_, idx) => {
          const val = options?.initialCategories?.[idx]
          return typeof val === 'number' ? val : null
        }),
      )
      setCategoryNames(
        files.map((_, idx) => normalizeUploadItemName(options?.initialNames?.[idx])),
      )
      setCategoryAllowDuplicates(
        files.map((_, idx) => Boolean(options?.initialAllowDuplicates?.[idx])),
      )
      setCategoryAllowCloud(allowCloud)
      setCategoryClearStoreKey(options?.clearStoreKey ?? null)
      categoryPendingConsentRef.current = options?.onConfirmConsent ?? null
    },
    [],
  )

  const resetCategoryPicker = useCallback(() => {
    setCategoryFiles([])
    setCategorySelections([])
    setCategoryNames([])
    setCategoryAllowDuplicates([])
    setCategoryAllowCloud(false)
    setCategoryClearStoreKey(null)
    categoryPendingConsentRef.current = null
  }, [])

  const setFileCategory = useCallback((index: number, categoryId: number) => {
    setCategorySelections((prev) => prev.map((val, i) => (i === index ? categoryId : val)))
  }, [])

  const applyAllCategories = useCallback((categoryId: number) => {
    setCategorySelections((prev) => prev.map(() => categoryId))
  }, [])

  const setFileName = useCallback((index: number, name: string | null) => {
    setCategoryNames((prev) => prev.map((val, i) => (i === index ? name : val)))
  }, [])

  const removeCategoryFile = useCallback(
    (index: number) => {
      if (categoryFiles.length <= 1) return
      setCategoryFiles((prev) => prev.filter((_, i) => i !== index))
      setCategorySelections((prev) => prev.filter((_, i) => i !== index))
      setCategoryNames((prev) => prev.filter((_, i) => i !== index))
      setCategoryAllowDuplicates((prev) => prev.filter((_, i) => i !== index))
    },
    [categoryFiles.length],
  )

  const cancelCategories = useCallback(() => {
    resetCategoryPicker()
  }, [resetCategoryPicker])

  const confirmCategories = useCallback(() => {
    if (!categoryFiles.length || useUploadStore.getState().active) return
    if (categorySelections.some((id) => typeof id !== 'number')) return
    const entries: UploadEntry[] = categoryFiles.map((file, idx) => ({
      file,
      categoryId: categorySelections[idx]!,
      name: normalizeUploadItemName(categoryNames[idx]) ?? undefined,
      allowDuplicate: Boolean(categoryAllowDuplicates[idx]) || undefined,
    }))
    const allowCloud = categoryAllowCloud
    const clearKey = categoryClearStoreKey
    const onConfirmConsent = categoryPendingConsentRef.current

    resetCategoryPicker()
    if (clearKey === 'failed') useUploadStore.getState().patch({ failed: [] })
    else if (clearKey === 'quotaBlocked') useUploadStore.getState().patch({ quotaBlocked: [] })
    else if (clearKey === 'duplicates') useUploadStore.getState().patch({ duplicates: [] })
    onConfirmConsent?.()
    void uploadToWardrobe(entries, allowCloud)
    onStarted?.()
  }, [
    categoryAllowCloud,
    categoryAllowDuplicates,
    categoryClearStoreKey,
    categoryFiles,
    categoryNames,
    categorySelections,
    onStarted,
    resetCategoryPicker,
  ])

  const openPicker = useCallback(() => {
    if (useUploadStore.getState().active || checkingRef.current) return
    fileRef.current?.click()
  }, [])

  const closeDialog = useCallback(() => {
    setPendingEntries([])
  }, [])

  const cancelDuplicateReview = useCallback(() => {
    setDuplicateReview(null)
  }, [])

  const continueAfterDuplicateReview = useCallback(
    async (entries: UploadEntry[]) => {
      if (!entries.length || useUploadStore.getState().active) return
      const stillCurrent = currentSession()
      const files = entries.map((e) => e.file)
      const allowFlags = entries.map((e) => Boolean(e.allowDuplicate))

      if (!me?.settings?.ai_enabled || me.settings.upload_cloud_mode === 'never') {
        openCategoryPicker(files, false, { initialAllowDuplicates: allowFlags })
        return
      }
      let caps: AiCapabilities | null = null
      try {
        caps = (await qc.fetchQuery({
          queryKey: ['ai-capabilities'],
          queryFn: dictApi.aiCapabilities,
        })) as AiCapabilities
      } catch {
        // When capabilities are unknown, keep photos on this server.
      }
      if (!stillCurrent()) return

      const decision = resolveUploadCloudMode({
        aiEnabled: me?.settings?.ai_enabled,
        uploadCloudMode: me?.settings?.upload_cloud_mode,
        caps,
      })

      if (decision === 'ask_existing_ai') {
        setDialogCaps(caps)
        setRememberChoice(false)
        setPendingEntries(entries)
        return
      }

      if (decision === 'direct_cloud') {
        if (requiresUploadCategory(true, caps)) {
          openCategoryPicker(files, true, { initialAllowDuplicates: allowFlags })
          return
        }
        void uploadToWardrobe(entries, true)
        onStarted?.()
        return
      }

      openCategoryPicker(files, false, { initialAllowDuplicates: allowFlags })
    },
    [
      me?.settings?.ai_enabled,
      me?.settings?.upload_cloud_mode,
      onStarted,
      openCategoryPicker,
      qc,
    ],
  )

  const confirmDuplicateReview = useCallback(
    (entries: UploadEntry[]) => {
      setDuplicateReview(null)
      if (!entries.length) return
      void continueAfterDuplicateReview(entries)
    },
    [continueAfterDuplicateReview],
  )

  const onFiles = useCallback(
    async (list: FileList | null) => {
      if (!list?.length || useUploadStore.getState().active || checkingRef.current) return
      const stillCurrent = currentSession()
      const picked = Array.from(list)
      const files = picked.slice(0, UPLOAD_PICK_LIMIT)
      if (fileRef.current) fileRef.current.value = ''
      onNote?.(
        picked.length > files.length
          ? `一次最多 ${UPLOAD_PICK_LIMIT} 张，后面 ${picked.length - files.length} 张没有选上`
          : '',
      )

      checkingRef.current = true
      setChecking(true)
      let checks: DuplicateCheckResultItem[] = []
      try {
        checks = await checkUploadDuplicates(files)
      } finally {
        checkingRef.current = false
        setChecking(false)
      }
      if (!stillCurrent()) return

      if (checks.some((c) => c.duplicate !== null)) {
        setDuplicateReview({ files, checks })
        return
      }

      await continueAfterDuplicateReview(files.map((file) => ({ file })))
    },
    [continueAfterDuplicateReview, onNote],
  )

  const choose = useCallback(
    (allowCloud: boolean) => {
      if (!pendingEntries.length) return
      const stillCurrent = currentSession()
      const entries = pendingEntries
      const patch = buildUploadConsentPatch({ allowCloud, rememberChoice })
      const saveChoice = () => {
        if (!patch || !stillCurrent()) return
        meApi
          .patchSettings(patch)
          .then(() => qc.invalidateQueries({ queryKey: ['me'] }))
          .catch(() => onNote?.('照片照常上传，但没记住这次的选择，下次还会询问'))
      }
      setPendingEntries([])
      if (requiresUploadCategory(allowCloud, dialogCaps)) {
        openCategoryPicker(
          entries.map((e) => e.file),
          allowCloud,
          {
            initialAllowDuplicates: entries.map((e) => Boolean(e.allowDuplicate)),
            onConfirmConsent: saveChoice,
          },
        )
        return
      }
      saveChoice()
      void uploadToWardrobe(entries, allowCloud)
      onStarted?.()
    },
    [dialogCaps, onNote, onStarted, openCategoryPicker, pendingEntries, qc, rememberChoice],
  )

  return {
    uploading,
    checking,
    openPicker,
    openCategoryPicker,
    duplicateReview,
    cancelDuplicateReview,
    confirmDuplicateReview,
    pendingFiles: pendingEntries.map((e) => e.file),
    dialogCaps,
    rememberChoice,
    setRememberChoice,
    closeDialog,
    choose,
    categoryFiles,
    categorySelections,
    categoryNames,
    setFileCategory,
    setFileName,
    applyAllCategories,
    removeCategoryFile,
    cancelCategories,
    confirmCategories,
    inputProps: {
      ref: fileRef,
      type: 'file' as const,
      accept: 'image/*',
      multiple: true,
      hidden: true,
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => void onFiles(e.target.files),
    },
  }
}

export type WardrobeUploadController = ReturnType<typeof useWardrobeUpload>

export function UploadCloudDialog({ controller }: { controller: WardrobeUploadController }) {
  const navigate = useNavigate()
  const {
    duplicateReview,
    cancelDuplicateReview,
    confirmDuplicateReview,
    pendingFiles,
    dialogCaps,
    rememberChoice,
    setRememberChoice,
    closeDialog,
    choose,
    categoryFiles,
    categorySelections,
    categoryNames,
    setFileCategory,
    setFileName,
    applyAllCategories,
    removeCategoryFile,
    cancelCategories,
    confirmCategories,
  } = controller

  return (
    <>
      <DuplicateUploadSheet
        open={Boolean(duplicateReview)}
        files={duplicateReview?.files || []}
        checks={duplicateReview?.checks || []}
        onCancel={cancelDuplicateReview}
        onConfirm={confirmDuplicateReview}
        onInspectItem={(itemId) => {
          cancelDuplicateReview()
          navigate(`/items/${itemId}`)
        }}
      />
      <ConfirmDialog
        open={pendingFiles.length > 0}
        onOpenChange={(next) => { if (!next) closeDialog() }}
        tone="violet"
        icon={<Sparkles size={19} strokeWidth={2.3} />}
        title={`如何处理这 ${pendingFiles.length} 张照片？`}
        description={describeUploadDialogAi(dialogCaps)}
        alternativeAction={{ label: '本地抠图', onClick: () => choose(false) }}
        confirmLabel="使用云端 AI"
        cancelLabel="取消上传"
        onConfirm={() => choose(true)}
      >
        <label className="border-t border-line pt-3.5 flex items-center justify-between gap-3 text-body-sm font-bold cursor-pointer">
          <span>
            以后都这样，
            <span className="whitespace-nowrap">不再询问</span>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="settings-switch"
            checked={rememberChoice}
            onChange={(e) => setRememberChoice(e.target.checked)}
          />
        </label>
      </ConfirmDialog>
      <UploadCategorySheet
        open={categoryFiles.length > 0}
        files={categoryFiles}
        selections={categorySelections}
        names={categoryNames}
        onSelect={setFileCategory}
        onApplyAll={applyAllCategories}
        onNameChange={setFileName}
        onRemove={removeCategoryFile}
        onCancel={cancelCategories}
        onConfirm={confirmCategories}
      />
    </>
  )
}
