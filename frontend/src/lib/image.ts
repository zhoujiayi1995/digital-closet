export async function compressImage(file: File, maxDim = 2048, quality = 0.85): Promise<File> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height))
  const w = Math.round(bitmap.width * scale)
  const h = Math.round(bitmap.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return file
  ctx.drawImage(bitmap, 0, 0, w, h)
  const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
  if (!blob) return file
  return new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' })
}

export const SLOT_PLACEMENT: Record<string, { x: number; y: number; w: number; h: number }> = {
  top: { x: 540, y: 420, w: 460, h: 520 },
  bottom: { x: 540, y: 880, w: 400, h: 560 },
  onepiece: { x: 540, y: 620, w: 480, h: 900 },
  outer: { x: 320, y: 400, w: 440, h: 640 },
  shoes: { x: 540, y: 1240, w: 280, h: 240 },
  bag: { x: 860, y: 720, w: 220, h: 280 },
  accessory: { x: 900, y: 360, w: 160, h: 160 },
}

export const CANVAS_BG: Record<string, string> = {
  kinari: '#FAF8F5',
  white: '#FFFFFF',
  ash: '#EDEAE4',
  sand: '#F0E9DC',
  mist: '#E8ECEE',
  linen: '#E6E1D6',
}
