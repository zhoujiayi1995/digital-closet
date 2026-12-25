export interface SheetActiveElement {
  isConnected: boolean
  focus: (options?: FocusOptions) => void
  closest?: (selector: string) => unknown
}

export interface SheetLayerElement<TActive extends SheetActiveElement = SheetActiveElement> {
  inert: boolean
  focus: (options?: FocusOptions) => void
  contains: (node: TActive) => boolean
}

export interface EscapeKeyEvent {
  key: string
  isComposing?: boolean
  defaultPrevented?: boolean
  preventDefault: () => void
}

export interface SheetLayerHost<TActive extends SheetActiveElement = SheetActiveElement> {
  getRoot: () => { inert: boolean } | null
  getBodyOverflow: () => string
  setBodyOverflow: (value: string) => void
  getActiveElement: () => TActive | null
  addEscapeListener: (listener: (event: EscapeKeyEvent) => void) => () => void
}

interface LayerEntry<TActive extends SheetActiveElement> {
  element: SheetLayerElement<TActive>
  opener: TActive | null
  onEscape?: () => void
}

/**
 * Coordinates body scroll lock, background `inert`, focus restoration and Escape dismissal
 * across one or more stacked bottom sheets (e.g. history or notes opened over the advisor).
 */
export function createSheetLayerManager<TActive extends SheetActiveElement = SheetActiveElement>(
  host: SheetLayerHost<TActive>,
) {
  const stack: LayerEntry<TActive>[] = []
  let savedOverflow: string | null = null
  let removeEscapeListener: (() => void) | null = null

  const handleKeyDown = (event: EscapeKeyEvent) => {
    if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
    const top = stack[stack.length - 1]
    if (!top?.onEscape) return
    event.preventDefault()
    top.onEscape()
  }

  function acquire(element: SheetLayerElement<TActive>, options?: { onEscape?: () => void }): () => void {
    const opener = host.getActiveElement()
    const entry: LayerEntry<TActive> = { element, opener, onEscape: options?.onEscape }

    if (stack.length === 0) {
      savedOverflow = host.getBodyOverflow()
      host.setBodyOverflow('hidden')
      const root = host.getRoot()
      if (root) root.inert = true
      removeEscapeListener = host.addEscapeListener(handleKeyDown)
    } else {
      stack[stack.length - 1].element.inert = true
    }

    element.inert = false
    stack.push(entry)
    // Focus the dialog rather than an inner input so opening does not immediately raise the keyboard.
    element.focus({ preventScroll: true })

    let released = false
    return () => {
      if (released) return
      released = true

      const idx = stack.indexOf(entry)
      if (idx === -1) return
      const wasTop = idx === stack.length - 1
      stack.splice(idx, 1)
      element.inert = true

      if (stack.length === 0) {
        host.setBodyOverflow(savedOverflow ?? '')
        savedOverflow = null
        const root = host.getRoot()
        if (root) root.inert = false
        removeEscapeListener?.()
        removeEscapeListener = null
        if (opener && opener.isConnected && !opener.closest?.('[inert]')) {
          opener.focus({ preventScroll: true })
        }
        return
      }

      const nextTop = stack[stack.length - 1]
      nextTop.element.inert = false
      if (wasTop) {
        if (opener && opener.isConnected && nextTop.element.contains(opener)) {
          opener.focus({ preventScroll: true })
        } else {
          nextTop.element.focus({ preventScroll: true })
        }
      }
    }
  }

  return { acquire, size: () => stack.length }
}

const browserHost: SheetLayerHost<HTMLElement> = {
  getRoot: () => document.getElementById('root'),
  getBodyOverflow: () => document.body.style.overflow,
  setBodyOverflow: (value) => {
    document.body.style.overflow = value
  },
  getActiveElement: () => (document.activeElement instanceof HTMLElement ? document.activeElement : null),
  addEscapeListener: (listener) => {
    const wrapped = (event: KeyboardEvent) => listener(event)
    window.addEventListener('keydown', wrapped)
    return () => window.removeEventListener('keydown', wrapped)
  },
}

export const sheetLayers = createSheetLayerManager(browserHost)
