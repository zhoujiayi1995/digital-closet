import { useEffect, useRef, useState } from 'react'
import { Camera, Check, Loader2 } from 'lucide-react'
import { sampleCanvas } from '../../lib/colorSample'

const PREVIEW_MAX = 720

export type PhotoStatus = { kind: 'idle' | 'busy' } | { kind: 'done' | 'error'; text: string }

/**
 * With cloud AI on, the photo is sent for recognition and fills the form below.
 * With it off, only the color is read, inside the browser.
 */
export function PhotoPanel({
  file,
  cloud,
  ready,
  status,
  hex,
  onPhoto,
  onRetry,
  onPickColor,
}: {
  file: File | null
  cloud: boolean
  ready: boolean
  status: PhotoStatus
  hex: string
  onPhoto: (file: File) => void
  onRetry: () => void
  onPickColor: (hex: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [mark, setMark] = useState({ x: 0.5, y: 0.5 })
  const [preview, setPreview] = useState<'none' | 'shown' | 'failed'>('none')

  function pickAt(x: number, y: number) {
    const canvas = canvasRef.current
    const sampled = canvas && sampleCanvas(canvas, x * canvas.width, y * canvas.height)
    if (!sampled) return
    setMark({ x, y })
    onPickColor(sampled)
  }

  useEffect(() => {
    if (!file) return
    let stale = false
    createImageBitmap(file)
      .then((bitmap) => {
        const canvas = canvasRef.current
        if (stale || !canvas) return
        const scale = Math.min(1, PREVIEW_MAX / Math.max(bitmap.width, bitmap.height))
        canvas.width = Math.max(1, Math.round(bitmap.width * scale))
        canvas.height = Math.max(1, Math.round(bitmap.height * scale))
        canvas.getContext('2d', { willReadFrequently: true })?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        setPreview('shown')
        // The garment is usually centred, so start there and let the user correct it.
        if (!cloud) pickAt(0.5, 0.5)
      })
      .catch(() => !stale && setPreview('failed'))
    return () => {
      stale = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file])

  const busy = status.kind === 'busy'
  return (
    <section className="sticker-card card-hero p-4 space-y-3" aria-label="拍照识别">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        hidden
        aria-label="选择衣服照片"
        onChange={(e) => {
          const next = e.target.files?.[0]
          e.target.value = ''
          if (next) onPhoto(next)
        }}
      />
      {file && (
        <div className="flex gap-3.5">
          <div className={preview === 'shown' ? 'relative w-fit h-fit shrink-0' : 'hidden'}>
            <canvas
              ref={canvasRef}
              className="block max-w-[140px] max-h-[170px] rounded-lg border-2 border-line-hard cursor-crosshair"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                pickAt((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height)
              }}
            />
            {hex && (
              <span
                className="absolute w-5 h-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_2px_#0b0c0f] pointer-events-none"
                style={{ left: `${mark.x * 100}%`, top: `${mark.y * 100}%`, background: hex }}
                aria-hidden
              />
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-2" aria-live="polite">
            {busy && (
              <p className="text-body-sm font-bold flex items-center gap-1.5">
                <Loader2 size={15} strokeWidth={2.4} className="animate-spin shrink-0" aria-hidden />
                正在认这件衣服
              </p>
            )}
            {status.kind === 'done' && (
              <>
                <p className="text-body-sm font-bold flex items-start gap-1.5">
                  <Check size={15} strokeWidth={3} className="text-accent-fg shrink-0 mt-0.5" aria-hidden />
                  {status.text}
                </p>
                <p className="text-caption text-fg-secondary">已填到下面，不对可以直接改</p>
              </>
            )}
            {status.kind === 'error' && (
              <>
                <p role="alert" className="text-body-sm font-bold text-danger">
                  {status.text}
                </p>
                <button type="button" className="btn-text text-caption" onClick={onRetry}>
                  再认一次
                </button>
              </>
            )}
            {preview === 'shown' && !busy && (
              <p className="text-caption text-fg-tertiary">
                {cloud ? '颜色不准？点一下照片上的衣服' : '点一下衣服上的主要颜色'}
              </p>
            )}
            {preview === 'failed' && !cloud && (
              <p role="alert" className="text-body-sm font-bold text-danger">
                这张照片打不开，直接在下面选也可以
              </p>
            )}
          </div>
        </div>
      )}
      <button
        type="button"
        className={`${file ? 'btn-ghost' : 'btn-primary'} w-full min-h-[46px]`}
        disabled={!ready || busy}
        onClick={() => inputRef.current?.click()}
      >
        <Camera size={17} strokeWidth={2.3} />
        {file ? '换张照片' : cloud ? '拍照识别' : '拍照取色'}
      </button>
      {ready && (
        <p className="text-micro text-fg-tertiary text-center">
          {cloud ? '照片会发给云端 AI 识别，不会存进衣橱' : '云端 AI 没有开启，只在手机上取颜色，照片不会上传'}
        </p>
      )}
    </section>
  )
}
