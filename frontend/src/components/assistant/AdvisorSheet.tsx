import { Suspense } from 'react'
import type { AdvisorIntent } from '../../lib/advisorIntent'
import { lazyWithReload } from '../../lib/lazyWithReload'
import { BottomSheet, type SheetDragProps } from '../ui/BottomSheet'
import { Skeleton } from '../ui/primitives'

const AssistantChat = lazyWithReload(() => import('./AssistantChat'))

export type { SheetDragProps }

interface AdvisorSheetProps {
  open: boolean
  intent: AdvisorIntent | null
  onIntentHandled: () => void
  onClose: () => void
}

/** Loads the chat on first open, then keeps it mounted so drafts and running answers survive closing. */
export function AdvisorSheet({ open, intent, onIntentHandled, onClose }: AdvisorSheetProps) {
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      ariaLabel="衣橱顾问"
      sizing="snap"
      keepMounted
      zClassName="z-[45]"
      closeOnEscape={false}
    >
      {({ drag, setExpanded }) => (
        <Suspense
          fallback={
            <div className="p-4 space-y-3" role="status" aria-label="正在打开顾问">
              <Skeleton className="h-28 w-full rounded-2xl" />
              <Skeleton className="h-20 w-full rounded-2xl" />
            </div>
          }
        >
          <AssistantChat
            open={open}
            intent={intent}
            onIntentHandled={onIntentHandled}
            onExpandedChange={setExpanded}
            onClose={onClose}
            drag={drag}
          />
        </Suspense>
      )}
    </BottomSheet>
  )
}
