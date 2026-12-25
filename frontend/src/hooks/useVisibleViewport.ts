import { useEffect, useState } from 'react'

interface VisibleViewport {
  height: number
  keyboardInset: number
}

/** Smaller gaps come from browser toolbars, not from a keyboard. */
const MIN_KEYBOARD_INSET = 80

function read(): VisibleViewport {
  const layoutHeight = window.innerHeight
  const vv = window.visualViewport
  if (!vv || vv.scale > 1.01) return { height: layoutHeight, keyboardInset: 0 }
  const inset = Math.round(layoutHeight - vv.height - vv.offsetTop)
  if (inset < MIN_KEYBOARD_INSET) return { height: layoutHeight, keyboardInset: 0 }
  return { height: Math.round(vv.height), keyboardInset: inset }
}

/** iOS overlays its keyboard on fixed elements, so anything docked at the bottom has to move itself. */
export function useVisibleViewport(active: boolean): VisibleViewport {
  const [viewport, setViewport] = useState(read)

  useEffect(() => {
    if (!active) return
    const update = () =>
      setViewport((prev) => {
        const next = read()
        return next.height === prev.height && next.keyboardInset === prev.keyboardInset ? prev : next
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
