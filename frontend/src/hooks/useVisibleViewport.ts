import { useEffect, useState } from 'react'

export interface VisibleViewport {
  height: number
  keyboardInset: number
  offsetTop: number
}

/** Smaller gaps come from browser toolbars, not from a keyboard. */
const MIN_KEYBOARD_INSET = 80

export function computeVisibleViewport(
  layoutHeight: number,
  vv?: Pick<VisualViewport, 'height' | 'offsetTop' | 'scale'> | null,
): VisibleViewport {
  if (!vv || vv.scale > 1.01) return { height: layoutHeight, keyboardInset: 0, offsetTop: 0 }
  const inset = Math.round(layoutHeight - vv.height - vv.offsetTop)
  if (inset < MIN_KEYBOARD_INSET) return { height: layoutHeight, keyboardInset: 0, offsetTop: 0 }
  return {
    height: Math.round(vv.height),
    keyboardInset: Math.max(0, inset),
    offsetTop: Math.max(0, Math.round(vv.offsetTop)),
  }
}

function read(): VisibleViewport {
  return computeVisibleViewport(window.innerHeight, window.visualViewport)
}

/** iOS overlays its keyboard on fixed elements, so anything docked at the bottom has to move itself. */
export function useVisibleViewport(active: boolean): VisibleViewport {
  const [viewport, setViewport] = useState(read)

  useEffect(() => {
    if (!active) return
    const update = () =>
      setViewport((prev) => {
        const next = read()
        return next.height === prev.height &&
          next.keyboardInset === prev.keyboardInset &&
          next.offsetTop === prev.offsetTop
          ? prev
          : next
      })
    update()
    const vv = window.visualViewport
    vv?.addEventListener('resize', update)
    vv?.addEventListener('scroll', update)
    window.addEventListener('resize', update)
    return () => {
      vv?.removeEventListener('resize', update)
      vv?.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [active])

  return viewport
}
