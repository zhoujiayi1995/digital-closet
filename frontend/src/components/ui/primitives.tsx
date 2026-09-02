export function SectionHead({ en, zh, extra }: { en: string; zh: string; extra?: React.ReactNode }) {
  return (
    <header className="mb-6">
      <div className="flex items-end justify-between gap-4">
        <div>
          <div className="label">{en}</div>
          <h1 className="serif-display text-[32px] leading-10 mt-1">{zh}</h1>
        </div>
        {extra}
      </div>
      <div className="hairline mt-4" />
    </header>
  )
}

export function EmptyState({ title, body, action, onAction }: { title: string; body: string; action: string; onAction: () => void }) {
  return (
    <div className="py-24 text-center">
      <div className="mx-auto w-16 hairline mb-8" />
      <h2 className="text-[20px] mb-3">{title}</h2>
      <p className="text-fg-secondary text-[13px] mb-6">{body}</p>
      <button className="btn-text" onClick={onAction}>
        {action}
      </button>
    </div>
  )
}

export function ItemThumb({ src, alt, className = '' }: { src?: string; alt: string; className?: string }) {
  return (
    <div className={`bg-image border border-line overflow-hidden ${className}`}>
      {src ? (
        <img src={src} alt={alt} className="w-full h-full object-contain" />
      ) : (
        <div className="w-full h-full min-h-[80px]" />
      )}
    </div>
  )
}
