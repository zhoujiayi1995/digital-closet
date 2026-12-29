import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { motion } from 'framer-motion'
import { Camera, Check, Layers, Shirt, Shuffle, Sparkles } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { dictApi, meApi, wearApi } from '../../api'
import { DAILY_SUGGESTIONS_QUERY_KEY } from '../../hooks/useDailySuggestions'
import { useMe } from '../../hooks/useMe'
import { usePickerItems } from '../../hooks/usePickerItems'
import { useClosetDay } from '../../hooks/useClosetDay'
import { extractApiError } from '../../lib/apiError'
import {
  buildInlineEnableAiPatch,
  describeCloudAiSummary,
  hasAnyCloudAi,
  hasCloudCutout,
  hasCloudUploadAi,
  type AiCapabilities,
} from '../../lib/uploadConsent'
import { useUploadStore } from '../../stores/uploadStore'
import { AiSpinner } from '../ui/AiLoading'
import { ItemThumb } from '../ui/primitives'
import { WearLogEditorSheet, type WearLogEditorDraft } from '../wear/WearLogEditorSheet'
import { randomStarterLook, resolveStarterLook, type StarterProgress } from '../../lib/starterKit'

export function StarterGuide({ progress, onUpload, onRecorded, showRecordedLook = true, pending = 0 }: {
  progress: StarterProgress
  onUpload: () => void
  onRecorded?: (message: string) => Promise<void> | void
  showRecordedLook?: boolean
  pending?: number
}) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { data: me, refetch } = useMe()
  const caps = useQuery<AiCapabilities>({ queryKey: ['ai-capabilities'], queryFn: dictApi.aiCapabilities }).data
  const aiPromptDismissed = useUploadStore((s) => s.aiPromptDismissed)
  const aiEnabledInGuide = useUploadStore((s) => s.aiEnabledInGuide)
  const patchUploadStore = useUploadStore((s) => s.patch)
  const from = useLocation().pathname
  const today = useClosetDay()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [enablingAi, setEnablingAi] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [pickedIds, setPickedIds] = useState<string[] | null>(null)
  const [adjustDraft, setAdjustDraft] = useState<WearLogEditorDraft | null>(null)
  const { phase, total, missing, target, combinations, hasDress } = progress
  const showAiOptIn = Boolean(
    me &&
    !me.settings.ai_enabled &&
    hasAnyCloudAi(caps) &&
    me.settings.upload_cloud_mode !== 'never' &&
    !aiPromptDismissed,
  )
  const showAiEnabledBadge = Boolean(me?.settings.ai_enabled && aiEnabledInGuide)
  const swap = !pending && combinations > 1
  const preview = !pending && (phase === 'wear' || (phase === 'grow' && (swap || showRecordedLook)))
  const pool = usePickerItems(preview)
  const poolItems = pool.data?.items ?? []
  const look = resolveStarterLook(poolItems, pickedIds)
  const shuffleLook = () => {
    const next = randomStarterLook(poolItems, look.map((item) => item.id))
    setPickedIds(next.length ? next.map((item) => item.id) : null)
  }
  const mix = () => navigate('/styling', { state: { guideFrom: from } })
  const adjust = () => {
    setAdjustDraft({
      mode: 'customize',
      wornDate: today,
      logType: 'actual',
      initialItems: look,
    })
  }

  async function record() {
    if (!look.length || saving) return
    setSaving(true)
    setError('')
    try {
      await wearApi.create({ worn_date: today, log_type: 'actual', item_ids: look.map((item) => item.id) })
      setPickedIds(null)
    } catch (err) {
      setError(extractApiError(err, '记录失败，请重试'))
    } finally {
      setSaving(false)
    }
  }

  async function finish(goHome = false) {
    if (saving) return
    setSaving(true)
    setError('')
    try {
      await meApi.patchProfile({ onboarding_completed: true })
      await refetch()
      if (goHome && from !== '/') navigate('/')
    } catch {
      setError('引导设置未保存，请重试')
    } finally {
      setSaving(false)
    }
  }

  async function enableCloudAi() {
    if (enablingAi) return
    setEnablingAi(true)
    setError('')
    try {
      await meApi.patchSettings(buildInlineEnableAiPatch(caps))
      patchUploadStore({ aiEnabledInGuide: true })
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['me'] }),
        qc.invalidateQueries({ queryKey: ['ai-quota'] }),
        qc.invalidateQueries({ queryKey: DAILY_SUGGESTIONS_QUERY_KEY }),
      ])
    } catch (err) {
      setError(extractApiError(err, '云端 AI 开启失败，请重试'))
    } finally {
      setEnablingAi(false)
    }
  }

  const steps = [
    {
      id: 'collect', label: '录入', icon: Camera,
      title: pending ? '给照片选个部位' : total ? '再添' + missing : '拍下今天穿的这一身',
      hint: pending ? '选好部位就能试搭，其他信息以后再填。' : total
        ? '上装配下装，或一件连体装，就可以开始试搭。'
        : '每件单独拍一张，选照片时可多选。',
      action: pending ? '去归类' : total ? '添加单品' : '拍照或选照片',
      run: pending ? () => navigate('/wardrobe') : onUpload,
    },
    {
      id: 'wear', label: '试搭', icon: Shirt,
      title: '第一套齐了，今天穿这套吗？',
      hint: '确认后会记入今天的穿搭日历。',
      action: '就穿这套', run: record,
    },
    {
      id: 'grow', label: '换搭', icon: swap ? Shuffle : Camera,
      title: swap ? '试试新组合' : '第一套穿搭已记录',
      hint: swap
        ? '已有 ' + combinations + ' 种基础组合，再加 ' + (target - total) + ' 件开启每日穿搭推荐。'
        : (hasDress ? '再添一件连体装，或一套上装和下装' : '再添一件上装或下装') + '，就能换着搭。',
      action: swap ? '换一套看看' : '继续添加',
      run: swap ? shuffleLook : onUpload,
    },
    {
      id: 'explore', label: '推荐', icon: Layers,
      title: '衣橱就绪，开启今日推荐',
      hint: '已录入 ' + total + ' 件。完成入门后，首页每天会按天气和场合为你挑好穿搭。',
      action: '开启今日推荐', run: () => finish(true),
    },
  ]
  const stepIndex = steps.findIndex((s) => s.id === (pending ? 'collect' : phase))
  const step = steps[stepIndex]
  if (collapsed && phase === 'grow') {
    return <button className="btn-ghost w-full" onClick={() => setCollapsed(false)}>继续衣橱入门 · 已录入 {total} / {target} 件</button>
  }

  return (
    <section aria-label="衣橱新手引导" className="sticker-card p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-caption font-bold tabular">衣橱入门　{stepIndex + 1} / 4</span>
        <button type="button" className="btn-text text-caption" disabled={saving} onClick={() => void finish()}>
          {phase === 'explore' ? '完成引导' : '跳过引导'}
        </button>
      </div>
      <ol className="grid grid-cols-4 gap-2">
        {steps.map((s, i) => (
          <li key={s.id} aria-current={i === stepIndex ? 'step' : undefined}
            className={`space-y-1.5 text-caption ${i === stepIndex ? 'font-bold' : 'text-fg-secondary'}`}>
            <div className="h-1.5 rounded-full bg-sunken overflow-hidden">
              {i <= stepIndex && <motion.div initial={{ scaleX: 0 }} animate={{ scaleX: 1 }}
                className="h-full bg-accent origin-left border border-line-hard rounded-full" />}
            </div>
            <span className="flex gap-1 items-center">{i < stepIndex ? <Check size={13} /> : <s.icon size={13} />}{s.label}</span>
          </li>
        ))}
      </ol>
      <motion.div key={phase} initial={{ opacity: 0 }} animate={{ opacity: 1 }} aria-live="polite">
        {!total && !pending && <FirstOutfitExample />}
        <h2 className="display-title text-h2">{step.title}</h2>
        <p className="text-body-sm text-fg-secondary mt-1.5">{step.hint}</p>
        {!pending && phase === 'collect' && (
          <p className="text-micro text-fg-tertiary mt-1.5">
            拍摄建议：纯色背景平铺、光线均匀、避开褶皱，{hasCloudCutout(caps) ? '抠图更干净' : '衣橱更清爽'}。
          </p>
        )}
      </motion.div>
      {preview && (
        <div className="flex items-center justify-center gap-3 py-3 rounded-xl bg-sunken" aria-live="polite">
          {pool.isError ? <button className="btn-text" onClick={() => void pool.refetch()}>预览加载失败，重试</button>
            : look.length ? look.map((item) => (
              <motion.div key={item.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} className={showRecordedLook ? 'w-24 text-center' : 'w-16 text-center'}>
                <ItemThumb src={item.image_urls?.thumb} alt={item.name} className="aspect-square" flat />
                <div className="text-caption truncate mt-1">{item.name}</div>
              </motion.div>
            )) : <span className="text-caption">{pool.isFetching ? '正在准备预览…' : '请调整单品后再试'}</span>}
        </div>
      )}
      <button type="button" className="btn-primary w-full min-h-[46px]"
        disabled={saving || (preview && (phase === 'wear' || swap) && (!look.length || pool.isFetching))}
        onClick={() => void step.run()}>
        <step.icon size={17} />{saving ? '保存中…' : step.action}
      </button>
      {!pending && phase === 'wear' && (
        <div className="flex justify-around text-caption">
          <button className="btn-text" onClick={adjust}>调整单品</button>
          {swap && <button type="button" className="btn-text" onClick={shuffleLook}>换一套</button>}
          {total >= target && <button type="button" className="btn-text" onClick={() => void finish(true)}>开启今日推荐</button>}
        </div>
      )}
      {!pending && phase === 'grow' && (
        <div className="flex justify-around text-caption">
          {swap && <button className="btn-text" onClick={onUpload}>继续添加</button>}
          <button className="btn-text" onClick={mix}>快速试搭</button>
          <button className="btn-text" onClick={() => setCollapsed(true)}>稍后再说</button>
        </div>
      )}
      {!pending && phase === 'explore' && (
        <div className="flex justify-around text-caption">
          <button className="btn-text" onClick={mix}>去灵感试搭</button>
        </div>
      )}
      {showAiOptIn && (
        <div className="rounded-xl bg-sunken border border-accent-violet/45 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-caption font-bold text-fg">
              <Sparkles size={14} strokeWidth={2.2} className="text-accent-violet shrink-0" aria-hidden />
              开启云端 AI
              <span className="sticker-badge sticker-badge-violet">推荐</span>
            </span>
            <button
              type="button"
              className="text-caption text-fg-tertiary hover:text-fg"
              disabled={enablingAi}
              onClick={() => patchUploadStore({ aiPromptDismissed: true })}
            >
              暂时不用
            </button>
          </div>
          <p className="text-caption text-fg-secondary leading-relaxed">
            {describeCloudAiSummary(caps)}
          </p>
          <button
            type="button"
            data-tone="violet"
            className="btn-ghost w-full min-h-[38px] text-caption"
            disabled={enablingAi || saving}
            onClick={() => void enableCloudAi()}
          >
            {enablingAi ? <AiSpinner size={13} /> : <Sparkles size={14} strokeWidth={2.2} className="text-accent-violet" />}
            {enablingAi ? '正在开启…' : '一键开启云端 AI'}
          </button>
        </div>
      )}
      {showAiEnabledBadge && (
        <div
          role="status"
          className="rounded-xl bg-sunken border border-accent-violet/45 px-3 py-2 flex items-center gap-2 text-caption text-fg-secondary"
        >
          <Sparkles size={14} strokeWidth={2.2} className="text-accent-violet shrink-0" aria-hidden />
          <span>
            <strong className="text-fg">已开启云端 AI</strong> ·{' '}
            {hasCloudUploadAi(caps) ? '上传将自动抠图并识别品类' : '已解锁 AI 衣橱顾问'}
          </span>
        </div>
      )}
      {error && <p role="alert" className="text-danger text-caption">{error}</p>}
      <WearLogEditorSheet
        draft={adjustDraft}
        onClose={() => setAdjustDraft(null)}
        onSaved={async (msg) => {
          setPickedIds(null)
          await onRecorded?.(msg)
        }}
      />
    </section>
  )
}

