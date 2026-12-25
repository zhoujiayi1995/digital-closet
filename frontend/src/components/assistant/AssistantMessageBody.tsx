import { Fragment, type ReactNode } from 'react'
import { ArrowUpRight } from 'lucide-react'

interface ItemLookupEntry {
  id: string
  name: string
}

const TOKEN_RE = /\[\[(?:item:([0-9a-fA-F-]{36})|(i\d{2,4}))\]\]/g

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function stripDuplicatePrecedingName(prefix: string, name: string): string {
  if (!name || !prefix) return prefix
  const escaped = escapeRegExp(name)
  // Avoid "藏青西装 [藏青西装 ↗]" duplication when model writes "藏青西装[[i01]]" or "**藏青西装**[[i01]]"
  const pattern = new RegExp(`(?:\\*\\*|「|『|")?${escaped}(?:\\*\\*|」|』|")?$`)
  if (pattern.test(prefix)) {
    return prefix.replace(pattern, '')
  }
  return prefix
}

function renderBoldAndCode(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
  parts.forEach((part, idx) => {
    if (!part) return
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${idx}`} className="font-bold text-fg">
          {part.slice(2, -2)}
        </strong>,
      )
    } else if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${idx}`}
          className="px-1 py-0.5 rounded bg-sunken border border-line font-mono text-[12px]"
        >
          {part.slice(1, -1)}
        </code>,
      )
    } else {
      nodes.push(<Fragment key={`${keyPrefix}-t-${idx}`}>{part}</Fragment>)
    }
  })
  return nodes
}

function renderInlineLine(
  line: string,
  byId: Map<string, ItemLookupEntry>,
  byAlias: Record<string, ItemLookupEntry>,
  onOpenItem: (itemId: string) => void,
  keyPrefix: string,
): ReactNode[] {
  const segments: Array<{ kind: 'text'; text: string } | { kind: 'item'; item: ItemLookupEntry }> = []
  let lastIdx = 0
  TOKEN_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = TOKEN_RE.exec(line)) !== null) {
    const rawBefore = line.slice(lastIdx, m.index)
    const uuid = m[1]
    const alias = m[2]?.toLowerCase()
    const item = uuid ? byId.get(uuid) : alias ? byAlias[alias] : undefined
    if (item) {
      const cleanedBefore = stripDuplicatePrecedingName(rawBefore, item.name)
      if (cleanedBefore) segments.push({ kind: 'text', text: cleanedBefore })
      segments.push({ kind: 'item', item })
    } else {
      if (rawBefore) segments.push({ kind: 'text', text: rawBefore })
    }
    lastIdx = m.index + m[0].length
  }
  const rest = line.slice(lastIdx)
  if (rest) segments.push({ kind: 'text', text: rest })

  const out: ReactNode[] = []
  segments.forEach((seg, idx) => {
    if (seg.kind === 'text') {
      out.push(...renderBoldAndCode(seg.text, `${keyPrefix}-${idx}`))
    } else {
      out.push(
        <button
          key={`${keyPrefix}-chip-${idx}-${seg.item.id}`}
          type="button"
          onClick={() => onOpenItem(seg.item.id)}
          className="assistant-item-chip"
        >
          <span>{seg.item.name}</span>
          <ArrowUpRight size={11} strokeWidth={2.5} className="shrink-0 opacity-75" />
        </button>,
      )
    }
  })
  return out
}

export function AssistantMessageBody({
  content,
  referencedItems,
  aliases,
  onOpenItem,
  streaming = false,
}: {
  content: string
  referencedItems?: Array<{ id: string; name: string }>
  aliases?: Record<string, ItemLookupEntry>
  onOpenItem: (itemId: string) => void
  streaming?: boolean
}) {
  const byId = new Map<string, ItemLookupEntry>()
  for (const it of referencedItems || []) {
    byId.set(it.id, { id: it.id, name: it.name })
  }
  const byAlias = aliases || {}

  const lines = (content || '').split(/\r?\n/)
  const blocks: ReactNode[] = []
  let listItems: { ordered: boolean; items: ReactNode[] } | null = null

  const flushList = (key: string) => {
    if (!listItems) return
    if (listItems.ordered) {
      blocks.push(
        <ol key={key} className="list-decimal pl-5 space-y-1.5 text-body-sm leading-relaxed">
          {listItems.items.map((node, i) => (
            <li key={i}>{node}</li>
          ))}
        </ol>,
      )
    } else {
      blocks.push(
        <ul key={key} className="list-disc pl-5 space-y-1.5 text-body-sm leading-relaxed">
          {listItems.items.map((node, i) => (
            <li key={i}>{node}</li>
          ))}
        </ul>,
      )
    }
    listItems = null
  }

  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim()
    if (!trimmed) {
      flushList(`ul-${idx}`)
      return
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushList(`ul-${idx}`)
      blocks.push(<hr key={`hr-${idx}`} className="my-3 border-0 border-t border-line" />)
      return
    }
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/)
    if (headingMatch) {
      flushList(`ul-${idx}`)
      blocks.push(
        <h4 key={`h-${idx}`} className="font-bold text-body text-fg pt-1.5">
          {renderInlineLine(headingMatch[2], byId, byAlias, onOpenItem, `h-${idx}`)}
        </h4>,
      )
      return
    }
    const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/)
    if (bulletMatch) {
      if (listItems && listItems.ordered) flushList(`ul-${idx}`)
      if (!listItems) listItems = { ordered: false, items: [] }
      listItems.items.push(renderInlineLine(bulletMatch[1], byId, byAlias, onOpenItem, `li-${idx}`))
      return
    }
    const orderedMatch = trimmed.match(/^\d+[.)、]\s+(.+)$/)
    if (orderedMatch) {
      if (listItems && !listItems.ordered) flushList(`ul-${idx}`)
      if (!listItems) listItems = { ordered: true, items: [] }
      listItems.items.push(renderInlineLine(orderedMatch[1], byId, byAlias, onOpenItem, `ol-${idx}`))
      return
    }
    flushList(`ul-${idx}`)
    blocks.push(
      <p key={`p-${idx}`} className="text-body-sm leading-relaxed break-words">
        {renderInlineLine(trimmed, byId, byAlias, onOpenItem, `p-${idx}`)}
      </p>,
    )
  })
  flushList('ul-end')

  return (
    <div className="space-y-2.5 text-fg">
      {blocks}
      {streaming && (
        <span
          className="inline-block w-2 h-4 bg-accent align-middle ml-0.5 animate-pulse rounded-[2px]"
          aria-hidden
        />
      )}
    </div>
  )
}
