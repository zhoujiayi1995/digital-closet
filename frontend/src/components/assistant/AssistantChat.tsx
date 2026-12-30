import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { createPortal } from 'react-dom'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { motion, useReducedMotion } from 'framer-motion'
import {
  AlertCircle,
  BookOpen,
  Brain,
  Check,
  ChevronDown,
  History,
  ImagePlus,
  Palette,
  RefreshCw,
  Save,
  SendHorizontal,
  Shirt,
  Sparkles,
  Square,
  SquarePen,
  Wrench,
  X,
} from 'lucide-react'
import { assistantApi, dictApi, itemsApi, meApi, wearApi } from '../../api'
import { currentSession } from '../../api/client'
import { useClosetDay } from '../../hooks/useClosetDay'
import { useViewportMode } from '../../hooks/useViewportMode'
import { useMe } from '../../hooks/useMe'
import { useDailySuggestions } from '../../hooks/useDailySuggestions'
import { useCanvasStore } from '../../stores/canvasStore'
import type { AdvisorAttachment, AdvisorIntent } from '../../lib/advisorIntent'
import { extractApiError } from '../../lib/apiError'
import {
  computeHistoryOpenScrollTop,
  computeSendScrollTop,
  computeTurnSpacerHeight,
} from '../../lib/assistantScroll'
import { compressImage } from '../../lib/image'
import { resolveBackdropKey, type PlacedLayoutLayer } from '../../lib/outfitLayout'
import {
  DEFAULT_ASSISTANT_THINKING_DEPTH,
  THINKING_DEPTH_OPTIONS,
  resolveThinkingDepth,
  thinkingDepthOption,
  type ThinkingDepth,
} from '../../lib/thinkingDepth'
import { AiSpinner } from '../ui/AiLoading'
import { ItemThumb, Skeleton } from '../ui/primitives'
import { OutfitCollagePreview, type CollageItemLike } from '../outfit/OutfitCollagePreview'
import { AssistantMessageBody } from './AssistantMessageBody'
import { AssistantSessionsSheet, type AssistantSessionSummary } from './AssistantSessionsSheet'
import { FocusItemPicker, type PickerItemBrief } from './FocusItemPicker'
import { WardrobeNotesDrawer } from './WardrobeNotesDrawer'
import type { SheetDragProps } from '../ui/BottomSheet'

interface AttachmentBrief extends AdvisorAttachment {
  width?: number
  height?: number
}

interface SuggestedOutfitCard {
  index: number
  title: string
  reason: string
  occasions: string[]
  items: (CollageItemLike & { wear_count?: number })[]
  suggested_background?: string
  suggested_layers?: PlacedLayoutLayer[]
  adopted_outfit_id?: string | null
}

interface NoteProposalCard {
  index: number
  content: string
  status: 'pending' | 'accepted' | 'dismissed'
  accepted_note_id?: string | null
}

interface ToolTrace {
  name: string
  label: string
  state?: 'running' | 'done'
  ok?: boolean
}

interface ChatMessage {
  id: string
  clientKey?: string
  role: 'user' | 'assistant'
  content: string
  body?: import('../../lib/assistantBody').AdvisorBody | null
  focused_items?: { id: string; name: string; thumb_url?: string }[]
  attachment?: AttachmentBrief | null
  referenced_items?: (CollageItemLike & { wear_count?: number; status?: string })[]
  suggested_outfits?: SuggestedOutfitCard[]
  note_proposals?: NoteProposalCard[]
  tool_traces?: ToolTrace[]
  streaming?: boolean
  status_label?: string
}

const ATTACH_MAX_DIM = 1440

interface ActiveTurn {
  userKey: string
  aiKey: string
}

type PendingScroll =
  | { type: 'top' }
  | { type: 'send'; userKey: string; aiKey: string; smooth: boolean }
  | { type: 'history' }

type AdvisorPage = 'chat' | 'sessions' | 'notes'

interface AssistantChatProps {
  open: boolean
  intent: AdvisorIntent | null
  onIntentHandled: () => void
  onExpandedChange: (expanded: boolean) => void
  onClose: () => void
  drag: SheetDragProps
}

