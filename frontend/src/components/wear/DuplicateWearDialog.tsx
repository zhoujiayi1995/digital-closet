import { useEffect } from 'react'
import { CalendarPlus } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { useDuplicateWearPrompt } from '../../stores/duplicateWearStore'
import { ConfirmDialog } from '../ui/ConfirmDialog'

export function DuplicateWearDialog() {
  const prompt = useDuplicateWearPrompt()
  const { key } = useLocation()

  useEffect(() => () => useDuplicateWearPrompt.getState()?.answer(false), [key])

  return (
    <ConfirmDialog
      open={Boolean(prompt)}
      onOpenChange={(next) => { if (!next) prompt?.answer(false) }}
      tone="warning"
      icon={<CalendarPlus size={20} strokeWidth={2.3} />}
      title="再记一次这套穿搭？"
      description={prompt?.message || ''}
      confirmLabel="再记一次"
      onConfirm={() => prompt?.answer(true)}
    />
  )
}
