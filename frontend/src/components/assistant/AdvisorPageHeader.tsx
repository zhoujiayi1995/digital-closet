import { ArrowLeft, X } from 'lucide-react'

interface AdvisorPageHeaderProps {
  title: string
  count?: string
  onBack: () => void
  onClose: () => void
}

export function AdvisorPageHeader({ title, count, onBack, onClose }: AdvisorPageHeaderProps) {
  return (
    <header className="advisor-sheet-header flex items-center gap-3 px-3 pt-3 pb-2.5 border-b-2 border-line-hard shrink-0">
      <button
        type="button"
        autoFocus
        aria-label={`返回对话，当前：${title}`}
        className="advisor-header-btn h-9 px-2.5 gap-1 text-caption font-bold"
        onClick={onBack}
      >
        <ArrowLeft size={15} aria-hidden="true" />
        返回
      </button>
      <h2 className="display-title text-h2 leading-tight flex-1 min-w-0 truncate">{title}</h2>
      {count && <span className="font-mono text-caption text-fg-tertiary tabular">{count}</span>}
      <button type="button" aria-label="关闭顾问" className="advisor-header-btn w-9 h-9" onClick={onClose}>
        <X size={16} strokeWidth={2.2} aria-hidden="true" />
      </button>
    </header>
  )
}
