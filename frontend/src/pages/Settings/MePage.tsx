import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Info,
  KeyRound,
  Lock,
  LogOut,
  MapPin,
  MessageSquare,
  Monitor,
  Moon,
  Pencil,
  ShieldCheck,
  Sun,
  Trash2,
  UserRound,
  X,
} from 'lucide-react'
import { assistantApi, authApi, dictApi, meApi, notesApi, type AiQuotaItem } from '../../api'
import { extractApiError } from '../../lib/apiError'
import { buildInlineEnableAiPatch, describeCloudAiSummary, hasCloudUploadAi } from '../../lib/uploadConsent'
import { hasProfileCity, syncAfterCityChange } from '../../lib/city'
import { WardrobeNotesDrawer } from '../../components/assistant/WardrobeNotesDrawer'
import { ChangePasswordSheet } from '../../components/settings/ChangePasswordSheet'
import { CityPickerModal } from '../../components/settings/CityPickerModal'
import { PortraitCropSheet } from '../../components/settings/PortraitCropSheet'
import { AiSpinner } from '../../components/ui/AiLoading'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { Panel, SectionHead } from '../../components/ui/primitives'
import { useAdvisorSheet } from '../../hooks/useAdvisorSheet'
import { DAILY_SUGGESTIONS_QUERY_KEY } from '../../hooks/useDailySuggestions'
import { useMe } from '../../hooks/useMe'
import { clearUserDataState, currentSession, queryClient as appQueryClient } from '../../api/client'
import { createThemeSyncQueue, type ThemeMode, useThemeStore } from '../../stores/themeStore'
import { useUploadStore } from '../../stores/uploadStore'

const themeSyncQueue = createThemeSyncQueue(
  (mode: ThemeMode) => meApi.patchSettings({ theme_mode: mode }),
  {
    onSynced: async () => {
      useThemeStore.getState().setSyncError('')
      await appQueryClient.invalidateQueries({ queryKey: ['me'] })
    },
    onError: (err) => {
      useThemeStore
        .getState()
        .setSyncError(extractApiError(err, '主题仅在本地生效，同步到账户失败，请稍后重试'))
    },
  },
)

const GENDER_OPTIONS = [
  { key: 'female', label: '女性' },
  { key: 'male', label: '男性' },
  { key: 'neutral', label: '中性' },
] as const

const accountRowClass =
  'w-full flex items-center gap-3 px-4 py-3 text-left first:rounded-t-lg last:rounded-b-lg transition-colors enabled:hover:bg-sunken enabled:active:bg-sunken disabled:opacity-50'

const UPLOAD_MODES = [
  { key: 'ask', label: '每次询问' },
  { key: 'always', label: '云端处理' },
  { key: 'never', label: '本地抠图' },
] as const

const RENDER_QUALITIES = [
  { key: 'standard', label: '标准' },
  { key: 'high', label: '高质量' },
] as const

type UploadMode = (typeof UPLOAD_MODES)[number]['key']
type RenderQuality = (typeof RENDER_QUALITIES)[number]['key']

type GenderPref = (typeof GENDER_OPTIONS)[number]['key']

