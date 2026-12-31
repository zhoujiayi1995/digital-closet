export interface AiCapabilities {
  segmentation_provider?: string
  segmentation_configured?: boolean
  attribute_recognition_enabled?: boolean
  portrait_validation_enabled?: boolean
  styling_enabled?: boolean
  assistant_enabled?: boolean
  daily_suggestions_enabled?: boolean
  outfit_ai_render_enabled?: boolean
}

export type UploadCloudPromptMode =
  | 'direct_local'
  | 'direct_cloud'
  | 'ask_existing_ai'
  | 'ask_onboarding_ai'

export function hasCloudCutout(caps?: AiCapabilities | null): boolean {
  if (!caps) return false
  return caps.segmentation_provider === 'image_gen' && caps.segmentation_configured !== false
}

export function hasCloudUploadAi(caps?: AiCapabilities | null): boolean {
  if (!caps) return false
  return Boolean(hasCloudCutout(caps) || caps.attribute_recognition_enabled)
}

export function requiresUploadCategory(allowCloud: boolean, caps?: AiCapabilities | null): boolean {
  return !(allowCloud && Boolean(caps?.attribute_recognition_enabled))
}

export function hasAnyCloudAi(caps?: AiCapabilities | null): boolean {
  if (!caps) return false
  return Boolean(
    hasCloudUploadAi(caps) ||
    caps.assistant_enabled ||
    caps.outfit_ai_render_enabled,
  )
}

/** Build an accurate Chinese summary matching the server's actual configured capabilities. */
export function describeCloudAiSummary(caps?: AiCapabilities | null): string {
  const cutout = hasCloudCutout(caps)
  const attr = Boolean(caps?.attribute_recognition_enabled)
  const uploadPart = cutout && attr
    ? '自动抠图并识别品类'
    : cutout
      ? '自动抠图去背景'
      : attr
        ? '自动识别品类与属性'
        : ''
  const extras: string[] = []
  if (caps?.assistant_enabled) extras.push('衣橱顾问')
  if (!extras.length && caps?.outfit_ai_render_enabled) extras.push('搭配效果图生成')
  const extraPart = extras.length ? `解锁${extras.join('与')}` : ''

  if (uploadPart && extraPart) return `上传照片将自动发给第三方 AI ${uploadPart}，同时${extraPart}。`
  if (uploadPart) return `上传照片将自动发给第三方 AI ${uploadPart}。`
  if (extraPart) return `开启后将按需调用第三方模型，${extraPart}。`
  return ''
}

export function describeUploadDialogAi(caps?: AiCapabilities | null): string {
  const cutout = hasCloudCutout(caps)
  const attr = Boolean(caps?.attribute_recognition_enabled)
  const uploadPart = cutout && attr
    ? '抠图与识别衣物属性'
    : cutout
      ? '自动抠图去背景'
      : '识别衣物属性'
  const extras: string[] = []
  if (caps?.assistant_enabled) extras.push('衣橱顾问')
  if (!extras.length && caps?.outfit_ai_render_enabled) extras.push('搭配效果图生成')
  const extraSuffix = extras.length ? `，同时解锁${extras.join('与')}` : ''
  return `开启云端 AI 会将本次照片发送给第三方服务，用于${uploadPart}${extraSuffix}。仅存入衣橱则保留原图，不发往第三方；随时可在「我的」修改。`
}

export function resolveUploadCloudMode(input: {
  aiEnabled?: boolean
  uploadCloudMode?: string
  onboardingCompleted?: boolean
  caps?: AiCapabilities | null
  dismissedInSession?: boolean
}): UploadCloudPromptMode {
  if (!hasCloudUploadAi(input.caps)) return 'direct_local'
  const mode = input.uploadCloudMode ?? 'ask'
  if (input.aiEnabled) {
    if (mode === 'always') return 'direct_cloud'
    if (mode === 'never') return 'direct_local'
    return 'ask_existing_ai'
  }
  if (!input.onboardingCompleted && mode !== 'never' && !input.dismissedInSession) {
    return 'ask_onboarding_ai'
  }
  return 'direct_local'
}

export function buildInlineEnableAiPatch(caps?: AiCapabilities | null): {
  ai_enabled: true
  upload_cloud_mode?: 'always'
} {
  return hasCloudUploadAi(caps)
    ? { ai_enabled: true, upload_cloud_mode: 'always' }
    : { ai_enabled: true }
}

export function buildUploadConsentPatch(input: {
  promptMode: 'ask_existing_ai' | 'ask_onboarding_ai'
  allowCloud: boolean
  rememberChoice: boolean
}): { ai_enabled?: boolean; upload_cloud_mode?: 'always' | 'never' } | null {
  if (input.promptMode === 'ask_onboarding_ai') {
    if (input.allowCloud) {
      return input.rememberChoice
        ? { ai_enabled: true, upload_cloud_mode: 'always' }
        : { ai_enabled: true }
    }
    return input.rememberChoice ? { upload_cloud_mode: 'never' } : null
  }
  if (!input.rememberChoice) return null
  return { upload_cloud_mode: input.allowCloud ? 'always' : 'never' }
}

export type ItemAiConfirmAction =
  | { kind: 'resegment'; cloudSeg: boolean; cloudAttr: boolean }
  | { kind: 'recognize' }

export interface ItemAiConfirmCopy {
  title: string
  description: string
  hint: string
  confirmLabel: string
  busyLabel: string
}

export function describeItemAiConfirm(action: ItemAiConfirmAction): ItemAiConfirmCopy {
  if (action.kind === 'resegment') {
    const description =
      action.cloudSeg && action.cloudAttr
        ? '将单品图片发送给第三方 AI 服务重新抠图，并在完成后自动识别属性，是否继续？'
        : action.cloudSeg
          ? '将单品图片发送给第三方 AI 服务重新抠图去背景，是否继续？'
          : '重新抠图完成后，将单品图片发送给第三方 AI 服务识别属性，是否继续？'
    return {
      title: '使用云端 AI 重新抠图？',
      description,
      hint: '原始图片会被保留，完成后可随时在抠图与原图间切换',
      confirmLabel: '开始抠图',
      busyLabel: '正在提交...',
    }
  }
  return {
    title: '使用云端 AI 识别属性？',
    description: '将单品图片发送给第三方 AI 服务识别品类、颜色、厚薄与材质，是否继续？',
    hint: '识别完成后将自动刷新当前单品信息',
    confirmLabel: '开始识别',
    busyLabel: '正在提交...',
  }
}
