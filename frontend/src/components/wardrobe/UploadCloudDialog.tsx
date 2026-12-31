import { useCallback, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Sparkles } from 'lucide-react'
import { dictApi, meApi } from '../../api'
import { currentSession } from '../../api/client'
import { DAILY_SUGGESTIONS_QUERY_KEY } from '../../hooks/useDailySuggestions'
import { useMe } from '../../hooks/useMe'
import { extractApiError } from '../../lib/apiError'
import { UPLOAD_PICK_LIMIT } from '../../lib/uploadBatches'
import {
  buildUploadConsentPatch,
  describeUploadDialogAi,
  requiresUploadCategory,
  resolveUploadCloudMode,
  type AiCapabilities,
} from '../../lib/uploadConsent'
import type { UploadEntry } from '../../lib/uploadBatches'
import { normalizeUploadItemName } from '../../lib/uploadItemName'
import { uploadToWardrobe } from '../../lib/wardrobeUpload'
import { useUploadStore } from '../../stores/uploadStore'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { UploadCategorySheet } from './UploadCategorySheet'

type AskMode = 'ask_existing_ai' | 'ask_onboarding_ai'
type StoreQueueKey = 'failed' | 'quotaBlocked'

export interface OpenCategoryPickerOptions {
  initialCategories?: (number | null)[]
  initialNames?: (string | null)[]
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

  const [pendingFiles, setPendingFiles] = useState<File[]>([])
  const [promptMode, setPromptMode] = useState<AskMode>('ask_existing_ai')
  const [dialogCaps, setDialogCaps] = useState<AiCapabilities | null>(null)
  const [rememberChoice, setRememberChoice] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [dialogError, setDialogError] = useState('')