export default function AssistantChat({
  open,
  intent,
  onIntentHandled,
  onExpandedChange,
  onClose,
  drag,
}: AssistantChatProps) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { data: me } = useMe()
  const today = useClosetDay()
  const resetCanvas = useCanvasStore((s) => s.reset)
  const setCanvasMeta = useCanvasStore((s) => s.setMeta)
  const addCanvasLayer = useCanvasStore((s) => s.addLayer)

  const [sessionId, setSessionId] = useState<string | null>(null)
  const [sessionTitle, setSessionTitle] = useState('衣橱顾问')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [focusedItems, setFocusedItems] = useState<PickerItemBrief[]>([])
  const [attachment, setAttachment] = useState<AttachmentBrief | null>(null)
  const [uploadingPhoto, setUploadingPhoto] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const { isWide } = useViewportMode()
  const [page, setPage] = useState<AdvisorPage>('chat')
  const chatRef = useRef<HTMLDivElement>(null)
  const pageOpener = useRef<HTMLButtonElement | null>(null)
  const sessionsOpen = page === 'sessions'
  const notesOpen = page === 'notes'
  const showingPage = isWide && page !== 'chat'

  function openPage(next: 'sessions' | 'notes', trigger: HTMLButtonElement) {
    pageOpener.current = trigger
    setPage(next)
  }

  function returnToChat() {
    setPage('chat')
  }

  useLayoutEffect(() => {
    if (chatRef.current) chatRef.current.inert = showingPage
    if (page !== 'chat') return
    if (open && isWide) pageOpener.current?.focus({ preventScroll: true })
    pageOpener.current = null
  }, [page, open, isWide, showingPage])

  const [pickerOpen, setPickerOpen] = useState(false)
  const [thinkingMenuOpen, setThinkingMenuOpen] = useState(false)
  const [pendingThinkingDepth, setPendingThinkingDepth] = useState<ThinkingDepth | null>(null)
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null)
  const [savingOutfitKey, setSavingOutfitKey] = useState<string | null>(null)
  const [wearingOutfitKey, setWearingOutfitKey] = useState<string | null>(null)
  const [wornOutfitKeys, setWornOutfitKeys] = useState<string[]>([])
  const [noteBusyKey, setNoteBusyKey] = useState<string | null>(null)

  const reduceMotion = useReducedMotion()
  const [activeTurn, setActiveTurn] = useState<ActiveTurn | null>(null)

  const abortRef = useRef<AbortController | null>(null)
  const expectedReply = useRef<string | null>(null)
  const thinkingSyncSeq = useRef(0)
  const scrollRef = useRef<HTMLDivElement>(null)
  const spacerRef = useRef<HTMLDivElement>(null)
  const msgElsRef = useRef<Map<string, HTMLDivElement>>(new Map())
  const activeTurnRef = useRef<ActiveTurn | null>(null)
  const pendingScrollRef = useRef<PendingScroll | null>(null)
  const pendingSessionScrollRef = useRef<string | null>(null)
  const messagesCountRef = useRef(0)
  messagesCountRef.current = messages.length
  const fileRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const handledIntentRef = useRef<AdvisorIntent | null>(null)

  const setMsgEl = useCallback((key: string, el: HTMLDivElement | null) => {
    if (el) msgElsRef.current.set(key, el)
    else msgElsRef.current.delete(key)
  }, [])

  const syncActiveTurnSpacer = useCallback(() => {
    const spacer = spacerRef.current
    if (!spacer) return
    const turn = activeTurnRef.current
    const el = scrollRef.current
    if (!turn || !el || el.clientHeight <= 0) {
      if (spacer.style.height !== '0px') spacer.style.height = '0px'
      return
    }
    const userEl = msgElsRef.current.get(turn.userKey)
    const aiEl = msgElsRef.current.get(turn.aiKey)
    if (!userEl || !aiEl) {
      if (spacer.style.height !== '0px') spacer.style.height = '0px'
      return
    }
    const style = window.getComputedStyle(el)
    const topPadding = Number.parseFloat(style.paddingTop) || 0
    const bottomPadding = Number.parseFloat(style.paddingBottom) || 0
    const containerTop = el.getBoundingClientRect().top + el.clientTop
    const turnStart = userEl.getBoundingClientRect().top - containerTop + el.scrollTop
    const turnEnd = aiEl.getBoundingClientRect().bottom - containerTop + el.scrollTop
    const nextHeight = computeTurnSpacerHeight({
      viewportHeight: el.clientHeight,
      topPadding,
      bottomPadding,
      turnContentHeight: Math.max(0, turnEnd - turnStart),
    })
    const nextPx = `${nextHeight}px`
    if (spacer.style.height !== nextPx) spacer.style.height = nextPx
  }, [])

  const capsQ = useQuery({ queryKey: ['ai-capabilities'], queryFn: dictApi.aiCapabilities })
  const daily = useDailySuggestions({ enabled: true })
  const sessionsQ = useQuery({
    queryKey: ['assistant-sessions'],
    queryFn: () => assistantApi.listSessions(40),
  })
  const detailQ = useQuery({
    queryKey: ['assistant-session', sessionId],
    queryFn: () => assistantApi.getSession(sessionId!),
    enabled: Boolean(sessionId) && !sending,
  })

  const aiEnabled = Boolean(me?.settings?.ai_enabled)
  const assistantConfigured = Boolean(capsQ.data?.assistant_enabled)
  const visionEnabled = Boolean(aiEnabled && capsQ.data?.assistant_vision_enabled)
  const canSend = aiEnabled && assistantConfigured
  const savedThinkingDepth = resolveThinkingDepth(
    me?.settings?.assistant_thinking_depth,
    DEFAULT_ASSISTANT_THINKING_DEPTH,
  )
  const thinkingDepth = pendingThinkingDepth ?? savedThinkingDepth
  const activeDepthOption = thinkingDepthOption(thinkingDepth)

  useEffect(() => {
    thinkingSyncSeq.current += 1
    setPendingThinkingDepth(null)
  }, [me?.id])

  // Hydrate messages when switching to an existing session
  useEffect(() => {
    if (!sessionId || sending) return
    if (detailQ.data) {
      if (detailQ.data.session?.id && detailQ.data.session.id !== sessionId) return
      // A stale detail response must not overwrite a reply that just finished streaming.
      if (expectedReply.current && !detailQ.data.messages?.some((m: ChatMessage) => m.id === expectedReply.current)) return
      expectedReply.current = null
      const loaded = (detailQ.data.messages || []) as ChatMessage[]
      if (pendingSessionScrollRef.current === sessionId) {
        pendingSessionScrollRef.current = null
        pendingScrollRef.current = loaded.length ? { type: 'history' } : { type: 'top' }
      }
      setSessionTitle(detailQ.data.session?.title || '衣橱顾问')
      setMessages((prev) => {
        const keysById = new Map(prev.map((m) => [m.id, m.clientKey ?? m.id]))
        return loaded.map((m) => {
          const existingKey = keysById.get(m.id)
          return existingKey ? { ...m, clientKey: existingKey } : m
        })
      })
    }
  }, [sessionId, detailQ.data, sending])

  // Apply what the entry point asked for. An empty intent just reopens the chat as it was left.
  useEffect(() => {
    if (!intent || handledIntentRef.current === intent || Object.keys(intent).length === 0) return
    handledIntentRef.current = intent
    onIntentHandled()

    if (intent.openSessions) setPage('sessions')
    if (intent.session) openSession(intent.session, '衣橱顾问')
    if (!intent.item && !intent.prompt && !intent.attachment) return

    startNewChat()
    setInput(intent.prompt ?? '')
    setFocusedItems([])
    replaceAttachment(intent.attachment ?? null)
    if (!intent.item) return
    setSessionTitle('单品搭配咨询')
    itemsApi
      .get(intent.item)
      .then((it) => {
        if (handledIntentRef.current !== intent) return
        setFocusedItems([
          {
            id: it.id,
            name: it.name,
            thumb_url: it.image_urls?.thumb,
            slot: it.category?.slot,
          },
        ])
        if (!intent.prompt) {
          setInput(`这件「${it.name}」结合我衣柜里现有的衣服，有哪些好看的搭法？`)
        }
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent])

  // Reset navigation and dismiss portalled overlays when the advisor closes.
  useEffect(() => {
    if (open) return
    returnToChat()
    setPickerOpen(false)
    setThinkingMenuOpen(false)
    setLightboxUrl(null)
  }, [open])

  // Escape closes non-BottomSheet overlays and the advisor itself (stacked BottomSheets handle their own Escape).
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return
      if (lightboxUrl) setLightboxUrl(null)
      else if (thinkingMenuOpen) setThinkingMenuOpen(false)
      else if (pickerOpen) setPickerOpen(false)
      else if (page === 'chat') onClose()
      else if (isWide) returnToChat()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, lightboxUrl, thinkingMenuOpen, pickerOpen, page, isWide, onClose])

  // Keep the live turn's trailing spacer synced and execute only explicit scroll intents
  // (new chat, sending a prompt, or first load of a history session). Answer updates,
  // post-stream refetches, and card actions leave scrollTop untouched so replies expand naturally below.
  useLayoutEffect(() => {
    syncActiveTurnSpacer()
    const intentToRun = pendingScrollRef.current
    if (!intentToRun) return
    pendingScrollRef.current = null

    const el = scrollRef.current
    if (!el) return

    if (intentToRun.type === 'top') {
      el.scrollTop = 0
      return
    }

    const style = window.getComputedStyle(el)
    const topPadding = Number.parseFloat(style.paddingTop) || 0
    const bottomPadding = Number.parseFloat(style.paddingBottom) || 0
    const containerTop = el.getBoundingClientRect().top + el.clientTop

    if (intentToRun.type === 'send') {
      const userEl = msgElsRef.current.get(intentToRun.userKey)
      const aiEl = msgElsRef.current.get(intentToRun.aiKey)
      const target =
        userEl && aiEl
          ? computeSendScrollTop({
              scrollHeight: el.scrollHeight,
              viewportHeight: el.clientHeight,
              topPadding,
              bottomPadding,
              turnStart: userEl.getBoundingClientRect().top - containerTop + el.scrollTop,
              turnEnd: aiEl.getBoundingClientRect().bottom - containerTop + el.scrollTop,
            })
          : Math.max(0, el.scrollHeight - el.clientHeight)
      if (intentToRun.smooth && !reduceMotion && typeof el.scrollTo === 'function') {
        el.scrollTo({ top: target, behavior: 'smooth' })
      } else {
        el.scrollTop = target
      }
      return
    }

    const lastMsg = messages[messages.length - 1]
    let lastAssistantTop: number | null = null
    let lastUserTop: number | null = null
    if (lastMsg?.role === 'assistant') {
      const aiEl = msgElsRef.current.get(lastMsg.clientKey ?? lastMsg.id)
      if (aiEl) {
        lastAssistantTop = aiEl.getBoundingClientRect().top - containerTop + el.scrollTop
        const prevMsg = messages[messages.length - 2]
        if (prevMsg?.role === 'user') {
          const userEl = msgElsRef.current.get(prevMsg.clientKey ?? prevMsg.id)
          if (userEl) {
            lastUserTop = userEl.getBoundingClientRect().top - containerTop + el.scrollTop
          }
        }
      }
    }
    el.scrollTop = computeHistoryOpenScrollTop({
      scrollHeight: el.scrollHeight,
      viewportHeight: el.clientHeight,
      topPadding,
      lastAssistantTop,
      lastUserTop,
    })
  }, [messages, reduceMotion, syncActiveTurnSpacer])

  useEffect(() => {
    syncActiveTurnSpacer()
    if (!activeTurn || typeof ResizeObserver === 'undefined') return
    const el = scrollRef.current
    if (!el) return
    const observer = new ResizeObserver(() => {
      syncActiveTurnSpacer()
    })
    observer.observe(el)
    const userEl = msgElsRef.current.get(activeTurn.userKey)
    const aiEl = msgElsRef.current.get(activeTurn.aiKey)
    if (userEl) observer.observe(userEl)
    if (aiEl) observer.observe(aiEl)
    return () => observer.disconnect()
  }, [activeTurn, syncActiveTurnSpacer])

  const hasComposerAttachments = focusedItems.length > 0 || Boolean(attachment) || uploadingPhoto

  // Auto-grow full-width composer textarea cleanly without native scrollbar artifacts
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    const minH = hasComposerAttachments ? 32 : 36
    if (!input) {
      el.style.height = `${minH}px`
      el.style.overflowY = 'hidden'
      return
    }
    el.style.height = '0px'
    const fullHeight = el.scrollHeight
    el.style.height = `${Math.max(minH, Math.min(fullHeight, 120))}px`
    el.style.overflowY = fullHeight > 120 ? 'auto' : 'hidden'
  }, [input, hasComposerAttachments])

  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(''), 3000)
    return () => window.clearTimeout(t)
  }, [notice])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      abortRef.current = null
    }
  }, [])

  const sessions = (sessionsQ.data?.items || []) as AssistantSessionSummary[]
  const canStartNewChat = Boolean(sessionId || messages.length > 0 || sending)

  function startNewChat() {
    abortRef.current?.abort()
    abortRef.current = null
    expectedReply.current = null
    activeTurnRef.current = null
    setActiveTurn(null)
    pendingSessionScrollRef.current = null
    pendingScrollRef.current = { type: 'top' }
    setSending(false)
    setSessionId(null)
    setSessionTitle('新对话')
    setMessages([])
    setError('')
    returnToChat()
  }

  function openSession(id: string, title: string) {
    abortRef.current?.abort()
    abortRef.current = null
    expectedReply.current = null
    activeTurnRef.current = null
    setActiveTurn(null)
    setSending(false)
    if (id !== sessionId) {
      pendingSessionScrollRef.current = id
      pendingScrollRef.current = { type: 'top' }
      setMessages([])
    }
    setSessionId(id)
    setSessionTitle(title)
    setError('')
    returnToChat()
  }

  function replaceAttachment(next: AttachmentBrief | null) {
    if (attachment && attachment.image_id !== next?.image_id) {
      // The server also expires abandoned drafts if the client disconnects.
      void assistantApi.discardAttachment(attachment.image_id).catch(() => {})
    }
    setAttachment(next)
  }

  async function handlePickPhoto(file: File | null) {
    if (!file) return
    setUploadingPhoto(true)
    setError('')
    try {
      const isCurrent = currentSession()
      const small = await compressImage(file, ATTACH_MAX_DIM).catch(() => file)
      if (!isCurrent()) return
      const uploaded = (await assistantApi.uploadAttachment(small)) as AttachmentBrief
      replaceAttachment(uploaded)
    } catch (err) {
      setError(extractApiError(err, '参考图上传失败，请重试'))
    } finally {
      setUploadingPhoto(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  function handleSelectThinkingDepth(raw: string) {
    const next = resolveThinkingDepth(raw, thinkingDepth)
    if (next === thinkingDepth) return
    setPendingThinkingDepth(next)
    const seq = ++thinkingSyncSeq.current
    const stillCurrent = currentSession()
    void meApi
      .patchSettings({ assistant_thinking_depth: next })
      .then(() => {
        if (!stillCurrent() || thinkingSyncSeq.current !== seq) return
        let updatedCache = false
        qc.setQueryData(['me'], (prev: Record<string, any> | undefined) => {
          if (!prev) return prev
          updatedCache = true
          return {
            ...prev,
            settings: {
              ...(prev.settings || {}),
              assistant_thinking_depth: next,
            },
          }
        })
        if (updatedCache) setPendingThinkingDepth(null)
      })
      .catch(() => {
        // Keep the user's chosen depth locally for the next turn without blocking chat.
      })
  }

  async function sendPrompt(overrideText?: string) {
    if (sending || abortRef.current) return
    const text = (overrideText !== undefined ? overrideText : input).trim()
    if (!text && !attachment) return
    if (!canSend) {
      setError(!aiEnabled ? '已关闭云端 AI，请先在「我的」中开启' : '服务端尚未配置 AI 顾问模型密钥')
      return
    }

    setError('')
    setThinkingMenuOpen(false)
    setSending(true)
    const controller = new AbortController()
    abortRef.current = controller
    const sameAccount = currentSession()
    const ownsRequest = () => abortRef.current === controller && sameAccount()

    const currentFocus = [...focusedItems]
    const currentAtt = attachment
    const promptContent = text || '请结合我的衣橱看看这张图，可以怎么搭或值不值得入手？'

    // Clear composer immediately for snappy feel
    if (overrideText === undefined) setInput('')
    setFocusedItems([])
    setAttachment(null)

    let targetSessionId = sessionId
    try {
      if (!targetSessionId) {
        const created = await assistantApi.createSession()
        if (!ownsRequest()) return
        controller.signal.throwIfAborted()
        targetSessionId = created.id
        setSessionId(created.id)
      }
      await qc.cancelQueries({ queryKey: ['assistant-session', targetSessionId] })
      if (!ownsRequest()) return
      controller.signal.throwIfAborted()
    } catch (err) {
      if (!ownsRequest()) return
      abortRef.current = null
      if (!controller.signal.aborted) setError(extractApiError(err, '创建对话失败'))
      setInput(text)
      setFocusedItems(currentFocus)
      setAttachment(currentAtt)
      setSending(false)
      return
    }

    const tempUserId = `temp-u-${Date.now()}`
    const tempAiId = `temp-a-${Date.now()}`
    const optimisticUser: ChatMessage = {
      id: tempUserId,
      clientKey: tempUserId,
      role: 'user',
      content: promptContent,
      focused_items: currentFocus.map((f) => ({ id: f.id, name: f.name, thumb_url: f.thumb_url })),
      attachment: currentAtt,
    }
    const optimisticAi: ChatMessage = {
      id: tempAiId,
      clientKey: tempAiId,
      role: 'assistant',
      content: '',
      tool_traces: [],
      referenced_items: [],
      suggested_outfits: [],
      note_proposals: [],
      streaming: true,
      status_label: '正在连接衣橱顾问...',
    }
    const hadPreviousMessages = messagesCountRef.current > 0
    const nextTurn: ActiveTurn = { userKey: tempUserId, aiKey: tempAiId }
    activeTurnRef.current = nextTurn
    setActiveTurn(nextTurn)
    pendingSessionScrollRef.current = null
    pendingScrollRef.current = {
      type: 'send',
      userKey: tempUserId,
      aiKey: tempAiId,
      smooth: hadPreviousMessages,
    }
    setMessages((prev) => [...prev, optimisticUser, optimisticAi])

    let hadError = false
    try {
      await assistantApi.streamMessage(
        targetSessionId!,
        {
          content: promptContent,
          focused_item_ids: currentFocus.map((f) => f.id),
          attachment_image_id: currentAtt?.image_id || null,
          thinking_depth: thinkingDepth,
        },
        {
          onStatus: (d) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === tempAiId ? { ...m, status_label: d.label || '思考中...' } : m)),
            )
          },
          onTool: (d) => {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== tempAiId) return m
                const traces = [...(m.tool_traces || [])]
                const existingIdx = traces.findIndex((t) => t.name === d.name && t.state === 'running')
                if (d.state === 'done' && existingIdx >= 0) {
                  traces[existingIdx] = { name: d.name, label: d.label, state: 'done', ok: true }
                } else {
                  traces.push({ name: d.name, label: d.label, state: d.state, ok: true })
                }
                return { ...m, status_label: d.label, tool_traces: traces }
              }),
            )
          },
          onDelta: (d) => {
            if (!d.text) return
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAiId
                  ? { ...m, content: m.content + d.text, status_label: undefined }
                  : m,
              ),
            )
          },
          onCards: (d) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAiId
                  ? {
                      ...m,
                      content: d.clean_content !== undefined ? d.clean_content : m.content,
                      body: d.body ?? m.body,
                      referenced_items: d.referenced_items || [],
                      suggested_outfits: d.suggested_outfits || [],
                      note_proposals: d.note_proposals || [],
                      tool_traces: d.tool_traces || m.tool_traces,
                    }
                  : m,
              ),
            )
          },
          onDone: (d) => {
            expectedReply.current = d.assistant_message_id
            setSessionTitle(d.session_title || sessionTitle)
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id === tempUserId) return { ...m, id: d.user_message_id }
                if (m.id === tempAiId) return { ...m, id: d.assistant_message_id, streaming: false, status_label: undefined }
                return m
              }),
            )
            void qc.invalidateQueries({ queryKey: ['assistant-sessions'] })
            void qc.invalidateQueries({ queryKey: ['assistant-session', targetSessionId] })
          },
          onError: (d) => {
            hadError = true
            setError(d.message || '回答生成失败，请重试')
            activeTurnRef.current = null
            setActiveTurn(null)
            setMessages((prev) => prev.filter((m) => m.id !== tempAiId))
          },
        },
        controller.signal,
      )
    } catch (err: unknown) {
      if (!ownsRequest()) return
      if ((err as { name?: string })?.name === 'AbortError') {
        setMessages((prev) =>
          prev.map((m) => (m.id === tempAiId ? { ...m, streaming: false, status_label: undefined } : m)),
        )
      } else if (!hadError) {
        setError(extractApiError(err, '连接中断，请重试'))
        activeTurnRef.current = null
        setActiveTurn(null)
        setMessages((prev) => prev.filter((m) => m.id !== tempAiId))
      }
    } finally {
      if (ownsRequest()) {
        abortRef.current = null
        setSending(false)
        setMessages((prev) =>
          prev.map((m) => (m.id === tempAiId ? { ...m, streaming: false, status_label: undefined } : m)),
        )
      }
    }
  }

  function pushOutfitToCanvas(o: SuggestedOutfitCard) {
    resetCanvas()
    setCanvasMeta({
      name: o.title,
      occasions: o.occasions || [],
      background: resolveBackdropKey(o.suggested_background),
    })
    const itemMap = new Map(o.items.map((it) => [it.id, it]))
    ;(o.suggested_layers || []).forEach((layer, idx) => {
      const it = itemMap.get(layer.item_id)
      if (!it) return
      addCanvasLayer({
        clientId: `${it.id}-${idx}`,
        item_id: it.id,
        name: it.name,
        slot: it.slot || it.category?.slot,
        naturalWidth: it.image_dimensions?.w,
        naturalHeight: it.image_dimensions?.h,
        image: it.image_urls?.medium || it.image_urls?.thumb || it.thumb_url || undefined,
        z_index: layer.z_index,
        pos_x: layer.pos_x,
        pos_y: layer.pos_y,
        width: layer.width,
        height: layer.height,
        rotation: layer.rotation,
        flip_h: layer.flip_h,
      })
    })
    navigate('/canvas')
  }

  async function saveSuggestedOutfit(messageId: string, outfit: SuggestedOutfitCard) {
    const key = `${messageId}:${outfit.index}`
    setSavingOutfitKey(key)
    try {
      const created = (await assistantApi.adoptOutfit(messageId, outfit.index, {
        action: 'save',
        name: outfit.title,
      })) as { id: string }
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== messageId) return m
          return {
            ...m,
            suggested_outfits: (m.suggested_outfits || []).map((o) =>
              o.index === outfit.index ? { ...o, adopted_outfit_id: created.id } : o,
            ),
          }
        }),
      )
      setNotice(`已保存搭配「${outfit.title}」`)
      void qc.invalidateQueries({ queryKey: ['outfits'] })
      void qc.invalidateQueries({ queryKey: ['wear-suggestions'] })
    } catch (err) {
      setError(extractApiError(err, '保存搭配失败'))
    } finally {
      setSavingOutfitKey(null)
    }
  }

  async function wearSuggestedOutfit(messageId: string, outfit: SuggestedOutfitCard) {
    const key = `${messageId}:${outfit.index}`
    if (wearingOutfitKey || wornOutfitKeys.includes(key)) return
    setWearingOutfitKey(key)
    setError('')
    try {
      await wearApi.create({
        worn_date: today,
        log_type: 'actual',
        item_ids: outfit.items.map((item) => item.id),
        occasions: outfit.occasions || [],
        matching_outfit_id: outfit.adopted_outfit_id ?? undefined,
      })
      setWornOutfitKeys((prev) => (prev.includes(key) ? prev : [...prev, key]))
      setNotice(`已记入今日穿搭「${outfit.title}」`)
    } catch (err) {
      setError(extractApiError(err, '记录今日穿搭失败'))
    } finally {
      setWearingOutfitKey(null)
    }
  }

  async function acceptProposal(
    messageId: string,
    proposal: NoteProposalCard,
    overrides?: { content?: string },
  ) {
    const key = `${messageId}:${proposal.index}`
    setNoteBusyKey(key)
    try {
      const res = await assistantApi.acceptNote(messageId, proposal.index, overrides)
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== messageId) return m
          return {
            ...m,
            note_proposals: (m.note_proposals || []).map((p) =>
              p.index === proposal.index ? res.proposal : p,
            ),
          }
        }),
      )
      setNotice('已记入个人穿搭笔记')
      void qc.invalidateQueries({ queryKey: ['wardrobe-notes'] })
    } catch (err) {
      setError(extractApiError(err, '记入笔记失败'))
    } finally {
      setNoteBusyKey(null)
    }
  }

  async function dismissProposal(messageId: string, proposal: NoteProposalCard) {
    const key = `${messageId}:${proposal.index}`
    setNoteBusyKey(key)
    try {
      await assistantApi.dismissNote(messageId, proposal.index)
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== messageId) return m
          return {
            ...m,
            note_proposals: (m.note_proposals || []).map((p) =>
              p.index === proposal.index ? { ...p, status: 'dismissed' } : p,
            ),
          }
        }),
      )
    } catch (err) {
      setError(extractApiError(err, '操作失败'))
    } finally {
      setNoteBusyKey(null)
    }
  }

  async function submitRename(id: string, next: string) {
    await assistantApi.renameSession(id, next)
    if (sessionId === id) setSessionTitle(next)
    await qc.invalidateQueries({ queryKey: ['assistant-sessions'] })
  }

  async function confirmDeleteSession(id: string) {
    try {
      await assistantApi.deleteSession(id)
      if (sessionId === id) startNewChat()
      await qc.invalidateQueries({ queryKey: ['assistant-sessions'] })
      setNotice('已删除对话及关联参考图')
    } catch (err) {
      setError(extractApiError(err, '删除会话失败'))
    }
  }

  async function handleRefreshDaily() {
    if (daily.isRefreshing || daily.isLoading || !canSend) return
    setError('')
    try {
      await daily.refresh()
    } catch (err) {
      setError(extractApiError(err, '暂时无法换一批，请稍后重试'))
    }
  }

  // Keep the chat mounted and measurable while the drawer shows a different page.
  const chat = (
    <div
      ref={chatRef}
      aria-hidden={showingPage || undefined}
      className={`flex-1 min-h-0 flex flex-col ${showingPage ? 'absolute inset-0 opacity-0' : ''}`}
    >
      {/* 一体化电光紫顾问顶帽：含拖拽手柄、标题兼历史切换器与统一操作栏 */}
      <motion.header
        {...drag}
        className="advisor-sheet-header px-3 pt-2 md:pt-3 pb-2.5 border-b-2 border-line-hard shrink-0 touch-none select-none"
      >
        <div className="flex md:hidden justify-center pb-2 cursor-grab active:cursor-grabbing" aria-hidden="true">
          <span className="advisor-sheet-handle w-10 h-1 rounded-full" />
        </div>

        <div className="flex items-center justify-between gap-2">
          <h1 className="m-0 flex-1 min-w-0 flex items-center">
            <button
              type="button"
              className="advisor-session-trigger group flex items-center gap-2 w-full min-w-0 rounded-[10px] px-1.5 py-0.5 -ml-1.5 text-left"
              aria-label={`历史对话，当前：${sessionTitle}`}
              aria-haspopup={isWide ? undefined : 'dialog'}
              aria-expanded={sessionsOpen}
              title={sessionTitle}
              onClick={(event) => openPage('sessions', event.currentTarget)}
            >
              <span
                className={`advisor-header-stamp w-8 h-8 rounded-[9px] flex items-center justify-center shrink-0 ${
                  sending ? 'advisor-header-stamp-live' : ''
                }`}
                aria-hidden="true"
              >
                <Sparkles size={15} strokeWidth={2.3} />
              </span>
              <span className="flex-1 min-w-0 flex flex-col">
                <span className="flex items-center gap-1 min-w-0">
                  <span className="display-title text-[15px] leading-[1.2] text-fg truncate">
                    {sessionTitle}
                  </span>
                  <ChevronDown
                    size={13}
                    strokeWidth={2.4}
                    aria-hidden="true"
                    className={`shrink-0 text-fg-tertiary group-hover:text-fg transition-transform duration-200 ${
                      sessionsOpen ? 'rotate-180 text-accent-violet' : ''
                    }`}
                  />
                </span>
                <span className="inline-flex items-center gap-1 font-mono text-[10px] leading-[1.2] text-fg-tertiary mt-0.5">
                  <History size={10} strokeWidth={2.3} className="shrink-0" aria-hidden="true" />
                  <span className="truncate">历史对话</span>
                </span>
              </span>
            </button>
          </h1>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              aria-label="个人穿搭笔记"
              aria-haspopup={isWide ? undefined : 'dialog'}
              aria-expanded={notesOpen}
              onClick={(event) => openPage('notes', event.currentTarget)}
              className="advisor-header-btn advisor-header-notes inline-flex items-center gap-1.5 h-[36px] px-2.5 text-[12px] font-bold"
            >
              <BookOpen size={14} strokeWidth={2.2} className="text-accent-violet shrink-0" aria-hidden="true" />
              <span className="max-[339px]:hidden leading-none">笔记</span>
            </button>
            <button
              type="button"
              disabled={!canStartNewChat}
              className="advisor-header-btn w-[36px] h-[36px] shrink-0"
              aria-label="新对话"
              title={canStartNewChat ? '新建对话' : '当前已是新对话'}
              onClick={startNewChat}
            >
              <SquarePen size={15} strokeWidth={2.1} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="advisor-header-btn w-[36px] h-[36px] shrink-0"
              aria-label="关闭顾问"
              onClick={onClose}
            >
              <X size={16} strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
        </div>
      </motion.header>

      {/* 通知与状态条 */}
      {notice && (
        <div
          role="status"
          className="mx-3 mt-2 px-3 py-2 rounded-xl bg-accent text-[#0b0c0f] border-2 border-[#0b0c0f] shadow-hard-sm text-caption font-bold shrink-0"
        >
          {notice}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="mx-3 mt-2 px-3 py-2 rounded-xl border border-danger bg-danger/10 text-danger text-caption font-bold flex items-center justify-between gap-2 shrink-0"
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <AlertCircle size={14} className="shrink-0" />
            <span className="truncate">{error}</span>
          </span>
          <button type="button" onClick={() => setError('')} aria-label="关闭提示">
            <X size={14} />
          </button>
        </div>
      )}

      {/* 消息滚动区 */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain no-scrollbar px-3.5 py-4 space-y-4">
        {!canSend && (
          <div className="sticker-card p-4 border-accent-violet space-y-2.5">
            <div className="flex items-center gap-2">
              <Sparkles size={16} className="text-accent-violet shrink-0" />
              <h2 className="display-title text-h3">
                {!aiEnabled ? '已关闭云端 AI' : '尚未配置 AI 顾问模型'}
              </h2>
            </div>
            <p className="text-caption text-fg-secondary leading-relaxed">
              {!aiEnabled
                ? '衣橱自由问答需要调用云端模型。你可以随时在「我的 → 云端 AI」开启。'
                : '顾问暂不可用。你仍然可以查看历史对话和管理穿搭笔记。'}
            </p>
            <div className="flex gap-2">
              {!aiEnabled && (
                <button
                  type="button"
                  className="btn-primary min-h-[36px] px-3 text-caption"
                  onClick={() => navigate('/me')}
                >
                  去「我的」开启
                </button>
              )}
              <button
                type="button"
                className="btn-ghost min-h-[36px] px-3 text-caption"
                onClick={(event) => openPage('notes', event.currentTarget)}
              >
                管理穿搭笔记
              </button>
            </div>
          </div>
        )}

        {detailQ.isLoading && sessionId && messages.length === 0 ? (
          <div className="space-y-3">
            <Skeleton className="h-16 w-4/5 ml-auto rounded-2xl" />
            <Skeleton className="h-36 w-11/12 rounded-2xl" />
          </div>
        ) : messages.length === 0 ? (
          <div className="space-y-4 pt-2">
            <div className="sticker-card card-hero p-4 space-y-2" data-tone="violet">
              <div className="flex items-center">
                <span className="sticker-badge sticker-badge-acid">WARDROBE KB</span>
              </div>
              <h2 className="display-title text-h2">问你的私人衣橱知识库</h2>
              <p className="text-caption text-fg-secondary leading-relaxed">
                我会结合你真实录入的单品、历史穿着、统计数据、天气和个人穿搭笔记来回答。
              </p>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 px-0.5">
                <span className="label">今日推荐提问</span>

                {canSend && (daily.data?.ai_available ?? true) && (
                  <button
                    type="button"
                    disabled={
                      daily.isLoading ||
                      daily.isRefreshing ||
                      sending ||
                      (daily.data !== undefined && daily.data.manual_refresh_remaining <= 0)
                    }
                    onClick={() => void handleRefreshDaily()}
                    title={
                      daily.data && daily.data.manual_refresh_remaining <= 0
                        ? '今日手动换一批次数已用完，明天将自动更新'
                        : daily.data
                          ? `今日还可手动换 ${daily.data.manual_refresh_remaining}/${daily.data.manual_refresh_limit} 次`
                          : '换一批推荐提问'
                    }
                    className="inline-flex items-center gap-1 min-h-[28px] px-2 rounded-lg bg-elevated border border-line-strong text-[11px] font-bold text-fg-secondary hover:text-fg hover:border-accent transition-colors disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
                  >
                    <RefreshCw
                      size={12}
                      strokeWidth={2.2}
                      className={daily.isRefreshing ? 'animate-spin text-accent-fg' : ''}
                    />
                    <span>
                      {daily.isRefreshing
                        ? '生成中...'
                        : daily.data && daily.data.manual_refresh_remaining <= 0
                          ? '今日已换完'
                          : '换一批'}
                    </span>
                  </button>
                )}
              </div>

              {daily.isLoading ? (
                <div className="space-y-2.5">
                  <p className="text-[11px] text-fg-tertiary px-0.5 flex items-center gap-1.5">
                    <Sparkles size={12} className="text-accent-violet animate-pulse" />
                    <span>正在结合今日天气与衣橱为你定制提问...</span>
                  </p>
                  <Skeleton className="h-[88px] w-full rounded-xl" />
                  <Skeleton className="h-[88px] w-full rounded-xl" />
                  <Skeleton className="h-[88px] w-full rounded-xl" />
                  <Skeleton className="h-[88px] w-full rounded-xl" />
                </div>
              ) : (
                <div
                  className={`grid grid-cols-1 gap-2.5 transition-opacity ${
                    daily.isRefreshing ? 'opacity-55 pointer-events-none' : ''
                  }`}
                >
                  {daily.quickPrompts.map((q, idx) => (
                    <button
                      key={`${q.tag}-${idx}-${q.title}`}
                      type="button"
                      disabled={!canSend || sending || daily.isRefreshing}
                      onClick={() => void sendPrompt(q.text)}
                      className="sticker-card card-flat p-3.5 text-left pressable hover:border-accent transition-colors disabled:opacity-50"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-mono text-[10px] font-bold text-accent-violet tracking-wider">
                          {q.tag}
                        </span>
                        <Sparkles size={13} className="text-accent-fg" />
                      </div>
                      <div className="text-body-sm font-bold">{q.title}</div>
                      <p className="text-caption text-fg-secondary mt-0.5 line-clamp-2">{q.text}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
            {messages.map((m) => {
              const msgKey = m.clientKey ?? m.id
              return m.role === 'user' ? (
                <div
                  key={msgKey}
                  ref={(el) => setMsgEl(msgKey, el)}
                  className="flex flex-col items-end gap-1.5"
                >
                {m.focused_items && m.focused_items.length > 0 && (
                  <div className="flex flex-wrap justify-end gap-1 max-w-[88%]">
                    {m.focused_items.map((fi) => (
                      <button
                        key={fi.id}
                        type="button"
                        onClick={() => navigate(`/items/${fi.id}`)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-elevated border border-line-strong text-[11px] font-bold text-fg-secondary hover:text-fg"
                      >
                        <Shirt size={11} />
                        <span className="max-w-[120px] truncate">{fi.name}</span>
                      </button>
                    ))}
                  </div>
                )}
                {m.attachment && (
                  <button
                    type="button"
                    onClick={() => setLightboxUrl(m.attachment!.medium_url || m.attachment!.thumb_url)}
                    className="rounded-xl overflow-hidden border-2 border-line-hard shadow-hard-sm max-w-[160px]"
                  >
                    <img
                      src={m.attachment.thumb_url}
                      alt="对话参考图"
                      className="w-full max-h-[180px] object-cover"
                    />
                  </button>
                )}
                <div className="max-w-[86%] px-3.5 py-2.5 rounded-2xl rounded-tr-sm bg-accent text-[#0b0c0f] border-2 border-[#0b0c0f] shadow-hard-sm text-body-sm font-semibold whitespace-pre-wrap break-words">
                  {m.content}
                </div>
              </div>
            ) : (
              <div
                key={msgKey}
                ref={(el) => setMsgEl(msgKey, el)}
                className="space-y-2.5"
              >
                <div className="rounded-2xl bg-elevated border border-line px-4 py-3.5 space-y-2.5">
                  {/* 仅在流式思考/调用工具阶段展示进度，完成后自动收起不干扰阅读 */}
                  {m.streaming && ((m.tool_traces && m.tool_traces.length > 0) || m.status_label) && (
                    <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-line">
                      {m.status_label && (
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-sunken border border-line text-[11px] text-fg-secondary font-medium">
                          <AiSpinner size={11} />
                          {m.status_label}
                        </span>
                      )}
                      {(m.tool_traces || []).map((t, idx) => (
                        <span
                          key={`${t.name}-${idx}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sunken border border-line text-[11px] text-fg-tertiary"
                        >
                          {t.state === 'running' ? (
                            <AiSpinner size={10} />
                          ) : (
                            <Wrench size={10} className="text-accent-fg" />
                          )}
                          <span>{t.label}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* 正文（含流式光标与可点击单品胶囊） */}
                  {m.content ? (
                    <AssistantMessageBody
                      content={m.content}
                      body={m.body}
                      referencedItems={m.referenced_items}
                      onOpenItem={(itemId) => navigate(`/items/${itemId}`)}
                      streaming={m.streaming}
                    />
                  ) : m.streaming ? (
                    <div className="flex items-center gap-2 text-caption text-fg-tertiary py-1">
                      <AiSpinner size={14} />
                      <span>正在结合你的衣橱组织回答...</span>
                    </div>
                  ) : null}
                </div>

                {/* 关联单品横滑贴纸条 */}
                {m.referenced_items && m.referenced_items.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="label pl-1">提到的衣橱单品 ({m.referenced_items.length})</div>
                    <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                      {m.referenced_items.map((it) => (
                        <button
                          key={it.id}
                          type="button"
                          onClick={() => navigate(`/items/${it.id}`)}
                          className="w-[88px] shrink-0 text-left pressable"
                        >
                          <ItemThumb
                            src={it.image_urls?.thumb || it.thumb_url || undefined}
                            alt={it.name}
                            className="aspect-[3/4]"
                            graffitiSeed={it.id}
                            graffitiDensity="compact"
                          />
                          <div className="text-[11px] font-bold truncate mt-1">{it.name}</div>
                          <div className="text-[10px] text-fg-tertiary tabular">
                            {it.wear_count ? `穿过 ${it.wear_count} 次` : '还没穿'}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* 建议搭配卡片 */}
                {m.suggested_outfits && m.suggested_outfits.length > 0 && (
                  <div className="space-y-2">
                    <div className="label pl-1">建议搭配方案</div>
                    {m.suggested_outfits.map((o) => {
                      const saveKey = `${m.id}:${o.index}`
                      const isSaving = savingOutfitKey === saveKey
                      const isWearing = wearingOutfitKey === saveKey
                      const isWorn = wornOutfitKeys.includes(saveKey)
                      return (
                        <article key={`${msgKey}:o:${o.index}`} className="sticker-card p-3 space-y-2.5">
                          <div className="flex gap-3">
                            <OutfitCollagePreview
                              items={o.items}
                              background={o.suggested_background}
                              layers={o.suggested_layers}
                              occasions={o.occasions}
                              className="w-[104px] shrink-0"
                            />
                            <div className="min-w-0 flex-1 flex flex-col justify-between gap-2">
                              <div>
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="sticker-badge sticker-badge-violet">OUTFIT</span>
                                  <h3 className="display-title text-h3 leading-snug">{o.title}</h3>
                                </div>
                                {o.reason && (
                                  <p className="text-caption text-fg-secondary mt-1.5 leading-relaxed">{o.reason}</p>
                                )}
                              </div>
                              <div className="text-[11px] text-fg-tertiary truncate">
                                {o.items.map((i) => i.name).join(' + ')}
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-3 gap-1.5">
                            <button
                              type="button"
                              className="btn-ghost min-h-[38px] px-2 text-caption"
                              onClick={() => pushOutfitToCanvas(o)}
                            >
                              <Palette size={13} strokeWidth={2.2} className="text-accent-fg shrink-0" />
                              进画布
                            </button>
                            {o.adopted_outfit_id ? (
                              <button
                                type="button"
                                className="btn-violet min-h-[38px] px-2 text-caption"
                                onClick={() => navigate(`/canvas?outfit=${o.adopted_outfit_id}`)}
                              >
                                <Check size={13} strokeWidth={2.5} className="shrink-0" />
                                已存
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isSaving}
                                className="btn-ghost min-h-[38px] px-2 text-caption"
                                onClick={() => void saveSuggestedOutfit(m.id, o)}
                              >
                                {isSaving ? <AiSpinner size={12} /> : <Save size={13} strokeWidth={2.1} className="shrink-0" />}
                                {isSaving ? '保存中' : '存画册'}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={Boolean(wearingOutfitKey) || isWorn}
                              className={`${isWorn ? 'btn-ghost text-accent-fg' : 'btn-primary'} min-h-[38px] px-2 text-caption`}
                              onClick={() => void wearSuggestedOutfit(m.id, o)}
                            >
                              {isWearing ? <AiSpinner size={12} /> : <Check size={13} strokeWidth={2.5} className="shrink-0" />}
                              {isWearing ? '记录中' : isWorn ? '已穿' : '今天穿'}
                            </button>
                          </div>
                        </article>
                      )
                    })}
                  </div>
                )}

                {/* 个人笔记提议确认卡片 */}
                {m.note_proposals &&
                  m.note_proposals.filter((p) => p.status !== 'dismissed').length > 0 && (
                    <div className="space-y-2">
                      {m.note_proposals
                        .filter((p) => p.status !== 'dismissed')
                        .map((p) => (
                          <NoteProposalCardItem
                            key={`${msgKey}:n:${p.index}`}
                            proposal={p}
                            busy={noteBusyKey === `${m.id}:${p.index}`}
                            onAccept={(overrides) => void acceptProposal(m.id, p, overrides)}
                            onDismiss={() => void dismissProposal(m.id, p)}
                          />
                        ))}
                    </div>
                  )}
              </div>
              )
            })}
            <div ref={spacerRef} aria-hidden="true" className="!mt-0 shrink-0" />
          </>
        )}
      </div>

      {/* 底部一体化双层输入卡片 */}
      <div className="px-3 pt-2 pb-[max(12px,env(safe-area-inset-bottom))] bg-elevated/95 backdrop-blur border-t-2 border-line-hard shrink-0">
        <div className="rounded-2xl bg-sunken border-[1.5px] border-line-strong transition-colors focus-within:border-accent-fg focus-within:shadow-[0_0_0_2px_var(--accent-weak)]">
          {/* 已选焦点单品与参考图预览 */}
          {hasComposerAttachments && (
            <div className="px-2.5 pt-2.5 pb-0.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {uploadingPhoto && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-elevated border border-line text-caption text-fg-secondary shrink-0">
                  <AiSpinner size={12} />
                  上传参考图...
                </span>
              )}
              {attachment && (
                <div className="relative shrink-0">
                  <img
                    src={attachment.thumb_url}
                    alt="待发送参考图"
                    className="w-10 h-10 rounded-lg object-cover border-2 border-accent"
                  />
                  <button
                    type="button"
                    aria-label="移除参考图"
                    onClick={() => replaceAttachment(null)}
                    className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#0b0c0f] text-white border border-line-strong flex items-center justify-center"
                  >
                    <X size={11} />
                  </button>
                </div>
              )}
              {focusedItems.map((fi) => (
                <span
                  key={fi.id}
                  className="inline-flex items-center gap-1 pl-1.5 pr-1 py-1 rounded-lg bg-elevated border border-accent-violet text-[11px] font-bold shrink-0"
                >
                  {fi.thumb_url && (
                    <img src={fi.thumb_url} alt="" className="w-4 h-4 rounded object-contain garment-plate" />
                  )}
                  <span className="max-w-[120px] truncate">{fi.name}</span>
                  <button
                    type="button"
                    aria-label={`移除${fi.name}`}
                    onClick={() => setFocusedItems((prev) => prev.filter((x) => x.id !== fi.id))}
                    className="p-0.5 text-fg-tertiary hover:text-fg"
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}

          {/* 上层：全宽多行输入区 */}
          <textarea
            ref={textareaRef}
            rows={1}
            maxLength={2000}
            disabled={!canSend || sending}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onFocus={() => onExpandedChange(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void sendPrompt()
              }
            }}
            placeholder={canSend ? '问穿搭、打包或选款...' : '请先开启云端 AI 后提问'}
            className={`block w-full bg-transparent px-3.5 pb-1 text-[15px] leading-[22px] text-fg placeholder:text-fg-tertiary max-h-[120px] resize-none overflow-hidden focus:outline-none no-scrollbar disabled:opacity-60 ${
              hasComposerAttachments ? 'pt-1.5 h-[32px] min-h-[32px]' : 'pt-2.5 h-[36px] min-h-[36px]'
            }`}
          />

          {/* 下层：左侧工具栏 + 右侧发送/停止 */}
          <div className="px-2.5 pb-2 pt-1 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                className={`inline-flex items-center gap-1.5 h-[34px] px-2.5 rounded-[9px] border text-caption font-bold transition-colors shrink-0 disabled:opacity-45 ${
                  focusedItems.length > 0
                    ? 'bg-accent-violet-weak border-accent-violet text-accent-violet'
                    : 'bg-elevated border-line-strong text-fg-secondary hover:text-fg'
                }`}
                aria-label="选择焦点单品"
                title="指定衣柜单品"
                disabled={sending}
                onClick={() => setPickerOpen(true)}
              >
                <Shirt size={14} strokeWidth={2.2} />
                <span>{focusedItems.length > 0 ? `单品 ${focusedItems.length}` : '单品'}</span>
              </button>

              {visionEnabled && (
                <>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*,.heic,.heif"
                    className="hidden"
                    onChange={(e) => void handlePickPhoto(e.target.files?.[0] || null)}
                  />
                  <button
                    type="button"
                    className={`inline-flex items-center gap-1.5 h-[34px] px-2.5 rounded-[9px] border text-caption font-bold transition-colors shrink-0 disabled:opacity-45 ${
                      attachment
                        ? 'bg-accent-weak border-accent-fg text-fg'
                        : 'bg-elevated border-line-strong text-fg-secondary hover:text-fg'
                    }`}
                    aria-label="附带参考图"
                    title="附带参考图（将发往云端视觉模型并随会话保存）"
                    disabled={sending || uploadingPhoto}
                    onClick={() => fileRef.current?.click()}
                  >
                    <ImagePlus size={14} strokeWidth={2.2} />
                    <span>参考图</span>
                  </button>
                </>
              )}

              <DropdownMenu.Root
                modal={false}
                open={thinkingMenuOpen}
                onOpenChange={(next) => {
                  if (sending || !canSend) {
                    setThinkingMenuOpen(false)
                    return
                  }
                  setThinkingMenuOpen(next)
                }}
              >
                <DropdownMenu.Trigger asChild>
                  <button
                    type="button"
                    disabled={!canSend || sending}
                    aria-label={`思考深度：${activeDepthOption.label}`}
                    title={`思考深度：${activeDepthOption.label}（${activeDepthOption.hint}）`}
                    className={`inline-flex items-center gap-1 h-[34px] px-2.5 rounded-[9px] border text-caption font-bold transition-colors shrink-0 disabled:opacity-45 ${
                      thinkingMenuOpen
                        ? 'bg-accent-violet-weak border-accent-violet text-fg'
                        : 'bg-elevated border-line-strong text-fg-secondary hover:text-fg'
                    }`}
                  >
                    <Brain
                      size={14}
                      strokeWidth={2.2}
                      className={`shrink-0 ${thinkingDepth === 'off' ? 'text-fg-tertiary' : 'text-accent-violet'}`}
                      aria-hidden="true"
                    />
                    <span className="max-[379px]:hidden">思考</span>
                    <span>{activeDepthOption.label}</span>
                    <ChevronDown
                      size={12}
                      strokeWidth={2.3}
                      className={`shrink-0 text-fg-tertiary transition-transform ${thinkingMenuOpen ? 'rotate-180' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                </DropdownMenu.Trigger>

                <DropdownMenu.Portal>
                  <DropdownMenu.Content
                    side="top"
                    align="start"
                    sideOffset={8}
                    collisionPadding={12}
                    className="z-[60] min-w-[212px] overlay-surface rounded-2xl p-1.5 outline-none"
                  >
                    <div className="px-2.5 pt-1 pb-1.5 text-[10px] font-mono font-bold uppercase tracking-wider text-fg-tertiary">
                      思考深度
                    </div>
                    <DropdownMenu.RadioGroup
                      value={thinkingDepth}
                      onValueChange={handleSelectThinkingDepth}
                    >
                      {THINKING_DEPTH_OPTIONS.map((opt) => {
                        const selected = thinkingDepth === opt.key
                        return (
                          <DropdownMenu.RadioItem
                            key={opt.key}
                            value={opt.key}
                            className={`flex items-start justify-between gap-2.5 px-2.5 py-2 rounded-xl cursor-pointer select-none outline-none transition-colors data-[highlighted]:bg-sunken ${
                              selected ? 'bg-accent-violet-weak' : ''
                            }`}
                          >
                            <div className="min-w-0">
                              <div
                                className={`text-caption font-bold leading-tight ${
                                  selected ? 'text-fg' : 'text-fg-secondary'
                                }`}
                              >
                                {opt.label}
                              </div>
                              <div className="text-[11px] text-fg-tertiary leading-snug mt-0.5">
                                {opt.hint}
                              </div>
                            </div>
                            <span className="w-4 h-4 mt-0.5 flex items-center justify-center shrink-0">
                              <DropdownMenu.ItemIndicator>
                                <Check size={14} strokeWidth={2.6} className="text-accent-violet" />
                              </DropdownMenu.ItemIndicator>
                            </span>
                          </DropdownMenu.RadioItem>
                        )
                      })}
                    </DropdownMenu.RadioGroup>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            </div>

            {sending ? (
              <button
                type="button"
                aria-label="停止生成"
                onClick={() => abortRef.current?.abort()}
                className="btn-danger w-[36px] h-[36px] min-w-[36px] min-h-[36px] px-0 rounded-[9px] shrink-0"
              >
                <Square size={13} fill="currentColor" />
              </button>
            ) : (
              <button
                type="button"
                aria-label="发送"
                disabled={!canSend || uploadingPhoto || (!input.trim() && !attachment)}
                onClick={() => void sendPrompt()}
                className="btn-primary w-[36px] h-[36px] min-w-[36px] min-h-[36px] px-0 rounded-[9px] shrink-0 disabled:opacity-45"
              >
                <SendHorizontal size={15} strokeWidth={2.4} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )

  return (
    <div className="contents md:relative md:flex md:flex-1 md:min-h-0 md:flex-col">
      {chat}
      <AssistantSessionsSheet
        open={sessionsOpen}
        sessions={sessions}
        activeSessionId={sessionId}
        onSelectSession={openSession}
        onRenameSession={submitRename}
        onDeleteSession={confirmDeleteSession}
        onBack={isWide ? returnToChat : undefined}
        onClose={isWide ? onClose : returnToChat}
      />

      <WardrobeNotesDrawer
        open={notesOpen}
        onBack={isWide ? returnToChat : undefined}
        onClose={isWide ? onClose : returnToChat}
      />

      {/* 焦点单品选择器 */}
      <FocusItemPicker
        open={pickerOpen}
        selected={focusedItems}
        onChange={setFocusedItems}
        onClose={() => setPickerOpen(false)}
      />

      {/* 参考图灯箱 */}
      {lightboxUrl && createPortal(
        <div
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center px-4 pt-[max(16px,env(safe-area-inset-top))] pb-[max(16px,env(safe-area-inset-bottom))]"
          onClick={() => setLightboxUrl(null)}
          role="dialog"
          aria-modal="true"
          aria-label="参考图预览"
        >
          <img
            src={lightboxUrl}
            alt="参考图大图"
            className="max-w-full max-h-[min(85dvh,100%)] rounded-xl border-2 border-line-hard object-contain"
          />
        </div>,
        document.body,
      )}
    </div>
  )
}

function NoteProposalCardItem({
  proposal,
  busy,
  onAccept,
  onDismiss,
}: {
  proposal: NoteProposalCard
  busy: boolean
  onAccept: (overrides?: { content?: string }) => void
  onDismiss: () => void
}) {
  const [content, setContent] = useState(proposal.content)
  const noteRef = useRef<HTMLTextAreaElement>(null)

  // 旧版浏览器不支持 field-sizing，按换行后的实际高度展开笔记。
  useLayoutEffect(() => {
    const field = noteRef.current
    if (!field || CSS.supports('field-sizing', 'content')) return
    const fitContent = () => {
      field.style.height = 'auto'
      field.style.height = `${field.scrollHeight}px`
    }
    fitContent()
    window.addEventListener('resize', fitContent)
    return () => window.removeEventListener('resize', fitContent)
  }, [proposal.status, content])

  if (proposal.status === 'accepted') {
    return (
      <div className="px-3.5 py-2.5 rounded-xl bg-sunken border border-accent/60 flex items-start gap-1.5 text-caption">
        <Check size={14} strokeWidth={2.8} className="text-accent-fg shrink-0 mt-0.5" />
        <span className="font-bold text-fg leading-snug break-words">
          已记入个人笔记：{proposal.content}
        </span>
      </div>
    )
  }

  return (
    <div className="sticker-card p-3.5 border-accent-violet space-y-2.5">
      <label className="block space-y-2.5 text-[16px]">
        <span className="flex items-center gap-1.5 font-bold text-accent-violet">
          <BookOpen size={17} strokeWidth={2.3} className="shrink-0" aria-hidden />
          要记入你的「个人穿搭笔记」吗？
        </span>
        <textarea
          ref={noteRef}
          aria-label="编辑个人穿搭笔记"
          rows={1}
          maxLength={200}
          readOnly={busy}
          className="block w-full resize-none overflow-hidden rounded-md border-0 bg-sunken ring-1 ring-inset ring-line-strong px-2.5 py-2 text-fg leading-relaxed [field-sizing:content]"
          value={content}
          onChange={(e) => setContent(e.target.value)}
        />
        <span className="block text-right font-mono text-[10px] text-fg-tertiary tabular">
          {content.length}/200
        </span>
      </label>

      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={busy || !content.trim()}
          className="btn-primary flex-1 min-h-[36px] text-caption"
          onClick={() => onAccept({ content: content.trim() })}
        >
          <Check size={14} strokeWidth={2.6} />
          {busy ? '保存中...' : '确认记住'}
        </button>
        <button
          type="button"
          disabled={busy}
          className="btn-ghost min-h-[36px] px-3 text-caption"
          onClick={onDismiss}
        >
          忽略
        </button>
      </div>
    </div>
  )
}
