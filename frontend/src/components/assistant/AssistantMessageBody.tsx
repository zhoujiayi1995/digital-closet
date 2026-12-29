import { Fragment, useMemo, type ReactNode } from 'react'
import { ArrowUpRight } from 'lucide-react'
import {
  bodyToBlocks,
  type AdvisorBody,
  type BlockNode,
  type InlineNode,
  type ItemLookupEntry,
} from '../../lib/assistantBody'

function renderInlineNodes(
  nodes: InlineNode[],
  onOpenItem: (itemId: string) => void,
  keyPrefix: string,
): ReactNode[] {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`
    switch (node.type) {
      case 'text':
        return <Fragment key={key}>{node.text}</Fragment>
      case 'strong':
        return (
          <strong key={key} className="font-bold text-fg">
            {renderInlineNodes(node.children, onOpenItem, key)}
          </strong>
        )
      case 'em':
        return (
          <em key={key} className="italic">
            {renderInlineNodes(node.children, onOpenItem, key)}
          </em>
        )
      case 'item_chip':
        return (
          <button
            key={`${key}-${node.item.id}`}
            type="button"
            onClick={() => onOpenItem(node.item.id)}
            className="assistant-item-chip"
          >
            <span>{node.item.name}</span>
            <ArrowUpRight size={11} strokeWidth={2.5} className="shrink-0 opacity-75" />
          </button>
        )
    }
  })
}

function renderListItem(
  blocks: BlockNode[],
  onOpenItem: (itemId: string) => void,
  keyPrefix: string,
): ReactNode {
  if (blocks.length === 1 && blocks[0].type === 'paragraph') {
    return renderInlineNodes(blocks[0].children, onOpenItem, `${keyPrefix}-p`)
  }
  return <div className="space-y-1.5">{renderBlocks(blocks, onOpenItem, keyPrefix)}</div>
}

function renderBlocks(
  blocks: BlockNode[],
  onOpenItem: (itemId: string) => void,
  keyPrefix: string,
): ReactNode[] {
  return blocks.map((block, idx) => {
    const key = `${keyPrefix}-${idx}`
    switch (block.type) {
      case 'paragraph':
        return (
          <p key={key} className="text-body-sm leading-relaxed break-words">
            {renderInlineNodes(block.children, onOpenItem, key)}
          </p>
        )
      case 'heading': {
        const cls =
          block.level <= 3
            ? 'font-bold text-body text-fg pt-1.5'
            : 'font-bold text-body-sm text-fg pt-1'
        return (
          <h4 key={key} className={cls}>
            {renderInlineNodes(block.children, onOpenItem, key)}
          </h4>
        )
      }
      case 'bullet_list':
        return (
          <ul key={key} className="list-disc pl-5 space-y-1.5 text-body-sm leading-relaxed">
            {block.items.map((itemBlocks, i) => (
              <li key={`${key}-li-${i}`}>{renderListItem(itemBlocks, onOpenItem, `${key}-li-${i}`)}</li>
            ))}
          </ul>
        )
      case 'ordered_list':
        return (
          <ol key={key} className="list-decimal pl-5 space-y-1.5 text-body-sm leading-relaxed">
            {block.items.map((itemBlocks, i) => (
              <li key={`${key}-ol-${i}`}>{renderListItem(itemBlocks, onOpenItem, `${key}-ol-${i}`)}</li>
            ))}
          </ol>
        )
    }
  })
}

export function AssistantMessageBody({
  content,
  body,
  referencedItems,
  onOpenItem,
  streaming = false,
}: {
  content: string
  body?: AdvisorBody | null
  referencedItems?: Array<{ id: string; name: string }>
  onOpenItem: (itemId: string) => void
  streaming?: boolean
}) {
  const blocks = useMemo(() => {
    const items: ItemLookupEntry[] = (referencedItems || []).map((item) => ({
      id: item.id,
      name: item.name,
    }))
    const blocks = bodyToBlocks(body, items)
    if (blocks.length) return blocks
    // Cached responses from older servers may still contain per-turn markers.
    const text = content
      .replace(/\[\[\s*(?:item:[0-9a-f-]{36}|[a-z]\d{1,5})\s*\]\]/gi, '')
      .replace(/`?\bi\d{2,5}\b`?/gi, '该单品')
    if (!text) return []
    return [{ type: 'paragraph' as const, children: [{ type: 'text' as const, text }] }]
  }, [body, content, referencedItems])

  return (
    <div className="space-y-2.5 text-fg">
      {renderBlocks(blocks, onOpenItem, 'b')}
      {streaming && (
        <span
          className="inline-block w-2 h-4 bg-accent align-middle ml-0.5 animate-pulse rounded-[2px]"
          aria-hidden
        />
      )}
    </div>
  )
}
