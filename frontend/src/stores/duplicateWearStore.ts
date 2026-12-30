import { create } from 'zustand'

interface DuplicateWearPrompt {
  message: string
  answer: (accepted: boolean) => void
}

export const useDuplicateWearPrompt = create<DuplicateWearPrompt | null>(() => null)

// All wear entry points share one decision. Never apply a click to a second request.
export function confirmDuplicateWear(message: string, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted || useDuplicateWearPrompt.getState()) return Promise.resolve(false)

  return new Promise((resolve) => {
    const cancel = () => answer(false)
    function answer(accepted: boolean) {
      if (useDuplicateWearPrompt.getState()?.answer !== answer) return
      signal.removeEventListener('abort', cancel)
      useDuplicateWearPrompt.setState(null, true)
      resolve(accepted)
    }

    signal.addEventListener('abort', cancel)
    useDuplicateWearPrompt.setState({ message, answer }, true)
  })
}
