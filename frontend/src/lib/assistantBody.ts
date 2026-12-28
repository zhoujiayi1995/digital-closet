export interface ItemLookupEntry {
  id: string
  name: string
}

export type TextMark = 'strong' | 'em'

export interface AdvisorTextSpan {
  type: 'text'
  text: string
  marks?: TextMark[]
}

export interface AdvisorItemSpan {
  type: 'item'
  item_id: string
}

export type AdvisorSpan = AdvisorTextSpan | AdvisorItemSpan

export interface AdvisorBody {
  blocks: AdvisorBlock[]
}

export type AdvisorBlock =
  | { type: 'paragraph'; spans: AdvisorSpan[] }
  | { type: 'heading'; level?: number; spans: AdvisorSpan[] }
  | { type: 'bullet_list'; items: { spans: AdvisorSpan[] }[] }
  | { type: 'ordered_list'; items: { spans: AdvisorSpan[] }[] }

export type InlineNode =
  | { type: 'text'; text: string }
  | { type: 'strong'; children: InlineNode[] }
  | { type: 'em'; children: InlineNode[] }
  | { type: 'item_chip'; item: ItemLookupEntry }

export type BlockNode =
  | { type: 'paragraph'; children: InlineNode[] }
  | { type: 'heading'; level: number; children: InlineNode[] }
  | { type: 'bullet_list'; items: BlockNode[][] }
  | { type: 'ordered_list'; items: BlockNode[][] }

function spansToInline(spans: AdvisorSpan[], items: Map<string, ItemLookupEntry>): InlineNode[] {
  const nodes: InlineNode[] = []
  for (const span of spans || []) {
    if (span.type === 'item') {
      const item = items.get(span.item_id) || items.get(span.item_id.toLowerCase())
      if (item) nodes.push({ type: 'item_chip', item })
      continue
    }
    const text = span.text || ''
    if (!text) continue
    const marks = span.marks || []
    let node: InlineNode = { type: 'text', text }
    if (marks.includes('em')) node = { type: 'em', children: [node] }
    if (marks.includes('strong')) node = { type: 'strong', children: [node] }
    nodes.push(node)
  }
  return nodes
}

export function bodyToBlocks(
  body: AdvisorBody | null | undefined,
  referencedItems: ItemLookupEntry[] = [],
): BlockNode[] {
  const items = new Map<string, ItemLookupEntry>()
  for (const item of referencedItems) {
    items.set(item.id, { id: item.id, name: item.name })
    items.set(item.id.toLowerCase(), { id: item.id, name: item.name })
  }
  const blocks: BlockNode[] = []
  for (const block of body?.blocks || []) {
    if (block.type === 'paragraph' || block.type === 'heading') {
      const children = spansToInline(block.spans, items)
      if (children.length === 0) continue
      if (block.type === 'heading') {
        const level = block.level && block.level >= 2 && block.level <= 4 ? block.level : 3
        blocks.push({ type: 'heading', level, children })
      } else {
        blocks.push({ type: 'paragraph', children })
      }
      continue
    }
    if (block.type === 'bullet_list' || block.type === 'ordered_list') {
      const itemsBlocks = (block.items || [])
        .map((item) => spansToInline(item.spans, items))
        .filter((children) => children.length > 0)
        .map((children) => [{ type: 'paragraph' as const, children }])
      if (itemsBlocks.length === 0) continue
      blocks.push(
        block.type === 'bullet_list'
          ? { type: 'bullet_list', items: itemsBlocks }
          : { type: 'ordered_list', items: itemsBlocks },
      )
    }
  }
  return blocks
}
