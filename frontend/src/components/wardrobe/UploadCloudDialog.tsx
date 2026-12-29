import { useCallback, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import * as Dialog from '@radix-ui/react-dialog'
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
  resolveUploadCloudMode,
  type AiCapabilities,
} from '../../lib/uploadConsent'
import { uploadToWardrobe } from '../../lib/wardrobeUpload'
import { useUploadStore } from '../../stores/uploadStore'
import { AiSpinner } from '../ui/AiLoading'

type AskMode = 'ask_existing_ai' | 'ask_onboarding_ai'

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

      void uploadToWardrobe(files, decision === 'direct_cloud')
      onStarted?.()
    },
    [me?.profile?.onboarding_completed, me?.settings?.ai_enabled, me?.settings?.upload_cloud_mode, onNote, onStarted, qc],
  )

  const choose = useCallback(
    async (allowCloud: boolean) => {
      if (!pendingFiles.length || submitting) return
      const stillCurrent = currentSession()
      const files = pendingFiles
      const mode = promptMode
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
      if (mode === 'ask_onboarding_ai' && !allowCloud) {
        useUploadStore.getState().patch({ aiPromptDismissed: true })
      }
      if (patch) {
        meApi
          .patchSettings(patch)
          .then(() => qc.invalidateQueries({ queryKey: ['me'] }))
          .catch(() => onNote?.('照片照常上传，但没记住这次的选择，下次还会询问'))
      }
      void uploadToWardrobe(files, allowCloud)
      onStarted?.()
    },
    [onNote, onStarted, pendingFiles, promptMode, qc, rememberChoice, submitting],
  )

  return {
    uploading,
    openPicker,
    pendingFiles,
    promptMode,
    dialogCaps,
    rememberChoice,
    setRememberChoice,
    submitting,
    dialogError,
    closeDialog,
    choose,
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
  } = controller
  const isOnboarding = promptMode === 'ask_onboarding_ai'

  return (
    <Dialog.Root open={pendingFiles.length > 0} onOpenChange={(open) => { if (!open) closeDialog() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/60" />
        <Dialog.Content className="fixed z-[101] left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[90%] max-w-[380px] safe-dialog sticker-card bg-elevated text-fg p-5 space-y-4">
          <Dialog.Title className="display-title text-h2">
            {isOnboarding
              ? `开启云端 AI 处理这 ${pendingFiles.length} 张照片？`
              : `如何处理这 ${pendingFiles.length} 张照片？`}
          </Dialog.Title>
          <Dialog.Description className="text-body-sm text-fg-secondary leading-relaxed">
            {isOnboarding
              ? describeUploadDialogAi(dialogCaps)
              : '选择云端 AI 会把本次照片发送给第三方服务，用于抠图或识别衣物属性。仅存入衣橱时，照片不会发送给第三方 AI。'}
          </Dialog.Description>
          <label className="flex items-center gap-2.5 text-body-sm font-bold cursor-pointer">
            <input
              type="checkbox"
              className="w-5 h-5 accent-accent-violet"
              disabled={submitting}
              checked={rememberChoice}
              onChange={(e) => setRememberChoice(e.target.checked)}
            />
            {isOnboarding ? '以后上传都按这个选择，不再询问' : '以后都这样，不再询问'}
          </label>
          {dialogError && (
            <p role="alert" className="text-danger text-caption font-bold">
              {dialogError}
            </p>
          )}
          <button
            type="button"
            className="btn-ghost w-full"
            disabled={submitting}
            onClick={() => void choose(false)}
          >
            仅存入衣橱
          </button>
          <button
            type="button"
            className="btn-violet w-full"
            disabled={submitting}
            onClick={() => void choose(true)}
          >
            {submitting ? (
              <>
                <AiSpinner size={15} />
                正在开启并上传…
              </>
            ) : isOnboarding ? (
              <>
                <Sparkles size={15} strokeWidth={2.2} />
                开启并使用云端 AI
              </>
            ) : (
              '使用云端 AI'
            )}
          </button>
          <Dialog.Close asChild>
            <button
              type="button"
              disabled={submitting}
              className="w-full text-caption text-fg-secondary disabled:opacity-50"
            >
              取消上传
            </button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
