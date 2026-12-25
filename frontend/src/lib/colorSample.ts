/** Average RGBA pixels into #RRGGBB. Returns null when everything is transparent. */
export function averageHex(pixels: Uint8ClampedArray): string | null {
  let r = 0
  let g = 0
  let b = 0
  let n = 0
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue
    r += pixels[i]
    g += pixels[i + 1]
    b += pixels[i + 2]
    n++
  }
  if (!n) return null
  return '#' + [r, g, b].map((v) => Math.round(v / n).toString(16).padStart(2, '0')).join('')
}

/** Sample a small square so fabric texture and noise do not decide the color. */
export function sampleCanvas(canvas: HTMLCanvasElement, x: number, y: number, radius = 6): string | null {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  const left = Math.max(0, Math.round(x) - radius)
  const top = Math.max(0, Math.round(y) - radius)
  const width = Math.min(canvas.width - left, radius * 2 + 1)
  const height = Math.min(canvas.height - top, radius * 2 + 1)
  if (width <= 0 || height <= 0) return null
  return averageHex(ctx.getImageData(left, top, width, height).data)
}
