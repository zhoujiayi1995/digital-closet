import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import {
  AlertCircle,
  Camera,
  Lock,
  RotateCcw,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { extractApiError } from '../../lib/apiError'
import {
  PORTRAIT_MAX_UPLOAD_BYTES,
  PORTRAIT_MIN_SOURCE_DIM,
  computeCropFrameSize,
  computePreviewTransform,
  createInitialCropState,
  exportCroppedPortrait,
  getMaxPortraitZoom,
  isDefaultCropState,
  panCropState,
  rotateCropStateCW,
  zoomCropStateAtPoint,
  type Dimensions,
  type PortraitCropState,
} from '../../lib/portraitCrop'
import { AiSpinner } from '../ui/AiLoading'
import { BottomSheet, type SheetDragProps } from '../ui/BottomSheet'

export interface PortraitCropSheetProps {
  file: File | null
  cropKey: number
  portraitValidationEnabled: boolean
  onClose: () => void
  onSelectFile: (file: File) => void
  onConfirmUpload: (file: File) => Promise<void>
}

export function PortraitCropSheet({
  file,
  cropKey,
  portraitValidationEnabled,
  onClose,
  onSelectFile,
  onConfirmUpload,
}: PortraitCropSheetProps) {
  const [submitting, setSubmitting] = useState(false)
  const lastFileRef = useRef<File | null>(null)
  if (file) lastFileRef.current = file
  const activeFile = file ?? lastFileRef.current

  useEffect(() => {
    if (!file) setSubmitting(false)
  }, [file])

  return (
    <BottomSheet
      open={file !== null}
      onClose={() => {
        if (!submitting) onClose()
      }}
      ariaLabelledBy="portrait-crop-title"
      sizing="auto"
      zClassName="z-50"
      closeOnEscape={!submitting}
    >
      {({ drag }) =>
        activeFile ? (
          <PortraitCropContent
            key={cropKey}
            file={activeFile}
            portraitValidationEnabled={portraitValidationEnabled}
            submitting={submitting}
            setSubmitting={setSubmitting}
            onClose={onClose}
            onSelectFile={onSelectFile}
            onConfirmUpload={onConfirmUpload}
            drag={drag}
          />
        ) : null
      }
    </BottomSheet>
  )
}

type LoadStatus = 'loading' | 'ready' | 'too_small' | 'decode_error'

interface PointerPoint {
  x: number
  y: number
}

interface PinchBaseline {
  midX: number
  midY: number
  dist: number
}

function PortraitCropContent({
  file,
  portraitValidationEnabled,
  submitting,
  setSubmitting,
  onClose,
  onSelectFile,
  onConfirmUpload,
  drag,
}: {
  file: File
  portraitValidationEnabled: boolean
  submitting: boolean
  setSubmitting: (next: boolean) => void
  onClose: () => void
  onSelectFile: (file: File) => void
  onConfirmUpload: (file: File) => Promise<void>
  drag: SheetDragProps
}) {
  const stageRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const reselectInputRef = useRef<HTMLInputElement>(null)
  const mountedRef = useRef(true)

  const [objectUrl, setObjectUrl] = useState<string>('')
  const [status, setStatus] = useState<LoadStatus>('loading')
  const [naturalSize, setNaturalSize] = useState<Dimensions>({ width: 0, height: 0 })
  const [stageSize, setStageSize] = useState<Dimensions>({ width: 0, height: 0 })
  const [crop, setCrop] = useState<PortraitCropState>({ cx: 0.5, cy: 0.42, zoom: 1, rotation: 0 })
  const [interacting, setInteracting] = useState(false)
  const [hasAdjusted, setHasAdjusted] = useState(false)
  const [submitError, setSubmitError] = useState('')

  const pointersRef = useRef<Map<number, PointerPoint>>(new Map())
  const pinchRef = useRef<PinchBaseline | null>(null)
  const dragMovedRef = useRef(false)
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null)
  const wheelTimerRef = useRef<number | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (wheelTimerRef.current !== null) window.clearTimeout(wheelTimerRef.current)
    }
  }, [])

  useEffect(() => {
    const url = URL.createObjectURL(file)
    setObjectUrl(url)
    setStatus('loading')
    setNaturalSize({ width: 0, height: 0 })
    setSubmitError('')
    setHasAdjusted(false)
    return () => {
      URL.revokeObjectURL(url)
    }
  }, [file])

  useLayoutEffect(() => {
    const el = stageRef.current
    if (!el) return
    const sync = () => {
      const rect = el.getBoundingClientRect()
      const width = Math.round(rect.width)
      const height = Math.round(rect.height)
      setStageSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }))
    }
    sync()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', sync)
      return () => window.removeEventListener('resize', sync)
    }
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const frame = useMemo(
    () => computeCropFrameSize(stageSize.width, stageSize.height, 22),
    [stageSize.width, stageSize.height],
  )

  const maxZoom = useMemo(() => {
    if (status !== 'ready' || !naturalSize.width || !naturalSize.height) return 1
    return getMaxPortraitZoom(naturalSize.width, naturalSize.height, crop.rotation)
  }, [status, naturalSize.width, naturalSize.height, crop.rotation])

  const transform = useMemo(() => {
    if (status !== 'ready' || !frame.width || !frame.height || !naturalSize.width || !naturalSize.height) {
      return null
    }
    return computePreviewTransform(
      crop,
      frame.width,
      frame.height,
      naturalSize.width,
      naturalSize.height,
    )
  }, [status, crop, frame.width, frame.height, naturalSize.width, naturalSize.height])

  const atDefault = useMemo(() => {
    if (status !== 'ready' || !naturalSize.width || !naturalSize.height) return true
    return isDefaultCropState(crop, naturalSize.width, naturalSize.height)
  }, [status, crop, naturalSize.width, naturalSize.height])

  const stateRef = useRef({ status, naturalSize, frame, maxZoom, submitting })
  stateRef.current = { status, naturalSize, frame, maxZoom, submitting }

  // Non-passive wheel listener so mouse-wheel zooming never scrolls the underlying sheet.
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      const cur = stateRef.current
      if (cur.status !== 'ready' || cur.submitting || !cur.frame.width || !cur.frame.height) return
      event.preventDefault()
      const rect = el.getBoundingClientRect()
      const anchorX = event.clientX - (rect.left + rect.width / 2)
      const anchorY = event.clientY - (rect.top + rect.height / 2)
      const factor = Math.exp(-event.deltaY * 0.0022)
      setSubmitError('')
      setHasAdjusted(true)
      setInteracting(true)
      setCrop((prev) =>
        zoomCropStateAtPoint(
          prev,
          prev.zoom * factor,
          anchorX,
          anchorY,
          cur.frame.width,
          cur.frame.height,
          cur.naturalSize.width,
          cur.naturalSize.height,
        ),
      )
      if (wheelTimerRef.current !== null) window.clearTimeout(wheelTimerRef.current)
      wheelTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) setInteracting(false)
      }, 180)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  function handleImageLoad(e: React.SyntheticEvent<HTMLImageElement>) {
    const img = e.currentTarget
    const w = img.naturalWidth
    const h = img.naturalHeight
    if (!w || !h) {
      setStatus('decode_error')
      return
    }
    setNaturalSize({ width: w, height: h })
    if (Math.min(w, h) < PORTRAIT_MIN_SOURCE_DIM) {
      setStatus('too_small')
      return
    }
    setCrop(createInitialCropState(w, h, 0))
    setStatus('ready')
  }

  function handleImageError() {
    setStatus('decode_error')
  }

  function computePinch(map: Map<number, PointerPoint>): PinchBaseline | null {
    if (map.size < 2) return null
    const [a, b] = Array.from(map.values())
    return {
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2,
      dist: Math.hypot(b.x - a.x, b.y - a.y),
    }
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (status !== 'ready' || submitting) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointersRef.current.size === 1) {
      dragMovedRef.current = false
    } else if (pointersRef.current.size === 2) {
      dragMovedRef.current = true
      pinchRef.current = computePinch(pointersRef.current)
    }
    setInteracting(true)
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (status !== 'ready' || submitting) return
    const prevPt = pointersRef.current.get(e.pointerId)
    if (!prevPt || !frame.width || !frame.height) return

    const nextPt = { x: e.clientX, y: e.clientY }
    pointersRef.current.set(e.pointerId, nextPt)

    if (pointersRef.current.size === 1) {
      const dx = nextPt.x - prevPt.x
      const dy = nextPt.y - prevPt.y
      if (!dragMovedRef.current && Math.hypot(dx, dy) > 3) {
        dragMovedRef.current = true
      }
      if (dx === 0 && dy === 0) return
      setSubmitError('')
      setHasAdjusted(true)
      setCrop((prev) =>
        panCropState(prev, dx, dy, frame.width, frame.height, naturalSize.width, naturalSize.height),
      )
      return
    }

    if (pointersRef.current.size >= 2) {
      const nextPinch = computePinch(pointersRef.current)
      const prevPinch = pinchRef.current
      pinchRef.current = nextPinch
      if (!nextPinch || !prevPinch || prevPinch.dist < 8) return
      const rect = e.currentTarget.getBoundingClientRect()
      const anchorX = nextPinch.midX - (rect.left + rect.width / 2)
      const anchorY = nextPinch.midY - (rect.top + rect.height / 2)
      const panDx = nextPinch.midX - prevPinch.midX
      const panDy = nextPinch.midY - prevPinch.midY
      const zoomRatio = nextPinch.dist / prevPinch.dist
      setSubmitError('')
      setHasAdjusted(true)
      setCrop((prev) => {
        const panned = panCropState(
          prev,
          panDx,
          panDy,
          frame.width,
          frame.height,
          naturalSize.width,
          naturalSize.height,
        )
        return zoomCropStateAtPoint(
          panned,
          panned.zoom * zoomRatio,
          anchorX,
          anchorY,
          frame.width,
          frame.height,
          naturalSize.width,
          naturalSize.height,
        )
      })
    }
  }

  function handlePointerRelease(e: React.PointerEvent<HTMLDivElement>, cancelled = false) {
    const existed = pointersRef.current.delete(e.pointerId)
    if (!existed) return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }

    // Double-tap / double-click toggles between 1x fit and 2x close-up anchored at tap point.
    if (!cancelled && pointersRef.current.size === 0 && !dragMovedRef.current && status === 'ready' && !submitting) {
      const now = Date.now()
      const prevTap = lastTapRef.current
      if (
        prevTap &&
        now - prevTap.time < 300 &&
        Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) < 28
      ) {
        lastTapRef.current = null
        if (maxZoom > 1.05 && frame.width && frame.height) {
          const rect = e.currentTarget.getBoundingClientRect()
          const anchorX = e.clientX - (rect.left + rect.width / 2)
          const anchorY = e.clientY - (rect.top + rect.height / 2)
          setSubmitError('')
          setHasAdjusted(true)
          setCrop((prev) => {
            const targetZoom = prev.zoom > 1.15 ? 1 : Math.min(2, maxZoom)
            return zoomCropStateAtPoint(
              prev,
              targetZoom,
              anchorX,
              anchorY,
              frame.width,
              frame.height,
              naturalSize.width,
              naturalSize.height,
            )
          })
        }
      } else {
        lastTapRef.current = { time: now, x: e.clientX, y: e.clientY }
      }
    }

    pinchRef.current = computePinch(pointersRef.current)
    if (pointersRef.current.size === 0) {
      setInteracting(false)
    }
  }

  function handleStageKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (status !== 'ready' || submitting || !frame.width || !frame.height) return
    const step = e.shiftKey ? 28 : 12
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setHasAdjusted(true)
      setCrop((prev) => panCropState(prev, -step, 0, frame.width, frame.height, naturalSize.width, naturalSize.height))
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      setHasAdjusted(true)
      setCrop((prev) => panCropState(prev, step, 0, frame.width, frame.height, naturalSize.width, naturalSize.height))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHasAdjusted(true)
      setCrop((prev) => panCropState(prev, 0, -step, frame.width, frame.height, naturalSize.width, naturalSize.height))
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHasAdjusted(true)
      setCrop((prev) => panCropState(prev, 0, step, frame.width, frame.height, naturalSize.width, naturalSize.height))
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault()
      nudgeZoom(0.15)
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault()
      nudgeZoom(-0.15)
    } else if (e.key === 'r' || e.key === 'R') {
      e.preventDefault()
      handleRotate()
    } else if (e.key === '0') {
      e.preventDefault()
      handleReset()
    }
  }

  function nudgeZoom(delta: number) {
    if (status !== 'ready' || submitting || !frame.width || !frame.height) return
    setSubmitError('')
    setHasAdjusted(true)
    setCrop((prev) =>
      zoomCropStateAtPoint(
        prev,
        prev.zoom + delta,
        0,
        0,
        frame.width,
        frame.height,
        naturalSize.width,
        naturalSize.height,
      ),
    )
  }

  function handleSliderZoom(nextZoom: number) {
    if (status !== 'ready' || submitting || !frame.width || !frame.height) return
    setSubmitError('')
    setHasAdjusted(true)
    setCrop((prev) =>
      zoomCropStateAtPoint(
        prev,
        nextZoom,
        0,
        0,
        frame.width,
        frame.height,
        naturalSize.width,
        naturalSize.height,
      ),
    )
  }

  function handleRotate() {
    if (status !== 'ready' || submitting) return
    setSubmitError('')
    setHasAdjusted(true)
    setCrop((prev) => rotateCropStateCW(prev, naturalSize.width, naturalSize.height))
  }

  function handleReset() {
    if (status !== 'ready' || submitting) return
    setSubmitError('')
    setCrop(createInitialCropState(naturalSize.width, naturalSize.height, 0))
  }

  function triggerReselect() {
    if (submitting) return
    reselectInputRef.current?.click()
  }

  async function handleConfirmCrop() {
    if (status !== 'ready' || submitting || !imgRef.current) return
    setSubmitError('')
    setSubmitting(true)
    try {
      const croppedFile = await exportCroppedPortrait(imgRef.current, crop, file.name, 0.9)
      await onConfirmUpload(croppedFile)
    } catch (err) {
      if (mountedRef.current) {
        setSubmitError(extractApiError(err, '图片无效或上传失败，请调整裁切区域或更换清晰的单人正面肖像照'))
      }
    } finally {
      setSubmitting(false)
    }
  }

  async function handleUploadRawFallback() {
    if (status !== 'decode_error' || submitting) return
    if (file.size > PORTRAIT_MAX_UPLOAD_BYTES) {
      setSubmitError('图片体积不能超过 20MB，请压缩或更换照片')
      return
    }
    setSubmitError('')
    setSubmitting(true)
    try {
      await onConfirmUpload(file)
    } catch (err) {
      if (mountedRef.current) {
        setSubmitError(extractApiError(err, '图片无效或上传失败，请上传清晰的单人正面肖像照'))
      }
    } finally {
      setSubmitting(false)
    }
  }

  const sliderProgress = maxZoom > 1 ? ((crop.zoom - 1) / (maxZoom - 1)) * 100 : 0

  return (
    <div className="flex-auto min-h-0 flex flex-col">
      {/* 独立文件选择框放在非 inert 的 BottomSheet 内部，保证点击「重选照片」在所有浏览器可用 */}
      <input
        ref={reselectInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        aria-label="重新选择肖像照片"
        onChange={(e) => {
          const next = e.target.files?.[0]
          e.target.value = ''
          if (next) onSelectFile(next)
        }}
      />
      <motion.header
        {...drag}
        className="px-4 pb-3 md:px-5 md:py-4 border-b-2 border-line-hard bg-elevated flex items-center justify-between gap-2 shrink-0 touch-none select-none"
      >
        <div className="min-w-0">
          <h2 id="portrait-crop-title" className="display-title text-h2 leading-tight">
            裁切个人肖像
          </h2>
          <p className="text-[11px] text-fg-secondary mt-0.5">
            拖动将人脸移至框内居中 · 导出 3:4 竖版肖像
          </p>
        </div>
        <button
          type="button"
          className="btn-icon min-w-[36px] min-h-[36px] shrink-0"
          aria-label="关闭"
          disabled={submitting}
          onClick={onClose}
        >
          <X size={17} strokeWidth={2.2} aria-hidden />
        </button>
      </motion.header>

      <div className="flex-auto min-h-0 overflow-y-auto overscroll-contain px-4 py-3.5 pb-[max(20px,env(safe-area-inset-bottom))] space-y-3">
        {/* 3:4 裁切舞台 */}
        <div
          ref={stageRef}
          tabIndex={status === 'ready' ? 0 : -1}
          role="application"
          aria-label="肖像裁切画布，可拖动或使用方向键移动，加减键缩放，R 键旋转，0 键重置"
          aria-roledescription="图片裁切器"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={(e) => handlePointerRelease(e, false)}
          onPointerCancel={(e) => handlePointerRelease(e, true)}
          onKeyDown={handleStageKeyDown}
          className={`relative w-full h-[min(328px,43dvh)] rounded-xl overflow-hidden border-2 border-line-hard bg-[#08090c] select-none touch-none outline-none focus-visible:border-accent ${
            status === 'ready' && !submitting ? 'cursor-grab active:cursor-grabbing' : ''
          }`}
        >
          {/* 源图片始终保持挂载以便解码与 Canvas 高质量导出 */}
          {objectUrl && status !== 'decode_error' && (
            <img
              ref={imgRef}
              src={objectUrl}
              alt=""
              draggable={false}
              onLoad={handleImageLoad}
              onError={handleImageError}
              style={
                transform
                  ? {
                      width: `${transform.rawWidth}px`,
                      height: `${transform.rawHeight}px`,
                      marginLeft: `${-transform.rawWidth / 2}px`,
                      marginTop: `${-transform.rawHeight / 2}px`,
                      transform: `translate3d(${transform.tx}px, ${transform.ty}px, 0) rotate(${transform.rotation}deg)`,
                    }
                  : undefined
              }
              className={`pointer-events-none absolute left-1/2 top-1/2 max-w-none max-h-none will-change-transform ${
                transform ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}

          {/* 3:4 居中取景裁切框与框外压暗遮罩 */}
          {status === 'ready' && frame.width > 0 && frame.height > 0 && (
            <div
              aria-hidden="true"
              style={{
                width: `${frame.width}px`,
                height: `${frame.height}px`,
                boxShadow: '0 0 0 9999px rgba(5, 5, 7, 0.68)',
              }}
              className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-[10px] border-2 border-[#c8ff2e] outline outline-1 outline-black/60"
            >
              {/* 九宫格构图辅助线 */}
              <div
                className={`absolute inset-0 transition-opacity duration-150 ${
                  interacting ? 'opacity-65' : 'opacity-25'
                }`}
              >
                <span className="absolute left-1/3 top-0 bottom-0 w-px bg-white/75" />
                <span className="absolute left-2/3 top-0 bottom-0 w-px bg-white/75" />
                <span className="absolute top-1/3 left-0 right-0 h-px bg-white/75" />
                <span className="absolute top-2/3 left-0 right-0 h-px bg-white/75" />
              </div>

              {/* 上三分线中心准星，辅助将面部对齐视觉重心 */}
              <div
                className={`absolute left-1/2 top-[34%] -translate-x-1/2 -translate-y-1/2 transition-opacity duration-150 ${
                  interacting ? 'opacity-85' : 'opacity-35'
                }`}
              >
                <span className="block w-4 h-px bg-[#c8ff2e]" />
                <span className="block w-px h-4 bg-[#c8ff2e] mx-auto -mt-[8.5px]" />
              </div>

              {/* 四角取景器角标 */}
              <span className="absolute -left-[2px] -top-[2px] w-4 h-4 rounded-tl-[10px] border-l-[3px] border-t-[3px] border-[#c8ff2e]" />
              <span className="absolute -right-[2px] -top-[2px] w-4 h-4 rounded-tr-[10px] border-r-[3px] border-t-[3px] border-[#c8ff2e]" />
              <span className="absolute -left-[2px] -bottom-[2px] w-4 h-4 rounded-bl-[10px] border-l-[3px] border-b-[3px] border-[#c8ff2e]" />
              <span className="absolute -right-[2px] -bottom-[2px] w-4 h-4 rounded-br-[10px] border-r-[3px] border-b-[3px] border-[#c8ff2e]" />
            </div>
          )}

          {/* 操作轻提示（首次拖动/缩放后自动淡出） */}
          {status === 'ready' && !hasAdjusted && !submitting && (
            <div className="pointer-events-none absolute bottom-2.5 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-full bg-black/75 border border-white/15 text-[11px] font-bold text-[#f6f7f2] whitespace-nowrap">
              拖动移动 · 双指或滚轮缩放
            </div>
          )}

          {status === 'loading' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[#f6f7f2]">
              <AiSpinner size={22} className="text-[#c8ff2e]" />
              <span className="text-caption font-bold text-[#aeb4c2]">正在读取照片…</span>
            </div>
          )}

          {status === 'too_small' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center bg-[#0c0d10]/95">
              <AlertCircle size={24} strokeWidth={2.2} className="text-danger" aria-hidden />
              <p className="text-body-sm font-bold text-[#f6f7f2]">
                图片分辨率过低（{naturalSize.width}×{naturalSize.height}）
              </p>
              <p className="text-caption text-[#aeb4c2]">
                请选择至少 {PORTRAIT_MIN_SOURCE_DIM}×{PORTRAIT_MIN_SOURCE_DIM} 的清晰个人肖像照片
              </p>
            </div>
          )}

          {status === 'decode_error' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center bg-[#0c0d10]/95">
              <AlertCircle size={24} strokeWidth={2.2} className="text-warning" aria-hidden />
              <p className="text-body-sm font-bold text-[#f6f7f2]">当前浏览器暂不支持预览裁切此格式</p>
              <p className="text-caption text-[#aeb4c2]">
                如为 HEIC 照片，建议换选 JPG/PNG/WebP 进行框选，或直接上传原图由服务器处理。
              </p>
            </div>
          )}

          {submitting && (
            <div className="absolute inset-0 bg-black/55 flex flex-col items-center justify-center gap-2 text-[#f6f7f2]">
              <AiSpinner size={24} className="text-[#c8ff2e]" />
              <span className="text-caption font-bold">
                {portraitValidationEnabled ? '正在上传并校验肖像…' : '正在上传肖像…'}
              </span>
            </div>
          )}
        </div>

        {/* 缩放滑块 + 快捷工具行 */}
        {status === 'ready' && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="btn-icon min-w-[36px] min-h-[36px] shrink-0"
                aria-label="缩小"
                disabled={submitting || crop.zoom <= 1.001}
                onClick={() => nudgeZoom(-0.2)}
              >
                <ZoomOut size={16} strokeWidth={2.1} aria-hidden />
              </button>

              <input
                type="range"
                aria-label="缩放比例"
                aria-valuetext={`${Math.round(crop.zoom * 100)}%`}
                className="portrait-zoom-slider flex-1 min-w-0"
                style={{ '--slider-pct': `${sliderProgress}%` } as React.CSSProperties}
                min={1}
                max={Math.max(1, Number(maxZoom.toFixed(3)))}
                step={0.01}
                value={crop.zoom}
                disabled={submitting || maxZoom <= 1.001}
                onChange={(e) => handleSliderZoom(Number(e.target.value))}
              />

              <button
                type="button"
                className="btn-icon min-w-[36px] min-h-[36px] shrink-0"
                aria-label="放大"
                disabled={submitting || crop.zoom >= maxZoom - 0.001}
                onClick={() => nudgeZoom(0.2)}
              >
                <ZoomIn size={16} strokeWidth={2.1} aria-hidden />
              </button>

              <span className="w-10 text-right font-mono text-[11px] font-bold text-fg-secondary tabular shrink-0">
                {crop.zoom.toFixed(1)}×
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={submitting}
                className="btn-ghost min-h-[36px] px-2 text-caption"
                onClick={handleRotate}
              >
                <RotateCw size={14} strokeWidth={2.1} aria-hidden />
                旋转 90°
              </button>
              <button
                type="button"
                disabled={submitting || atDefault}
                className="btn-ghost min-h-[36px] px-2 text-caption"
                onClick={handleReset}
              >
                <RotateCcw size={14} strokeWidth={2.1} aria-hidden />
                重置
              </button>
              <button
                type="button"
                disabled={submitting}
                className="btn-ghost min-h-[36px] px-2 text-caption"
                onClick={triggerReselect}
              >
                <Camera size={14} strokeWidth={2.1} aria-hidden />
                重选照片
              </button>
            </div>
          </div>
        )}

        {/* 开启第三方视觉校验时的隐私说明 */}
        {portraitValidationEnabled && status !== 'too_small' && (
          <div className="rounded-xl bg-sunken border border-line px-3 py-2 flex items-start gap-2 text-[11px] leading-[16px] text-fg-secondary">
            <Lock size={13} strokeWidth={2.2} className="shrink-0 mt-[1.5px] text-fg-tertiary" aria-hidden />
            <span>确认后会将裁切后的照片发送至第三方视觉服务，校验是否为清晰的单人肖像。</span>
          </div>
        )}

        {/* 上传或校验错误（就地提示，支持直接重新框选） */}
        {submitError && (
          <div
            role="alert"
            className="rounded-xl px-3 py-2.5 bg-[color-mix(in_srgb,var(--semantic-danger)_12%,transparent)] border border-[color-mix(in_srgb,var(--semantic-danger)_48%,transparent)] text-danger text-caption font-bold flex items-start gap-2"
          >
            <AlertCircle size={15} strokeWidth={2.2} className="shrink-0 mt-0.5" aria-hidden />
            <span>{submitError}</span>
          </div>
        )}

        {/* 底部操作栏 */}
        {status === 'decode_error' ? (
          <div className="flex gap-2.5 pt-0.5">
            <button
              type="button"
              disabled={submitting}
              className="btn-ghost flex-1 min-h-[44px]"
              onClick={triggerReselect}
            >
              <Camera size={15} strokeWidth={2.1} aria-hidden />
              重选照片
            </button>
            <button
              type="button"
              disabled={submitting}
              aria-busy={submitting}
              className="btn-primary flex-1 min-h-[44px]"
              onClick={() => void handleUploadRawFallback()}
            >
              {submitting ? (
                <>
                  <AiSpinner size={15} />
                  上传中…
                </>
              ) : (
                '直接上传原图'
              )}
            </button>
          </div>
        ) : status === 'too_small' ? (
          <div className="flex gap-2.5 pt-0.5">
            <button
              type="button"
              className="btn-ghost flex-1 min-h-[44px]"
              onClick={onClose}
            >
              取消
            </button>
            <button
              type="button"
              className="btn-primary flex-1 min-h-[44px]"
              onClick={triggerReselect}
            >
              <Camera size={15} strokeWidth={2.1} aria-hidden />
              重选照片
            </button>
          </div>
        ) : (
          <div className="flex gap-2.5 pt-0.5">
            <button
              type="button"
              disabled={submitting}
              className="btn-ghost min-h-[44px] px-5"
              onClick={onClose}
            >
              取消
            </button>
            <button
              type="button"
              disabled={status !== 'ready' || submitting}
              aria-busy={submitting}
              className="btn-primary flex-1 min-h-[44px]"
              onClick={() => void handleConfirmCrop()}
            >
              {submitting ? (
                <>
                  <AiSpinner size={15} />
                  {portraitValidationEnabled ? '校验上传中…' : '上传中…'}
                </>
              ) : (
                '确认并上传'
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