  const [categoryFiles, setCategoryFiles] = useState<File[]>([])
  const [categorySelections, setCategorySelections] = useState<(number | null)[]>([])
  const [categoryNames, setCategoryNames] = useState<(string | null)[]>([])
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
    }))
    const allowCloud = categoryAllowCloud
    const clearKey = categoryClearStoreKey
    const onConfirmConsent = categoryPendingConsentRef.current

    resetCategoryPicker()
    if (clearKey === 'failed') useUploadStore.getState().patch({ failed: [] })
    else if (clearKey === 'quotaBlocked') useUploadStore.getState().patch({ quotaBlocked: [] })
    onConfirmConsent?.()
    void uploadToWardrobe(entries, allowCloud)
    onStarted?.()
  }, [
    categoryAllowCloud,
    categoryClearStoreKey,
    categoryFiles,
    categoryNames,
    categorySelections,
    onStarted,
    resetCategoryPicker,
  ])

  const openPicker = useCallback(() => {
    if (useUploadStore.getState().active) return
    fileRef.current?.click()
  }, [])

  const closeDialog = useCallback(() => {
    if (submitting) return
    setPendingFiles([])
    setDialogError('')
  }, [submitting])

  const onFiles = useCallback(
    async (list: FileList | null) => {
      if (!list?.length || useUploadStore.getState().active) return
      const stillCurrent = currentSession()
      const picked = Array.from(list)
      const files = picked.slice(0, UPLOAD_PICK_LIMIT)
      if (fileRef.current) fileRef.current.value = ''
      onNote?.(
        picked.length > files.length
          ? `一次最多 ${UPLOAD_PICK_LIMIT} 张，后面 ${picked.length - files.length} 张没有选上`
          : '',
      )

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
        onboardingCompleted: me?.profile?.onboarding_completed,
        caps,
        dismissedInSession: useUploadStore.getState().aiPromptDismissed,
      })

      if (decision === 'ask_existing_ai' || decision === 'ask_onboarding_ai') {
        setPromptMode(decision)
        setDialogCaps(caps)
        setRememberChoice(false)
        setDialogError('')
        setPendingFiles(files)
        return
      }

      if (decision === 'direct_cloud') {
        if (requiresUploadCategory(true, caps)) {
          openCategoryPicker(files, true)
          return
        }
        void uploadToWardrobe(files, true)
        onStarted?.()
        return
      }

      openCategoryPicker(files, false)
    },
    [
      me?.profile?.onboarding_completed,
      me?.settings?.ai_enabled,
      me?.settings?.upload_cloud_mode,
      onNote,
      onStarted,
      openCategoryPicker,
      qc,
    ],
  )

  const choose = useCallback(
    async (allowCloud: boolean) => {
      if (!pendingFiles.length || submitting) return
      const stillCurrent = currentSession()
      const files = pendingFiles
      const mode = promptMode
      const capsSnapshot = dialogCaps
      const patch = buildUploadConsentPatch({ promptMode: mode, allowCloud, rememberChoice })

      if (mode === 'ask_onboarding_ai' && allowCloud) {
        setSubmitting(true)
        setDialogError('')
        try {
          if (patch) await meApi.patchSettings(patch)
          if (!stillCurrent()) return
          void qc.invalidateQueries({ queryKey: ['me'] })
          void qc.invalidateQueries({ queryKey: ['ai-quota'] })
          void qc.invalidateQueries({ queryKey: DAILY_SUGGESTIONS_QUERY_KEY })
          useUploadStore.getState().patch({ aiEnabledInGuide: true })
          setPendingFiles([])
          if (requiresUploadCategory(true, capsSnapshot)) {
            openCategoryPicker(files, true)
            return
          }
          void uploadToWardrobe(files, true)
          onStarted?.()
        } catch (err) {
          if (stillCurrent()) {
            setDialogError(extractApiError(err, '开启云端 AI 失败，请重试或选择仅存入衣橱'))
          }
        } finally {
          if (stillCurrent()) setSubmitting(false)
        }
        return
      }

      setPendingFiles([])
      setDialogError('')
      if (allowCloud) {
        if (patch) {
          meApi
            .patchSettings(patch)
            .then(() => qc.invalidateQueries({ queryKey: ['me'] }))
            .catch(() => onNote?.('照片照常上传，但没记住这次的选择，下次还会询问'))
        }
        if (requiresUploadCategory(true, capsSnapshot)) {
          openCategoryPicker(files, true)
          return
        }
        void uploadToWardrobe(files, true)
        onStarted?.()
        return
      }

      // Defer remembering "store only" until the user confirms categories and starts uploading.
      openCategoryPicker(files, false, {
        onConfirmConsent: () => {
          if (!stillCurrent()) return
          if (mode === 'ask_onboarding_ai') {
            useUploadStore.getState().patch({ aiPromptDismissed: true })
          }
          if (patch) {
            meApi
              .patchSettings(patch)
              .then(() => qc.invalidateQueries({ queryKey: ['me'] }))
              .catch(() => onNote?.('照片照常上传，但没记住这次的选择，下次还会询问'))
          }
        },
      })
    },
    [
      dialogCaps,
      onNote,
      onStarted,
      openCategoryPicker,
      pendingFiles,
      promptMode,
      qc,
      rememberChoice,
      submitting,
    ],
  )

  return {
    uploading,
    openPicker,
    openCategoryPicker,
    pendingFiles,
    promptMode,
    dialogCaps,
    rememberChoice,
    setRememberChoice,
    submitting,
    dialogError,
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
  const {
    pendingFiles,
    promptMode,
    dialogCaps,
    rememberChoice,
    setRememberChoice,
    submitting,
    dialogError,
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
  const isOnboarding = promptMode === 'ask_onboarding_ai'

  return (
    <>
      <ConfirmDialog
        open={pendingFiles.length > 0}
        onOpenChange={(next) => { if (!next) closeDialog() }}
        tone="violet"
        icon={<Sparkles size={19} strokeWidth={2.3} />}
        title={isOnboarding
          ? `开启云端 AI 处理这 ${pendingFiles.length} 张照片？`
          : `如何处理这 ${pendingFiles.length} 张照片？`}
        description={isOnboarding
          ? describeUploadDialogAi(dialogCaps)
          : '选择云端 AI 会把本次照片发送给第三方服务，用于抠图或识别衣物属性。仅存入衣橱时，照片不会发送给第三方 AI。'}
        alternativeAction={{ label: '仅存入衣橱', onClick: () => void choose(false) }}
        confirmLabel={isOnboarding ? '开启并使用云端 AI' : '使用云端 AI'}
        cancelLabel="取消上传"
        busy={submitting}
        busyLabel="正在开启并上传…"
        error={dialogError}
        onConfirm={() => choose(true)}
      >
        <label className="border-t border-line pt-3.5 flex items-center justify-between gap-3 text-body-sm font-bold cursor-pointer">
          <span>
            {isOnboarding ? '以后上传都按这个选择，' : '以后都这样，'}
            <span className="whitespace-nowrap">不再询问</span>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="settings-switch"
            disabled={submitting}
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
