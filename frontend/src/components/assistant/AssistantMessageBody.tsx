import { Fragment, useMemo, type ReactNode } from 'react'
import { ArrowUpRight } from 'lucide-react'
import {
  parseAssistantMarkdown,
  type BlockNode,
  type InlineNode,
  type ItemLookupEntry,
  type TableCellNode,
} from '../../lib/assistantMarkdown'

function alignClass(align: TableCellNode['align']): string {
  if (align === 'center') return 'text-center'
  if (align === 'right') return 'text-right'
  return 'text-left'
}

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
      case 'code_inline':
        return (
          <code
            key={key}
            className="px-1 py-0.5 rounded bg-sunken border border-line font-mono text-[12px]"
          >
            {node.text}
          </code>
        )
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
      case 'del':
        return (
          <del key={key} className="line-through text-fg-tertiary">
            {renderInlineNodes(node.children, onOpenItem, key)}
          </del>
        )
      case 'link':
        return (
          <a
            key={key}
            href={node.href}
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-accent-violet/70 underline-offset-2 hover:text-accent-violet break-all"
          >
            {renderInlineNodes(node.children, onOpenItem, key)}
          </a>
        )
      case 'softbreak':
      case 'hardbreak':
        return <br key={key} />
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
          <ol
            key={key}
            start={block.start}
            className="list-decimal pl-5 space-y-1.5 text-body-sm leading-relaxed"
          >
            {block.items.map((itemBlocks, i) => (
              <li key={`${key}-ol-${i}`}>{renderListItem(itemBlocks, onOpenItem, `${key}-ol-${i}`)}</li>
            ))}
          </ol>
        )
      case 'blockquote':
        return (
          <blockquote
            key={key}
            className="border-l-2 border-accent-violet/60 pl-3 py-0.5 text-fg-secondary space-y-1.5"
          >
            {renderBlocks(block.children, onOpenItem, key)}
          </blockquote>
        )
      case 'code_block':
        return (
          <pre
            key={key}
            className="p-2.5 rounded-xl bg-sunken border border-line overflow-x-auto text-[12px] font-mono leading-relaxed text-fg"
          >
            <code>{block.content}</code>
          </pre>
        )
      case 'table':
        return (
          <div key={key} className="overflow-x-auto rounded-xl border border-line bg-sunken/40">
            <table className="w-full border-collapse text-caption">
              {block.head.length > 0 && (
                <thead className="bg-sunken">
                  {block.head.map((row, rIdx) => (
                    <tr key={`${key}-hr-${rIdx}`}>
                      {row.map((cell, cIdx) => (
                        <th
                          key={`${key}-hc-${rIdx}-${cIdx}`}
                          className={`px-2.5 py-1.5 font-bold text-fg whitespace-nowrap ${alignClass(cell.align)}`}
                        >
                          {renderInlineNodes(cell.children, onOpenItem, `${key}-hc-${rIdx}-${cIdx}`)}
                        </th>
                      ))}
                    </tr>
                  ))}
                </thead>
              )}
              {block.body.length > 0 && (
                <tbody>
                  {block.body.map((row, rIdx) => (
                    <tr key={`${key}-br-${rIdx}`} className="border-t border-line">
                      {row.map((cell, cIdx) => (
                        <td
                          key={`${key}-bc-${rIdx}-${cIdx}`}
                          className={`px-2.5 py-1.5 text-fg-secondary align-top ${alignClass(cell.align)}`}
                        >
                          {renderInlineNodes(cell.children, onOpenItem, `${key}-bc-${rIdx}-${cIdx}`)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              )}
            </table>
          </div>
        )
      case 'hr':
        return <hr key={key} className="my-3 border-0 border-t border-line" />
    }
  })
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
  const blocks = useMemo(() => {
    const byId = new Map<string, ItemLookupEntry>()
    for (const it of referencedItems || []) {
      const entry = { id: it.id, name: it.name }
      byId.set(it.id, entry)
      byId.set(it.id.toLowerCase(), entry)
    }
    return parseAssistantMarkdown(content || '', { byId, byAlias: aliases || {} })
  }, [content, referencedItems, aliases])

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
