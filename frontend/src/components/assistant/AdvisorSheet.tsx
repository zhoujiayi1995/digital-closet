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
      desktopMode="drawer-right"
      tone="violet"
      hideHandle
      keepMounted
      zClassName="z-[45]"
      closeOnEscape={false}
    >
      {({ drag, setExpanded }) => (
        <Suspense
          fallback={
            <div className="flex-1 min-h-0 flex flex-col" role="status" aria-label="正在打开顾问">
              <div className="advisor-sheet-header px-3 pt-2 md:pt-3 pb-2.5 border-b-2 border-line-hard shrink-0">
                <div className="flex md:hidden justify-center pb-2" aria-hidden="true">
                  <span className="advisor-sheet-handle w-10 h-1 rounded-full" />
                </div>
                <div className="flex items-center justify-between gap-2 h-[36px]">
                  <div className="flex items-center gap-2">
                    <Skeleton className="w-8 h-8 rounded-[9px]" />
                    <div className="space-y-1">
                      <Skeleton className="h-3.5 w-24 rounded" />
                      <Skeleton className="h-2.5 w-14 rounded" />
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Skeleton className="h-9 w-16 rounded-[9px]" />
                    <Skeleton className="h-9 w-9 rounded-[9px]" />
                    <Skeleton className="h-9 w-9 rounded-[9px]" />
                  </div>
                </div>
              </div>
              <div className="p-4 space-y-3">
                <Skeleton className="h-28 w-full rounded-2xl" />
                <Skeleton className="h-20 w-full rounded-2xl" />
              </div>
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