/** 卡片右上角圆圈 i 说明气泡 */
function InfoPopover({
  label,
  widthClass = 'w-[264px]',
  children,
}: {
  label: string
  widthClass?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('touchstart', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('touchstart', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
          open ? 'text-accent-fg' : 'text-fg-tertiary hover:text-fg'
        }`}
      >
        <Info size={18} strokeWidth={2} />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={label}
          className={`absolute right-0 top-full mt-1.5 z-30 ${widthClass} overlay-surface rounded-2xl p-3.5 space-y-2 text-[12px] leading-[18px] text-fg-secondary`}
        >
          {children}
        </div>
      )}
    </div>
  )
}

export default function MePage() {
  const { data: me, refetch } = useMe()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { openAdvisor } = useAdvisorSheet()
  const theme = useThemeStore()
  const portraitInputRef = useRef<HTMLInputElement>(null)

  const capsQ = useQuery({ queryKey: ['ai-capabilities'], queryFn: dictApi.aiCapabilities })
  const [savingDaily, setSavingDaily] = useState(false)
  const [pendingAi, setPendingAi] = useState<boolean | null>(null)
  const [pendingMode, setPendingMode] = useState<UploadMode | null>(null)
  const [pendingRenderQuality, setPendingRenderQuality] = useState<RenderQuality | null>(null)
  const [aiError, setAiError] = useState('')
  const [profileOpen, setProfileOpen] = useState(() => searchParams.get('edit') === 'profile')
  const [aiMoreOpen, setAiMoreOpen] = useState(() => searchParams.get('ai_advanced') === '1')
  const [cityOpen, setCityOpen] = useState(false)
  const [notesOpen, setNotesOpen] = useState(false)
  const [portraitPreviewOpen, setPortraitPreviewOpen] = useState(false)
  const notesQ = useQuery({ queryKey: ['wardrobe-notes'], queryFn: () => notesApi.list() })
  const sessionsQ = useQuery({
    queryKey: ['assistant-sessions'],
    queryFn: () => assistantApi.listSessions(40),
  })
  const aiOn = Boolean(me?.settings?.ai_enabled)
  const uploadSummary = hasCloudUploadAi(capsQ.data) ? describeCloudAiSummary(capsQ.data) : ''
  const hasSessions = (sessionsQ.data?.items?.length ?? 0) > 0
  // The dock drops the advisor button when the assistant is unavailable, so past chats need their own way in.
  const showHistoryEntry = hasSessions && !capsQ.data?.assistant_enabled
  const quotaQ = useQuery({
    queryKey: ['ai-quota'],
    queryFn: meApi.aiQuota,
    staleTime: 0,
    refetchOnMount: 'always',
  })

  useEffect(() => {
    const openProfile = searchParams.get('edit') === 'profile'
    const openAiAdvanced = searchParams.get('ai_advanced') === '1'
    if (!openProfile && !openAiAdvanced) return
    const next = new URLSearchParams(searchParams)
    if (openProfile) {
      setProfileOpen(true)
      next.delete('edit')
    }
    if (openAiAdvanced) {
      setAiMoreOpen(true)
      next.delete('ai_advanced')
    }
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams])

  const [nicknameInput, setNicknameInput] = useState('')
  const [heightInput, setHeightInput] = useState('')
  const [weightInput, setWeightInput] = useState('')
  const [genderPref, setGenderPref] = useState<GenderPref>('neutral')
  const [profileSaving, setProfileSaving] = useState(false)
  const [profileError, setProfileError] = useState('')
  const [profileNotice, setProfileNotice] = useState('')

  const [portraitBusy, setPortraitBusy] = useState<'upload' | 'delete' | null>(null)
  const [portraitError, setPortraitError] = useState('')
  const [portraitNotice, setPortraitNotice] = useState('')
  const [pendingPortraitFile, setPendingPortraitFile] = useState<File | null>(null)
  const [portraitCropKey, setPortraitCropKey] = useState(0)
  const [portraitValidationRequired, setPortraitValidationRequired] = useState(false)
  const [changePasswordOpen, setChangePasswordOpen] = useState(false)
  const [passwordNotice, setPasswordNotice] = useState('')
  const uploading = useUploadStore((s) => s.active)
  const [clearDataConfirmOpen, setClearDataConfirmOpen] = useState(false)
  const [clearDataBusy, setClearDataBusy] = useState(false)
  const [clearDataError, setClearDataError] = useState('')
  const [dataNotice, setDataNotice] = useState('')
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false)
  const [logoutBusy, setLogoutBusy] = useState(false)

  const profile = me?.profile
  const hasCity = hasProfileCity(profile)
  const savedNickname = profile?.nickname ?? ''
  const savedHeight = profile?.height_cm != null ? String(profile.height_cm) : ''
  const savedWeight = profile?.weight_kg != null ? String(profile.weight_kg) : ''
  const savedGender: GenderPref =
    profile?.gender_preference === 'female' || profile?.gender_preference === 'male'
      ? profile.gender_preference
      : 'neutral'

  const hasProfile = Boolean(profile)
  useEffect(() => {
    if (!hasProfile) return
    setNicknameInput(savedNickname)
    setHeightInput(savedHeight)
    setWeightInput(savedWeight)
    setGenderPref(savedGender)
  }, [hasProfile, savedNickname, savedHeight, savedWeight, savedGender])

  useEffect(() => {
    if (!profileNotice) return
    const t = window.setTimeout(() => setProfileNotice(''), 2000)
    return () => window.clearTimeout(t)
  }, [profileNotice])

  useEffect(() => {
    if (!portraitNotice) return
    const t = window.setTimeout(() => setPortraitNotice(''), 3600)
    return () => window.clearTimeout(t)
  }, [portraitNotice])

  useEffect(() => {
    if (!passwordNotice) return
    const t = window.setTimeout(() => setPasswordNotice(''), 4000)
    return () => window.clearTimeout(t)
  }, [passwordNotice])

  useEffect(() => {
    if (!dataNotice) return
    const t = window.setTimeout(() => setDataNotice(''), 4000)
    return () => window.clearTimeout(t)
  }, [dataNotice])

  useEffect(() => {
    if (!portraitPreviewOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPortraitPreviewOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [portraitPreviewOpen])

  const summary = me?.stats_summary
  const portraitUrls = profile?.portrait_urls as
    | { icon?: string; thumb?: string; medium?: string; large?: string }
    | null
    | undefined
  const hasPortrait = Boolean(profile?.portrait_image_id && (portraitUrls?.medium || portraitUrls?.thumb))

  // 自动保存：输入框失焦 / 切换身形倾向 / 回车时触发，仅在有改动时请求
  async function saveProfile(overrideGender?: GenderPref) {
    const gender = overrideGender ?? genderPref
    const nickRaw = nicknameInput.trim()
    const nicknameDirty = nickRaw !== savedNickname
    const bodyDirty =
      heightInput.trim() !== savedHeight || weightInput.trim() !== savedWeight || gender !== savedGender
    if (profileSaving || (!nicknameDirty && !bodyDirty)) return
    setProfileError('')
    setProfileNotice('')

    if (nicknameDirty) {
      if (!nickRaw) {
        setProfileError('昵称不能为空')
        return
      }
      if (nickRaw.length > 20) {
        setProfileError('昵称最多 20 个字')
        return
      }
    }

    const hRaw = heightInput.trim()
    const wRaw = weightInput.trim()
    let heightVal: number | null = null
    let weightVal: number | null = null

    if (hRaw !== '') {
      if (!/^\d+$/.test(hRaw)) {
        setProfileError('身高请输入整数（单位 cm）')
        return
      }
      const parsed = Number(hRaw)
      if (parsed < 80 || parsed > 250) {
        setProfileError('身高需在 80 ~ 250 cm 之间')
        return
      }
      heightVal = parsed
    }

    if (wRaw !== '') {
      if (!/^\d+$/.test(wRaw)) {
        setProfileError('体重请输入整数（单位 kg）')
        return
      }
      const parsed = Number(wRaw)
      if (parsed < 20 || parsed > 300) {
        setProfileError('体重需在 20 ~ 300 kg 之间')
        return
      }
      weightVal = parsed
    }

    setProfileSaving(true)
    try {
      const payload: {
        nickname?: string
        height_cm: number | null
        weight_kg: number | null
        gender_preference: GenderPref
      } = {
        height_cm: heightVal,
        weight_kg: weightVal,
        gender_preference: gender,
      }
      if (nicknameDirty) payload.nickname = nickRaw
      await meApi.patchProfile(payload)
      await queryClient.invalidateQueries({ queryKey: ['me'] })
      await refetch()
      setProfileNotice('已自动保存')
    } catch (err) {
      setProfileError(extractApiError(err, '保存失败，请检查输入后重试'))
    } finally {
      setProfileSaving(false)
    }
  }

  async function saveUploadMode(mode: UploadMode) {
    setPendingMode(mode)
    setAiError('')
    try {
      await meApi.patchSettings({ upload_cloud_mode: mode })
      await queryClient.invalidateQueries({ queryKey: ['me'] })
    } catch (err) {
      setAiError(extractApiError(err, '设置保存失败，请重试'))
    } finally {
      setPendingMode(null)
    }
  }

  async function saveRenderQuality(quality: RenderQuality) {
    setPendingRenderQuality(quality)
    setAiError('')
    try {
      await meApi.patchSettings({ render_quality: quality })
      await queryClient.invalidateQueries({ queryKey: ['me'] })
    } catch (err) {
      setAiError(extractApiError(err, '设置保存失败，请重试'))
    } finally {
      setPendingRenderQuality(null)
    }
  }

  async function handlePortraitSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || portraitBusy) return

    setPortraitError('')
    setPortraitNotice('')
    const stillCurrent = currentSession()
    let validationEnabled = Boolean(capsQ.data?.portrait_validation_enabled)
    try {
      const caps = await queryClient.fetchQuery({
        queryKey: ['ai-capabilities'],
        queryFn: dictApi.aiCapabilities,
      })
      if (!stillCurrent()) return
      validationEnabled = Boolean(caps.portrait_validation_enabled)
    } catch {
      // Keep cached capability state if refresh fails.
    }
    if (validationEnabled && !me?.settings?.ai_enabled) {
      setPortraitError('肖像校验需要云端 AI，请先在下方开启。')
      return
    }
    setPortraitValidationRequired(validationEnabled)
    setPendingPortraitFile(file)
    setPortraitCropKey((k) => k + 1)
  }

  async function handleConfirmPortraitUpload(uploadFile: File) {
    if (portraitBusy) return
    setPortraitError('')
    setPortraitNotice('')
    const stillCurrent = currentSession()
    setPortraitBusy('upload')
    try {
      await meApi.uploadPortrait(uploadFile)
      if (!stillCurrent()) return
      await queryClient.invalidateQueries({ queryKey: ['me'] })
      await refetch()
      if (!stillCurrent()) return
      setPendingPortraitFile(null)
      setPortraitNotice('肖像已保存')
    } finally {
      setPortraitBusy(null)
    }
  }

  async function handleDeletePortrait() {
    if (!hasPortrait || portraitBusy) return
    setPortraitError('')
    setPortraitNotice('')
    setPortraitBusy('delete')
    try {
      await meApi.deletePortrait()
      await queryClient.invalidateQueries({ queryKey: ['me'] })
      await refetch()
      setPortraitNotice('已移除个人肖像')
    } catch (err) {
      setPortraitError(extractApiError(err, '移除肖像失败，请稍后重试'))
    } finally {
      setPortraitBusy(null)
    }
  }

  async function handleConfirmClearData() {
    if (clearDataBusy || uploading) return
    const stillCurrent = currentSession()
    setClearDataBusy(true)
    setClearDataError('')
    try {
      await meApi.clearData()
      if (!stillCurrent()) return
      clearUserDataState()
      await refetch()
      if (!stillCurrent()) return
      setClearDataConfirmOpen(false)
      setDataNotice('已清空全部衣橱与使用数据')
    } catch (err) {
      if (stillCurrent()) {
        setClearDataError(extractApiError(err, '清空数据失败，请稍后重试'))
      }
    } finally {
      if (stillCurrent()) setClearDataBusy(false)
    }
  }

  async function handleConfirmLogout() {
    if (logoutBusy) return
    setLogoutBusy(true)
    try {
      await authApi.logout()
    } catch {
      // authApi.logout() always clears the local session in finally()
    } finally {
      setLogoutBusy(false)
      setLogoutConfirmOpen(false)
      navigate('/login', { replace: true })
    }
  }

  const configuredQuotas = (quotaQ.data?.quotas || []).filter((q) => q.configured)
  const hasExhaustedQuota = configuredQuotas.some((q) => q.remaining === 0)

  return (
    <div className="max-w-[var(--workspace-max-w)] mx-auto px-4 md:px-6 lg:px-8 pt-6 md:pt-7 space-y-4">
      <SectionHead zh="我的" size="h1" />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-5 items-start">
        <div className="contents lg:flex lg:flex-col lg:gap-4 lg:col-span-5">
      {/* 合并后的个人名片与形象编辑卡 */}
      <section className="order-1 sticker-card card-hero p-4" aria-label="个人资料与形象">
        <input
          ref={portraitInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          aria-label="选择个人肖像照片"
          onChange={(e) => void handlePortraitSelected(e)}
        />

        <div className="flex items-start gap-3.5">
          <button
            type="button"
            disabled={portraitBusy !== null}
            aria-label={hasPortrait ? '查看个人肖像' : '上传个人肖像'}
            onClick={() => {
              if (hasPortrait) setPortraitPreviewOpen(true)
              else portraitInputRef.current?.click()
            }}
            className={`relative w-[56px] aspect-[3/4] shrink-0 rounded-xl border-2 ${
              hasPortrait ? 'border-line-hard' : 'border-dashed border-line-strong'
            } bg-sunken overflow-hidden flex flex-col items-center justify-center gap-0.5 text-fg-tertiary hover:border-accent-fg transition-colors pressable`}
          >
            {hasPortrait ? (
              <img
                src={portraitUrls?.thumb || portraitUrls?.medium}
                alt="个人肖像"
                className="w-full h-full object-cover object-top"
              />
            ) : (
              <>
                <UserRound size={22} strokeWidth={1.8} className="opacity-70" aria-hidden />
                <span className="text-[10px] font-bold text-fg-secondary leading-none">肖像</span>
              </>
            )}

            {portraitBusy === 'upload' && (
              <div className="absolute inset-0 bg-[#0b0c0f]/75 backdrop-blur-[1px] flex flex-col items-center justify-center gap-1 px-1 text-center text-[#f6f7f2]">
                <AiSpinner size={16} className="text-accent" />
                <span className="text-[9px] font-bold leading-tight">校验中</span>
              </div>
            )}
          </button>

          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="display-title text-h2 leading-tight truncate">{profile?.nickname || '造型师'}</div>
                <div className="text-caption font-mono text-fg-tertiary truncate mt-0.5">{me?.email}</div>
              </div>
              <button
                type="button"
                aria-expanded={profileOpen}
                onClick={() => setProfileOpen((v) => !v)}
                className="btn-ghost min-h-[32px] px-2.5 text-caption shrink-0"
              >
                {profileOpen ? (
                  <>
                    <ChevronUp size={14} strokeWidth={2.2} aria-hidden />
                    收起
                  </>
                ) : (
                  <>
                    <Pencil size={12} strokeWidth={2.2} aria-hidden />
                    编辑
                  </>
                )}
              </button>
            </div>

            {summary && (
              <div className="mt-2.5 flex items-center gap-1.5 flex-wrap">
                <span className="sticker-badge sticker-badge-acid tabular">{summary.total_outfits || 0} 套</span>
                <span className="sticker-badge sticker-badge-dark tabular">{summary.active_items || 0} 件</span>
              </div>
            )}
          </div>
        </div>

        {portraitError && (
          <div
            role="alert"
            className="mt-3 px-3 py-2.5 rounded-xl border border-danger bg-danger/10 text-danger text-caption font-bold flex items-start gap-2"
          >
            <AlertCircle size={15} strokeWidth={2.2} className="shrink-0 mt-0.5" aria-hidden />
            <span>{portraitError}</span>
          </div>
        )}

        {portraitNotice && (
          <div
            role="status"
            className="mt-3 px-3 py-2 rounded-xl bg-accent text-[#0b0c0f] border-2 border-[#0b0c0f] shadow-hard-sm text-caption font-bold flex items-center gap-1.5"
          >
            <Check size={14} strokeWidth={2.8} aria-hidden />
            <span>{portraitNotice}</span>
          </div>
        )}

        {profileOpen && (
          <div className="mt-4 pt-4 border-t border-line space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-body-sm font-bold">个人肖像与身形</span>
                <span className="text-[11px] text-fg-tertiary">用于 AI 上身效果</span>
              </div>
              <InfoPopover label="个人形象说明">
                <p>
                  <span className="font-bold text-fg">用途</span>　仅用于生成「AI 上身」效果图，「AI 平铺」不受影响。
                </p>
                <p>
                  <span className="font-bold text-fg">拍照要求</span>　建议上传正面、光线均匀、五官清晰的大头或半身照（人脸越清晰占比越大，上身还原越像）；不支持风景、宠物、纯衣物或多人合照。
                </p>
                <p>
                  <span className="font-bold text-fg">模特形象</span>　未上传肖像时，按所选倾向生成模特。
                </p>
                <p className="flex items-start gap-1 text-fg-tertiary">
                  <Lock size={12} strokeWidth={2.2} className="shrink-0 mt-[3px]" aria-hidden />
                  <span>肖像可随时移除。生成上身图时可自由勾选或关闭，系统会沿用你上次的选择。</span>
                </p>
              </InfoPopover>
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <span className="text-caption font-bold text-fg-secondary">个人肖像</span>
                {hasPortrait ? (
                  <span className="sticker-badge sticker-badge-acid">
                    <Check size={10} strokeWidth={3} />
                    已设置
                  </span>
                ) : (
                  <span className="text-caption text-fg-tertiary">未设置</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={portraitBusy !== null}
                  className="btn-ghost min-h-[34px] px-3 text-caption"
                  onClick={() => portraitInputRef.current?.click()}
                >
                  {portraitBusy === 'upload' ? (
                    <>
                      <AiSpinner size={13} />
                      识别校验中...
                    </>
                  ) : (
                    <>
                      <Camera size={13} strokeWidth={2.2} />
                      {hasPortrait ? '更换肖像' : '上传肖像'}
                    </>
                  )}
                </button>
                {hasPortrait && (
                  <button
                    type="button"
                    disabled={portraitBusy !== null}
                    className="btn-ghost min-h-[34px] px-2.5 text-caption text-danger-muted enabled:hover:border-current"
                    onClick={() => void handleDeletePortrait()}
                  >
                    <Trash2 size={13} strokeWidth={2} aria-hidden />
                    {portraitBusy === 'delete' ? '移除中' : '移除'}
                  </button>
                )}
              </div>
            </div>

            {/* 昵称、身高、体重与身形倾向表单 */}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void saveProfile()
              }}
              className="space-y-3.5"
            >
              <div>
                <label htmlFor="profile-nickname" className="label block mb-1.5">
                  昵称
                </label>
                <div className="relative">
                  <input
                    id="profile-nickname"
                    type="text"
                    maxLength={20}
                    placeholder="给自己取个昵称"
                    className="input py-2 pr-14 text-body-sm"
                    value={nicknameInput}
                    onBlur={() => {
                      const trimmed = nicknameInput.trim()
                      if (trimmed === savedNickname && nicknameInput !== trimmed) {
                        setNicknameInput(trimmed)
                      }
                      void saveProfile()
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        e.preventDefault()
                        e.currentTarget.blur()
                      }
                    }}
                    onChange={(e) => {
                      setNicknameInput(e.target.value)
                      setProfileError('')
                    }}
                  />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[11px] font-bold text-fg-tertiary tabular">
                    {nicknameInput.length}/20
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="profile-height-cm" className="label block mb-1.5">
                    身高
                  </label>
                  <div className="relative">
                    <input
                      id="profile-height-cm"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={3}
                      placeholder="如 168"
                      className="input py-2 pr-11 text-body-sm tabular"
                      value={heightInput}
                      onBlur={() => void saveProfile()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                          e.preventDefault()
                          e.currentTarget.blur()
                        }
                      }}
                      onChange={(e) => {
                        setHeightInput(e.target.value.replace(/[^\d]/g, ''))
                        setProfileError('')
                      }}
                    />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[11px] font-bold text-fg-tertiary">
                      CM
                    </span>
                  </div>
                </div>

                <div>
                  <label htmlFor="profile-weight-kg" className="label block mb-1.5">
                    体重
                  </label>
                  <div className="relative">
                    <input
                      id="profile-weight-kg"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={3}
                      placeholder="如 54"
                      className="input py-2 pr-11 text-body-sm tabular"
                      value={weightInput}
                      onBlur={() => void saveProfile()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                          e.preventDefault()
                          e.currentTarget.blur()
                        }
                      }}
                      onChange={(e) => {
                        setWeightInput(e.target.value.replace(/[^\d]/g, ''))
                        setProfileError('')
                      }}
                    />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[11px] font-bold text-fg-tertiary">
                      KG
                    </span>
                  </div>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="label">模特形象</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {GENDER_OPTIONS.map((g) => (
                    <button
                      key={g.key}
                      type="button"
                      aria-pressed={genderPref === g.key}
                      className={`chip min-h-[36px] text-caption ${genderPref === g.key ? 'chip-on' : ''}`}
                      onClick={() => {
                        setGenderPref(g.key)
                        setProfileError('')
                        void saveProfile(g.key)
                      }}
                    >
                      {g.label}
                    </button>
                  ))}
                </div>
              </div>

              {profileError && (
                <p role="alert" className="text-danger text-caption font-bold">
                  {profileError}
                </p>
              )}

              {(profileSaving || profileNotice) && (
                <div role="status" aria-live="polite" className="text-[11px] font-bold flex items-center gap-1.5">
                  {profileSaving ? (
                    <span className="text-fg-tertiary inline-flex items-center gap-1.5">
                      <AiSpinner size={12} />
                      保存中...
                    </span>
                  ) : (
                    <span className="text-accent-fg inline-flex items-center gap-1">
                      <Check size={12} strokeWidth={2.8} aria-hidden />
                      {profileNotice}
                    </span>
                  )}
                </div>
              )}
            </form>
          </div>
        )}
      </section>
      {/* 关闭云端 AI 时不显示笔记卡片 */}
      {aiOn && (
        <Panel
          className="order-3 card-flat"
          zh="个人穿搭笔记"
          extra={
            <InfoPopover label="个人穿搭笔记说明">
              <p>在这里记录你的穿搭习惯和风格偏好。「衣橱顾问」回答问题、推荐搭配时会自动参考这些笔记。</p>
            </InfoPopover>
          }
        >
          <div className="flex items-center justify-between gap-3">
            <div className="text-body-sm font-bold flex items-center gap-1.5">
              <BookOpen size={15} strokeWidth={2.2} className="text-accent-violet shrink-0" />
              <span>已记录 {notesQ.data?.total ?? 0} 条笔记</span>
            </div>
            <button
              type="button"
              className="btn-ghost min-h-[36px] px-3.5 text-caption shrink-0"
              onClick={() => setNotesOpen(true)}
            >
              管理
            </button>
          </div>
          {showHistoryEntry && (
            <button
              type="button"
              onClick={() => openAdvisor({ openSessions: true })}
              className="mt-3 w-full btn-ghost min-h-[38px] text-caption"
            >
              <MessageSquare size={14} strokeWidth={2.2} className="text-accent-violet" />
              查看历史对话
            </button>
          )}
        </Panel>
      )}

      {/* 外观切换 */}
      <Panel className="order-4 card-flat" zh="界面风格">
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              { key: 'system', label: '跟随系统', icon: Monitor },
              { key: 'light', label: '潮白街头', icon: Sun },
              { key: 'dark', label: '暗黑街头', icon: Moon },
            ] as const
          ).map((m) => {
            const Icon = m.icon
            return (
              <button
                key={m.key}
                type="button"
                aria-pressed={theme.mode === m.key}
                className={`chip flex-col py-2.5 min-h-[58px] gap-1 text-caption ${theme.mode === m.key ? 'chip-on' : ''}`}
                onClick={() => {
                  theme.setMode(m.key)
                  void themeSyncQueue.enqueue(m.key, currentSession())
                }}
              >
                <Icon size={16} strokeWidth={2} />
                <span>{m.label}</span>
              </button>
            )
          })}
        </div>
        {theme.syncError && (
          <div role="alert" className="mt-3 flex items-center justify-between gap-2 text-caption text-danger">
            <span>{theme.syncError}</span>
            <button
              type="button"
              className="btn-text text-caption shrink-0"
              onClick={() => {
                theme.setSyncError('')
                void themeSyncQueue.enqueue(theme.mode, currentSession())
              }}
            >
              重试同步
            </button>
          </div>
        )}
      </Panel>

      {/* 常驻城市 */}
      <Panel className="order-5 card-flat" zh="常驻城市">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <MapPin size={16} strokeWidth={2} className="text-accent-fg shrink-0" />
            <span className="text-body font-bold truncate">
              {profile?.city_name || (hasCity ? '已设置定位' : '尚未设置城市')}
            </span>
          </div>
          <button
            type="button"
            className="btn-ghost min-h-[36px] px-3.5 text-caption shrink-0"
            onClick={() => setCityOpen(true)}
          >
            {hasCity ? '切换' : '设置'}
          </button>
        </div>
      </Panel>

      {/* 衣柜统计 */}
      <button
        type="button"
        onClick={() => navigate('/stats')}
        className="order-6 w-full sticker-card card-flat px-4 py-3 flex items-center gap-3 text-left pressable"
      >
        <span className="w-10 h-10 rounded-xl bg-sunken text-accent-violet border-2 border-line-hard flex items-center justify-center shrink-0">
          <BarChart3 size={18} strokeWidth={2} aria-hidden />
        </span>
        <span className="flex-1 text-body font-bold">衣柜数据概览</span>
        <ChevronRight size={18} className="text-fg-tertiary shrink-0" aria-hidden />
      </button>

        </div>

        <div className="contents lg:flex lg:flex-col lg:gap-4 lg:col-span-7">
      <Panel
        className="order-2 card-flat"
        zh="云端 AI"
        extra={
          <InfoPopover label="云端 AI 说明" widthClass="w-[284px]">
            <p>
              <span className="font-bold text-fg">云端 AI</span>　主动使用云端功能时，第三方模型会按需接收衣物信息、个人资料、穿搭笔记和天气等；照片按上传偏好处理。
            </p>
            <p>
              <span className="font-bold text-fg">上传处理</span>　选「云端处理」会将照片发送给第三方 AI 抠图和识别属性。选「本地抠图」时由衣橱服务器去背景，需手动选择部位。也可以每次上传时再选。
            </p>
            <p>
              <span className="font-bold text-fg">AI 渲染图</span>　默认「标准」（生成快、更稳定）；「高质量」（细节更精细但耗时较长）。
            </p>
            <p>
              <span className="font-bold text-fg">每日提问</span>　每日自动准备顾问推荐提问，会按需发送衣橱摘要与天气并消耗少量对话额度；关闭后改用本地提示。
            </p>
            <p className="flex items-start gap-1 text-fg-tertiary">
              <Lock size={12} strokeWidth={2.2} className="shrink-0 mt-[3px]" aria-hidden />
              <span>关闭后使用本地抠图和规则搭配，已发出的请求无法撤回。</span>
            </p>
          </InfoPopover>
        }
      >
        <label className="flex items-center justify-between gap-3 text-body-sm font-bold cursor-pointer">
          允许使用云端 AI
          <input
            type="checkbox"
            role="switch"
            className="settings-switch"
            checked={pendingAi ?? Boolean(me?.settings?.ai_enabled)}
            disabled={pendingAi !== null || savingDaily}
            onChange={async (event) => {
              const ai_enabled = event.target.checked
              setPendingAi(ai_enabled)
              setAiError('')
              try {
                await meApi.patchSettings(ai_enabled ? buildInlineEnableAiPatch(capsQ.data) : { ai_enabled })
                if (!ai_enabled) {
                  useUploadStore.getState().patch({ aiPromptDismissed: true, aiEnabledInGuide: false })
                }
                await queryClient.invalidateQueries({ queryKey: ['me'] })
                await queryClient.invalidateQueries({ queryKey: ['ai-quota'] })
                await queryClient.invalidateQueries({ queryKey: DAILY_SUGGESTIONS_QUERY_KEY })
              } catch (err) {
                setAiError(extractApiError(err, '设置保存失败，请重试'))
              } finally {
                setPendingAi(null)
              }
            }}
          />
        </label>
        {!me?.settings?.ai_enabled && (
          <p className="mt-2 text-caption text-fg-secondary">
            当前由衣橱服务器本地抠图，照片不会发给第三方。
            {uploadSummary && `开启后，${uploadSummary}`}
          </p>
        )}
        {me?.settings?.ai_enabled && hasCloudUploadAi(capsQ.data) && (() => {
          const activeUploadMode = pendingMode ?? me.settings.upload_cloud_mode ?? 'ask'
          return (
            <div className="mt-3.5 pt-3.5 border-t border-line">
              <div className="text-body-sm font-bold mb-2.5">上传单品时的 AI 处理</div>
              <div className="grid grid-cols-3 gap-2">
                {UPLOAD_MODES.map((m) => {
                  const on = activeUploadMode === m.key
                  return (
                    <button
                      key={m.key}
                      type="button"
                      aria-pressed={on}
                      disabled={pendingMode !== null}
                      className={`chip min-h-[36px] px-1.5 text-caption ${on ? 'chip-on' : ''}`}
                      onClick={() => void saveUploadMode(m.key)}
                    >
                      {m.label}
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })()}
        {aiError && <p role="alert" className="mt-3 text-caption text-danger">{aiError}</p>}

        {/* 收折的额度与高级选项 */}
        <div className="mt-3.5 pt-3 border-t border-line">
          <button
            type="button"
            aria-expanded={aiMoreOpen}
            onClick={() => {
              const next = !aiMoreOpen
              setAiMoreOpen(next)
              if (next) void quotaQ.refetch()
            }}
            className="w-full min-h-[32px] flex items-center justify-between gap-2 text-left"
          >
            <span className="flex items-center gap-2 min-w-0">
              <span className="text-caption font-bold text-fg-secondary">今日额度与高级选项</span>
              {hasExhaustedQuota && (
                <span className="px-1.5 py-0.5 rounded bg-danger/15 text-danger text-[10px] font-bold shrink-0">
                  部分已用完
                </span>
              )}
            </span>
            {aiMoreOpen ? (
              <ChevronUp size={15} strokeWidth={2.2} className="text-fg-tertiary shrink-0" aria-hidden />
            ) : (
              <ChevronDown size={15} strokeWidth={2.2} className="text-fg-tertiary shrink-0" aria-hidden />
            )}
          </button>

          {aiMoreOpen && (() => {
            const activeRenderQuality: RenderQuality =
              pendingRenderQuality ?? (me?.settings?.render_quality === 'high' ? 'high' : 'standard')
            return (
              <div className="mt-3 space-y-4">
                {me?.settings?.ai_enabled && (
                  <div className="space-y-3.5">
                    <div>
                      <div className="text-caption font-bold text-fg mb-2">AI 渲染图</div>
                      <div className="grid grid-cols-2 gap-2" role="group" aria-label="AI 渲染图">
                        {RENDER_QUALITIES.map((q) => {
                          const on = activeRenderQuality === q.key
                          return (
                            <button
                              key={q.key}
                              type="button"
                              aria-pressed={on}
                              disabled={pendingRenderQuality !== null}
                              className={`chip min-h-[36px] px-2 text-caption ${on ? 'chip-on' : ''}`}
                              onClick={() => void saveRenderQuality(q.key)}
                            >
                              {q.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {capsQ.data?.daily_suggestions_enabled && (
                      <label className="flex items-center justify-between gap-3 pt-3 border-t border-line text-caption font-bold text-fg cursor-pointer">
                        后台生成每日提问
                        <input
                          type="checkbox"
                          role="switch"
                          className="settings-switch"
                          checked={Boolean(me.settings.daily_ai_enabled)}
                          disabled={savingDaily || pendingAi !== null}
                          onChange={async (event) => {
                            const daily_ai_enabled = event.target.checked
                            setSavingDaily(true)
                            setAiError('')
                            try {
                              await meApi.patchSettings({ daily_ai_enabled })
                              await queryClient.invalidateQueries({ queryKey: ['me'] })
                              await queryClient.invalidateQueries({ queryKey: DAILY_SUGGESTIONS_QUERY_KEY })
                            } catch (err) {
                              setAiError(extractApiError(err, '设置保存失败，请重试'))
                            } finally {
                              setSavingDaily(false)
                            }
                          }}
                        />
                      </label>
                    )}
                  </div>
                )}

                <div className={me?.settings?.ai_enabled ? 'pt-3 border-t border-line space-y-3' : 'space-y-3'}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-caption font-bold text-fg-secondary">今日 AI 额度</span>
                  {quotaQ.data && (
                    <span className="font-mono text-[10px] text-fg-tertiary tabular">
                      {formatResetHint(quotaQ.data.reset_in_seconds)}
                    </span>
                  )}
                </div>

                {!me?.settings?.ai_enabled && (
                  <p className="px-2.5 py-1.5 rounded-lg bg-sunken border border-line text-[11px] text-fg-secondary">
                    当前已关闭云端 AI，以下展示今日已消耗额度。
                  </p>
                )}

                {quotaQ.isLoading ? (
                  <div className="space-y-3">
                    {[1, 2].map((i) => (
                      <div key={i} className="space-y-1.5">
                        <div className="h-3.5 w-2/5 rounded bg-sunken animate-pulse" />
                        <div className="h-2 w-full rounded-full bg-sunken animate-pulse" />
                      </div>
                    ))}
                  </div>
                ) : quotaQ.isError || !quotaQ.data ? (
                  <div className="flex items-center justify-between gap-2 text-caption text-fg-tertiary">
                    <span>暂未获取到今日额度数据</span>
                    <button type="button" className="btn-text text-caption" onClick={() => void quotaQ.refetch()}>
                      重试
                    </button>
                  </div>
                ) : configuredQuotas.length === 0 ? (
                  <p className="text-caption text-fg-tertiary">当前未配置云端 AI 额度项</p>
                ) : (
                  <div className={`space-y-3 ${!me?.settings?.ai_enabled ? 'opacity-65' : ''}`}>
                    {configuredQuotas.map((q) => (
                      <AiQuotaBar key={q.key} item={q} />
                    ))}
                  </div>
                )}
              </div>
              </div>
            )
          })()}
        </div>
      </Panel>

      {passwordNotice && (
        <div
          role="status"
          className="order-7 bg-[color-mix(in_srgb,var(--semantic-success)_12%,var(--bg-elevated))] border border-[color-mix(in_srgb,var(--semantic-success)_45%,transparent)] rounded-md px-3.5 py-2.5 text-caption font-bold text-fg flex items-center gap-2"
        >
          <Check size={15} strokeWidth={2.5} className="text-success shrink-0" aria-hidden="true" />
          <span>{passwordNotice}</span>
        </div>
      )}

      <ChangePasswordSheet
        open={changePasswordOpen}
        onClose={() => setChangePasswordOpen(false)}
        onSuccess={() => setPasswordNotice('密码已更新，其他设备需重新登录')}
      />

      {dataNotice && (
        <div
          role="status"
          className="order-7 bg-[color-mix(in_srgb,var(--semantic-success)_12%,var(--bg-elevated))] border border-[color-mix(in_srgb,var(--semantic-success)_45%,transparent)] rounded-md px-3.5 py-2.5 text-caption font-bold text-fg flex items-center gap-2"
        >
          <Check size={15} strokeWidth={2.5} className="text-success shrink-0" aria-hidden="true" />
          <span>{dataNotice}</span>
        </div>
      )}

      <div className="order-7 sticker-card card-flat" role="group" aria-label="账号与数据">
        <button
          type="button"
          aria-haspopup="dialog"
          className={accountRowClass}
          onClick={() => setChangePasswordOpen(true)}
        >
          <span className="w-10 h-10 rounded-xl bg-sunken border-2 border-line-hard flex items-center justify-center shrink-0">
            <KeyRound size={18} strokeWidth={2.2} aria-hidden />
          </span>
          <span className="flex-1 text-body font-bold">修改密码</span>
          <ChevronRight size={18} className="text-fg-tertiary shrink-0" aria-hidden />
        </button>
        <div className="ml-[68px] mr-4 border-t border-line" />
        <button
          type="button"
          aria-labelledby="clear-data-title"
          aria-haspopup="dialog"
          className={accountRowClass}
          disabled={clearDataBusy || logoutBusy}
          onClick={() => {
            setClearDataError('')
            setClearDataConfirmOpen(true)
          }}
        >
          <span className="w-10 h-10 rounded-xl bg-sunken border-2 border-line-hard flex items-center justify-center shrink-0">
            <Trash2 size={18} strokeWidth={2.2} className="text-danger-muted" aria-hidden />
          </span>
          <span id="clear-data-title" className="flex-1 text-body font-bold text-danger-muted">清空数据</span>
          <ChevronRight size={18} className="text-fg-tertiary shrink-0" aria-hidden />
        </button>
        <div className="ml-[68px] mr-4 border-t border-line" />
        <button
          type="button"
          aria-labelledby="logout-title"
          aria-haspopup="dialog"
          className={accountRowClass}
          disabled={clearDataBusy || logoutBusy}
          onClick={() => setLogoutConfirmOpen(true)}
        >
          <span className="w-10 h-10 rounded-xl bg-sunken border-2 border-line-hard flex items-center justify-center shrink-0">
            <LogOut size={18} strokeWidth={2.2} aria-hidden />
          </span>
          <span id="logout-title" className="flex-1 text-body font-bold">退出登录</span>
          <ChevronRight size={18} className="text-fg-tertiary shrink-0" aria-hidden />
        </button>
      </div>
        </div>
      </div>

      <WardrobeNotesDrawer open={notesOpen} onClose={() => setNotesOpen(false)} />

      <CityPickerModal
        open={cityOpen}
        currentName={profile?.city_name}
        onClose={() => setCityOpen(false)}
        onSaved={(location) => syncAfterCityChange(queryClient, location)}
      />

      <PortraitCropSheet
        file={pendingPortraitFile}
        cropKey={portraitCropKey}
        portraitValidationEnabled={portraitValidationRequired}
        onClose={() => setPendingPortraitFile(null)}
        onSelectFile={(nextFile) => {
          setPendingPortraitFile(nextFile)
          setPortraitCropKey((k) => k + 1)
        }}
        onConfirmUpload={handleConfirmPortraitUpload}
      />

      {/* 肖像大图预览弹窗 */}
      {portraitPreviewOpen && hasPortrait && createPortal(
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-5"
          onClick={() => setPortraitPreviewOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="个人肖像预览"
            className="w-full max-w-[360px] safe-dialog overlay-surface rounded-2xl p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="display-title text-h3">个人肖像</span>
              <button
                type="button"
                className="btn-icon min-w-[34px] min-h-[34px]"
                aria-label="关闭"
                onClick={() => setPortraitPreviewOpen(false)}
              >
                <X size={16} strokeWidth={2} />
              </button>
            </div>
            <div className="aspect-[3/4] w-full rounded-xl overflow-hidden border-2 border-line-hard bg-sunken">
              <img
                src={portraitUrls?.large || portraitUrls?.medium || portraitUrls?.thumb}
                alt="个人肖像大图"
                className="w-full h-full object-cover object-top"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                className="btn-ghost flex-1 min-h-[40px] text-caption"
                onClick={() => {
                  setPortraitPreviewOpen(false)
                  portraitInputRef.current?.click()
                }}
              >
                <Camera size={14} strokeWidth={2} />
                更换肖像
              </button>
              <button
                type="button"
                className="btn-danger btn-danger-muted min-h-[40px] px-4 text-caption"
                onClick={() => {
                  setPortraitPreviewOpen(false)
                  void handleDeletePortrait()
                }}
              >
                <Trash2 size={14} strokeWidth={2} />
                移除
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}



      <ConfirmDialog
        open={clearDataConfirmOpen}
        onOpenChange={(next) => {
          if (!next) setClearDataError('')
          setClearDataConfirmOpen(next)
        }}
        icon={<Trash2 size={20} strokeWidth={2.3} />}
        title="清空所有衣橱数据？"
        description="操作不可撤销，以下数据将被永久移除："
        error={clearDataError}
        confirmLabel="确认清空"
        busyLabel="正在清空..."
        busy={clearDataBusy}
        confirmDisabled={uploading}
        tone="danger"
        onConfirm={handleConfirmClearData}
      >
        <div className="border-t border-line pt-3.5 grid grid-cols-2 gap-x-4 gap-y-2.5 text-caption">
          {[
            { label: '衣橱单品', value: `${summary?.total_items ?? 0} 件` },
            { label: '搭配方案', value: `${summary?.total_outfits ?? 0} 套` },
            { label: '穿搭笔记', value: `${notesQ.data?.total ?? 0} 条` },
            { label: '顾问对话', value: `${sessionsQ.data?.items?.length ?? 0} 段` },
            { label: '穿着记录', value: '全部' },
            { label: 'AI 图与标签', value: '全部' },
          ].map((entry) => (
            <div key={entry.label} className="flex items-center justify-between gap-2 min-w-0">
              <span className="flex items-center gap-1.5 text-fg-secondary truncate">
                <span className="w-1.5 h-1.5 rounded-full bg-danger shrink-0" aria-hidden="true" />
                <span className="truncate">{entry.label}</span>
              </span>
              <span className="font-mono font-bold text-fg tabular shrink-0">{entry.value}</span>
            </div>
          ))}
        </div>

        <div className="border-t border-line pt-3 flex items-start gap-2 text-caption text-fg-secondary leading-relaxed">
          <ShieldCheck size={15} strokeWidth={2.2} className="text-success shrink-0 mt-[2px]" aria-hidden="true" />
          <span>保留账号登录态、个人资料（昵称、肖像、城市）与偏好设置。</span>
        </div>

        {uploading && (
          <div
            role="alert"
            className="rounded-xl border border-[color-mix(in_srgb,var(--semantic-danger)_45%,transparent)] bg-[color-mix(in_srgb,var(--semantic-danger)_10%,transparent)] px-3 py-2 text-caption font-bold text-danger flex items-start gap-2"
          >
            <AlertCircle size={15} strokeWidth={2.2} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span>当前有单品正在上传，请等待上传完成后再清空数据。</span>
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={logoutConfirmOpen}
        onOpenChange={setLogoutConfirmOpen}
        icon={<LogOut size={19} strokeWidth={2.3} />}
        title="退出当前账号？"
        description="退出后仅清除本机登录状态，再次使用需重新输入账号密码。"
        confirmLabel="确认退出"
        busyLabel="正在退出..."
        busy={logoutBusy}
        tone="warning"
        onConfirm={handleConfirmLogout}
      >
        <div className="border-t border-line pt-3.5 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl border-2 border-line-hard bg-sunken overflow-hidden flex items-center justify-center shrink-0">
            {hasPortrait ? (
              <img
                src={portraitUrls?.thumb || portraitUrls?.medium}
                alt=""
                className="w-full h-full object-cover object-top"
              />
            ) : (
              <UserRound size={18} strokeWidth={2} className="text-fg-secondary" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-body-sm font-bold text-fg truncate">{profile?.nickname || '造型师'}</div>
            <div className="font-mono text-caption text-fg-tertiary truncate">{me?.email}</div>
          </div>
        </div>

        <div className="border-t border-line pt-3 flex items-start gap-2 text-caption text-fg-secondary leading-relaxed">
          <ShieldCheck size={15} strokeWidth={2.2} className="text-success shrink-0 mt-[2px]" aria-hidden="true" />
          <span>云端衣橱与搭配数据仍会安全保留，随时可重新登录。</span>
        </div>
      </ConfirmDialog>
    </div>
  )
}

function formatResetHint(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds || 0))
  const hours = Math.floor(safe / 3600)
  const mins = Math.floor((safe % 3600) / 60)
  if (hours >= 1) return `约 ${hours} 小时后重置`
  if (mins >= 1) return `约 ${mins} 分钟后重置`
  return '即将重置'
}

function AiQuotaBar({ item }: { item: AiQuotaItem }) {
  const ratio = item.limit > 0 ? Math.min(1, item.used / item.limit) : 0
  const pct = Math.round(ratio * 100)
  const exhausted = item.configured && item.remaining === 0
  const fillClass = !item.configured
    ? 'bg-fg-tertiary/30'
    : ratio >= 0.9
      ? 'bg-danger'
      : ratio >= 0.7
        ? 'bg-amber-400'
        : 'bg-accent'

  return (
    <div className={`space-y-1.5 ${item.configured ? '' : 'opacity-55'}`}>
      <div className="flex items-baseline justify-between gap-2">
        <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
          <span className="text-body-sm font-bold text-fg leading-tight">{item.label}</span>
          {!item.configured && (
            <span className="px-1.5 py-0.5 rounded bg-sunken border border-line-strong text-[10px] font-bold text-fg-tertiary leading-none">
              未配置
            </span>
          )}
        </div>
        <div className="font-mono text-[11px] tabular shrink-0">
          {!item.configured ? (
            <span className="text-fg-tertiary">—</span>
          ) : exhausted ? (
            <span className="font-bold text-danger">
              已用完 {item.used}/{item.limit}
            </span>
          ) : (
            <span className="text-fg-secondary">
              <strong className="text-fg">{item.used}</strong> / {item.limit}
              <span className="text-fg-tertiary"> · 剩 {item.remaining}</span>
            </span>
          )}
        </div>
      </div>

      <div
        role="progressbar"
        aria-label={item.label}
        aria-valuemin={0}
        aria-valuemax={item.limit}
        aria-valuenow={item.used}
        className={`h-2.5 w-full rounded-full bg-sunken overflow-hidden ${
          item.configured ? 'border border-line-hard' : 'border border-dashed border-line-strong'
        }`}
      >
        <div
          className={`h-full rounded-full transition-[width] duration-500 ease-out ${fillClass}`}
          style={{ width: `${item.configured ? pct : 0}%` }}
        />
      </div>

      <p className="text-[11px] text-fg-tertiary leading-tight">{item.description}</p>
    </div>
  )
}