// Show one photo per item, including the single-garment alternative.
function FirstOutfitExample() {
  return (
    <div className="flex items-center justify-evenly gap-1 py-5 mb-3 rounded-xl bg-sunken text-fg">
      {['上装', '下装', '连衣裙'].map((label, index) => (
        <div key={label} className="contents">
          {index > 0 && <span className="text-caption font-bold">{index === 1 ? '＋' : '或'}</span>}
          <div className={`w-[24%] max-w-[82px] p-1 pb-1.5 rounded-lg bg-elevated border-2 border-line-hard shadow-hard-sm text-center ${index === 1 ? 'rotate-3' : '-rotate-3'}`}>
            <svg viewBox="0 0 80 84" className="w-full mb-1 rounded-md" aria-hidden="true" stroke="#12141a" strokeWidth="2" strokeLinejoin="round">
              <rect width="80" height="84" fill={['#d9f4f7', '#ece4ff', '#fcdfdc'][index]} stroke="none" />
              {index === 0 ? (
                <g fill="#fffdf3">
                  <path d="M30 15Q40 22 50 15L60 19 74 34 62 45 57 40 58 69H22L23 40 18 45 6 34 20 19Z"/>
                  <path d="M30 15Q40 36 50 15M23 64H57M11 30L21 39M69 30L59 39" fill="none" strokeWidth="1.5"/>
                  <path d="M42 33H53V42L48 45 42 42Z" fill="#c8ff2e"/>
                </g>
              ) : index === 1 ? (
                <g fill="#809ade">
                  <path d="M23 9H57L64 75H44L40 34 36 75H16Z"/>
                  <path d="M23 16H57M31 16Q30 25 21 26M49 16Q50 25 59 26M40 16V30M17 70H36M44 70H63" fill="none" strokeWidth="1.5"/>
                </g>
              ) : (
                <g fill="#ff836e">
                  <path d="M29 8H35Q40 30 45 8H51Q50 19 56 25L50 36 67 73Q40 80 13 73L30 36 24 25Q30 19 29 8Z"/>
                  <path d="M30 36H50M36 41L30 70M44 41L50 70" fill="none" strokeWidth="1.5"/>
                </g>
              )}
            </svg>
            <span className="text-caption font-bold">{label}</span>
          </div>
        </div>
      ))}
    </div>
  )
}
