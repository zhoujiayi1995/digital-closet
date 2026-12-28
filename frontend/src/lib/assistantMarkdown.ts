import MarkdownIt, { type MarkdownIt as MarkdownItInstance, type Token } from 'markdown-it'

export interface ItemLookupEntry {
  id: string
  name: string
}

export interface ItemLookup {
  byId: Map<string, ItemLookupEntry>
  byAlias: Record<string, ItemLookupEntry>
}

export type InlineNode =
  | { type: 'text'; text: string }
  | { type: 'code_inline'; text: string }
  | { type: 'strong'; children: InlineNode[] }
  | { type: 'em'; children: InlineNode[] }
  | { type: 'del'; children: InlineNode[] }
  | { type: 'link'; href: string; children: InlineNode[] }
  | { type: 'softbreak' }
  | { type: 'hardbreak' }
  | { type: 'item_chip'; item: ItemLookupEntry }

export interface TableCellNode {
  align?: 'left' | 'center' | 'right'
  children: InlineNode[]
}

export type BlockNode =
  | { type: 'paragraph'; children: InlineNode[] }
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; children: InlineNode[] }
  | { type: 'bullet_list'; items: BlockNode[][] }
  | { type: 'ordered_list'; start?: number; items: BlockNode[][] }
  | { type: 'blockquote'; children: BlockNode[] }
  | { type: 'code_block'; info?: string; content: string }
  | { type: 'table'; head: TableCellNode[][]; body: TableCellNode[][] }
  | { type: 'hr' }

const CLOSET_ITEM_RE = /^\[\[(?:item:([0-9a-fA-F-]{36})|(i\d{2,4}))\]\]/i
const CLOSET_ITEM_IN_TEXT_RE = /\[\[(?:item:([0-9a-fA-F-]{36})|(i\d{2,4}))\]\]/gi
const BARE_ALIAS_RE = /^i\d{2,4}$/i
const SAFE_LINK_RE = /^(?:https?:\/\/|mailto:)/i
const FENCE_TOGGLE_RE = /^\s*(`{3,}|~{3,})/

function isCjkChar(code: number): boolean {
  return (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0x3040 && code <= 0x30ff) ||
    (code >= 0xac00 && code <= 0xd7af) ||
    (code >= 0xf900 && code <= 0xfaff)
  )
}

function isCjkPunct(code: number): boolean {
  return (
    (code >= 0x3000 && code <= 0x303f) ||
    (code >= 0xff01 && code <= 0xff60) ||
    code === 0x201c || // “
    code === 0x201d || // ”
    code === 0x2018 || // ‘
    code === 0x2019 || // ’
    code === 0x2014 || // —
    code === 0x2026 // …
  )
}

function isWhitespaceCode(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d || code === 0x0c || code === 0x3000
}

function createParser(): MarkdownItInstance {
  const md = new MarkdownIt('default', {
    html: false,
    breaks: true,
    linkify: false,
  })

  // Relax CommonMark punctuation flanking rules around CJK characters/punctuation for * and ~.
  const BaseStateInline = md.inline.State
  class CjkFriendlyStateInline extends BaseStateInline {
    override scanDelims(start: number, canSplitWord: boolean) {
      const res = super.scanDelims(start, canSplitWord)
      if (!canSplitWord || (res.can_open && res.can_close)) return res
      const lastCode = start > 0 ? this.src.charCodeAt(start - 1) : 0x20
      const end = start + res.length
      const nextCode = end < this.posMax ? this.src.charCodeAt(end) : 0x20
      const can_open =
        res.can_open || (!isWhitespaceCode(nextCode) && (isCjkChar(lastCode) || isCjkPunct(nextCode)))
      const can_close =
        res.can_close || (!isWhitespaceCode(lastCode) && (isCjkChar(nextCode) || isCjkPunct(lastCode)))
      return { can_open, can_close, length: res.length }
    }
  }
  md.inline.State = CjkFriendlyStateInline

  md.inline.ruler.before('link', 'closet_item', (state, silent) => {
    if (state.src.charCodeAt(state.pos) !== 0x5b /* [ */) return false
    if (state.src.charCodeAt(state.pos + 1) !== 0x5b /* [ */) return false
    const match = CLOSET_ITEM_RE.exec(state.src.slice(state.pos))
    if (!match) return false
    if (!silent) {
      const token = state.push('closet_item', '', 0)
      token.meta = {
        uuid: match[1] || undefined,
        alias: match[2]?.toLowerCase() || undefined,
      }
    }
    state.pos += match[0].length
    return true
  })

  return md
}

const MD_PARSER = createParser()

/** Normalize LLM quirks (missing space after ##, Unicode bullet •) outside fenced code blocks. */
function preprocessMarkdown(raw: string): string {
  const lines = (raw || '').replace(/\r\n?/g, '\n').split('\n')
  let activeFence: string | null = null
  const out = lines.map((line) => {
    const fence = FENCE_TOGGLE_RE.exec(line)
    if (fence) {
      const marker = fence[1]
      if (!activeFence) {
        activeFence = marker[0]
      } else if (marker[0] === activeFence) {
        activeFence = null
      }
      return line
    }
    if (activeFence) return line
    return line.replace(/^(\s*#{2,6})([^#\s])/, '$1 $2').replace(/^(\s*)•\s+/, '$1- ')
  })
  return out.join('\n')
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function stripTrailingItemName(text: string, name: string): string {
  if (!name || !text) return text
  const escaped = escapeRegExp(name)
  const pattern = new RegExp(`(?:「|『|“|")?${escaped}(?:」|』|”|")?$`)
  return pattern.test(text) ? text.replace(pattern, '') : text
}

/** Avoid "藏青西装 [藏青西装 ↗]" duplication before inline item chips, including **藏青西装**[[i01]]. */
function dedupePrecedingItemName(nodes: InlineNode[], name: string): void {
  const prev = nodes[nodes.length - 1]
  if (!prev || !name) return
  if (prev.type === 'text') {
    const trimmed = stripTrailingItemName(prev.text, name)
    if (trimmed !== prev.text) {
      if (trimmed) prev.text = trimmed
      else nodes.pop()
    }
    return
  }
  if (prev.type === 'code_inline') {
    if (prev.text === name) nodes.pop()
    return
  }
  if (prev.type === 'strong' || prev.type === 'em') {
    const lastChild = prev.children[prev.children.length - 1]
    if (lastChild && lastChild.type === 'text') {
      const trimmed = stripTrailingItemName(lastChild.text, name)
      if (trimmed !== lastChild.text) {
        if (trimmed) lastChild.text = trimmed
        else prev.children.pop()
        if (prev.children.length === 0) nodes.pop()
      }
    }
  }
}

function findMatchingClose(tokens: Token[], openIndex: number, closeType: string): number {
  const openType = tokens[openIndex].type
  let depth = 0
  for (let i = openIndex; i < tokens.length; i += 1) {
    if (tokens[i].type === openType) depth += 1
    else if (tokens[i].type === closeType) {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return tokens.length
}

function lookupClosetItem(
  lookup: ItemLookup,
  uuid?: string,
  alias?: string,
): ItemLookupEntry | undefined {
  if (uuid) {
    return lookup.byId.get(uuid) || lookup.byId.get(uuid.toLowerCase())
  }
  if (alias) return lookup.byAlias[alias.toLowerCase()]
  return undefined
}

function appendResolvedItem(out: InlineNode[], item: ItemLookupEntry): void {
  dedupePrecedingItemName(out, item.name)
  appendInlineNode(out, { type: 'item_chip', item })
}

/** Render item markers even when the model wrapped them in inline code. */
function appendItemAwareText(out: InlineNode[], text: string, lookup: ItemLookup): boolean {
  CLOSET_ITEM_IN_TEXT_RE.lastIndex = 0
  let last = 0
  let sawMarker = false
  let match: RegExpExecArray | null
  while ((match = CLOSET_ITEM_IN_TEXT_RE.exec(text))) {
    sawMarker = true
    const before = text.slice(last, match.index)
    if (before) appendInlineNode(out, { type: 'text', text: before })
    const item = lookupClosetItem(lookup, match[1], match[2])
    if (item) appendResolvedItem(out, item)
    last = match.index + match[0].length
  }
  if (!sawMarker) return false
  const rest = text.slice(last)
  if (rest) appendInlineNode(out, { type: 'text', text: rest })
  return true
}

function appendInlineNode(out: InlineNode[], node: InlineNode): void {
  if (node.type === 'text') {
    if (!node.text) return
    const prev = out[out.length - 1]
    if (prev && prev.type === 'text') {
      prev.text += node.text
      return
    }
  }
  out.push(node)
}

function parseInlineTokens(tokens: Token[], lookup: ItemLookup): InlineNode[] {
  const out: InlineNode[] = []
  let i = 0
  while (i < tokens.length) {
    const tok = tokens[i]
    switch (tok.type) {
      case 'text':
        if (tok.content) appendInlineNode(out, { type: 'text', text: tok.content })
        i += 1
        break
      case 'code_inline': {
        const code = tok.content || ''
        const bareAlias = BARE_ALIAS_RE.test(code.trim()) ? code.trim() : ''
        const aliasItem = bareAlias ? lookup.byAlias[bareAlias.toLowerCase()] : undefined
        if (aliasItem) {
          appendResolvedItem(out, aliasItem)
        } else if (!appendItemAwareText(out, code, lookup)) {
          appendInlineNode(out, { type: 'code_inline', text: code })
        }
        i += 1
        break
      }
      case 'softbreak':
        appendInlineNode(out, { type: 'softbreak' })
        i += 1
        break
      case 'hardbreak':
        appendInlineNode(out, { type: 'hardbreak' })
        i += 1
        break
      case 'strong_open': {
        const closeIdx = findMatchingClose(tokens, i, 'strong_close')
        const children = parseInlineTokens(tokens.slice(i + 1, closeIdx), lookup)
        if (children.length > 0) appendInlineNode(out, { type: 'strong', children })
        i = closeIdx + 1
        break
      }
      case 'em_open': {
        const closeIdx = findMatchingClose(tokens, i, 'em_close')
        const children = parseInlineTokens(tokens.slice(i + 1, closeIdx), lookup)
        if (children.length > 0) appendInlineNode(out, { type: 'em', children })
        i = closeIdx + 1
        break
      }
      case 's_open': {
        const closeIdx = findMatchingClose(tokens, i, 's_close')
        const children = parseInlineTokens(tokens.slice(i + 1, closeIdx), lookup)
        if (children.length > 0) appendInlineNode(out, { type: 'del', children })
        i = closeIdx + 1
        break
      }
      case 'link_open': {
        const closeIdx = findMatchingClose(tokens, i, 'link_close')
        const children = parseInlineTokens(tokens.slice(i + 1, closeIdx), lookup)
        const href = String(tok.attrGet('href') ?? '')
        if (SAFE_LINK_RE.test(href)) {
          appendInlineNode(out, { type: 'link', href, children })
        } else {
          for (const child of children) appendInlineNode(out, child)
        }
        i = closeIdx + 1
        break
      }
      case 'image': {
        // Render image alt text only rather than fetching arbitrary external image URLs in chat replies.
        const altChildren = tok.children ? parseInlineTokens(tok.children, lookup) : []
        if (altChildren.length > 0) {
          for (const child of altChildren) appendInlineNode(out, child)
        } else if (tok.content) {
          appendInlineNode(out, { type: 'text', text: tok.content })
        }
        i += 1
        break
      }
      case 'closet_item': {
        const meta = (tok.meta || {}) as { uuid?: string; alias?: string }
        const item = lookupClosetItem(lookup, meta.uuid, meta.alias)
        if (item) appendResolvedItem(out, item)
        i += 1
        break
      }
      default:
        if (tok.content) appendInlineNode(out, { type: 'text', text: tok.content })
        i += 1
        break
    }
  }
  return out
}

function parseAlign(tok: Token): TableCellNode['align'] {
  const style = String(tok.attrGet('style') ?? '')
  if (style.includes('center')) return 'center'
  if (style.includes('right')) return 'right'
  if (style.includes('left')) return 'left'
  return undefined
}

function parseTableRows(tokens: Token[], lookup: ItemLookup): TableCellNode[][] {
  const rows: TableCellNode[][] = []
  let i = 0
  while (i < tokens.length) {
    if (tokens[i].type === 'tr_open') {
      const closeTr = findMatchingClose(tokens, i, 'tr_close')
      const cells: TableCellNode[] = []
      let j = i + 1
      while (j < closeTr) {
        const cellTok = tokens[j]
        if (cellTok.type === 'th_open' || cellTok.type === 'td_open') {
          const closeCell = findMatchingClose(tokens, j, cellTok.type === 'th_open' ? 'th_close' : 'td_close')
          const inlineTok = tokens.slice(j + 1, closeCell).find((t) => t.type === 'inline')
          cells.push({
            align: parseAlign(cellTok),
            children: inlineTok?.children ? parseInlineTokens(inlineTok.children, lookup) : [],
          })
          j = closeCell + 1
        } else {
          j += 1
        }
      }
      rows.push(cells)
      i = closeTr + 1
    } else {
      i += 1
    }
  }
  return rows
}

function parseBlockTokens(tokens: Token[], lookup: ItemLookup): BlockNode[] {
  const blocks: BlockNode[] = []
  let i = 0
  while (i < tokens.length) {
    const tok = tokens[i]
    switch (tok.type) {
      case 'paragraph_open': {
        const closeIdx = findMatchingClose(tokens, i, 'paragraph_close')
        const inlineTok = tokens.slice(i + 1, closeIdx).find((t) => t.type === 'inline')
        const children = inlineTok?.children ? parseInlineTokens(inlineTok.children, lookup) : []
        if (children.length > 0) blocks.push({ type: 'paragraph', children })
        i = closeIdx + 1
        break
      }
      case 'heading_open': {
        const closeIdx = findMatchingClose(tokens, i, 'heading_close')
        const inlineTok = tokens.slice(i + 1, closeIdx).find((t) => t.type === 'inline')
        const children = inlineTok?.children ? parseInlineTokens(inlineTok.children, lookup) : []
        const rawLevel = Number(tok.tag.slice(1))
        const level = (rawLevel >= 1 && rawLevel <= 6 ? rawLevel : 4) as 1 | 2 | 3 | 4 | 5 | 6
        if (children.length > 0) blocks.push({ type: 'heading', level, children })
        i = closeIdx + 1
        break
      }
      case 'bullet_list_open':
      case 'ordered_list_open': {
        const isOrdered = tok.type === 'ordered_list_open'
        const closeIdx = findMatchingClose(tokens, i, isOrdered ? 'ordered_list_close' : 'bullet_list_close')
        const items: BlockNode[][] = []
        let j = i + 1
        while (j < closeIdx) {
          if (tokens[j].type === 'list_item_open') {
            const closeItem = findMatchingClose(tokens, j, 'list_item_close')
            items.push(parseBlockTokens(tokens.slice(j + 1, closeItem), lookup))
            j = closeItem + 1
          } else {
            j += 1
          }
        }
        if (isOrdered) {
          const startAttr = tok.attrGet('start')
          const start = startAttr ? Number(startAttr) : undefined
          blocks.push({ type: 'ordered_list', start: Number.isFinite(start) ? start : undefined, items })
        } else {
          blocks.push({ type: 'bullet_list', items })
        }
        i = closeIdx + 1
        break
      }
      case 'blockquote_open': {
        const closeIdx = findMatchingClose(tokens, i, 'blockquote_close')
        const children = parseBlockTokens(tokens.slice(i + 1, closeIdx), lookup)
        if (children.length > 0) blocks.push({ type: 'blockquote', children })
        i = closeIdx + 1
        break
      }
      case 'fence':
      case 'code_block': {
        blocks.push({
          type: 'code_block',
          info: tok.info?.trim() || undefined,
          content: tok.content.replace(/\n$/, ''),
        })
        i += 1
        break
      }
      case 'table_open': {
        const closeIdx = findMatchingClose(tokens, i, 'table_close')
        const inner = tokens.slice(i + 1, closeIdx)
        let head: TableCellNode[][] = []
        let body: TableCellNode[][] = []
        let j = 0
        while (j < inner.length) {
          if (inner[j].type === 'thead_open') {
            const closeHead = findMatchingClose(inner, j, 'thead_close')
            head = parseTableRows(inner.slice(j + 1, closeHead), lookup)
            j = closeHead + 1
          } else if (inner[j].type === 'tbody_open') {
            const closeBody = findMatchingClose(inner, j, 'tbody_close')
            body = parseTableRows(inner.slice(j + 1, closeBody), lookup)
            j = closeBody + 1
          } else {
            j += 1
          }
        }
        blocks.push({ type: 'table', head, body })
        i = closeIdx + 1
        break
      }
      case 'hr':
        blocks.push({ type: 'hr' })
        i += 1
        break
      default:
        i += 1
        break
    }
  }
  return blocks
}

export function parseAssistantMarkdown(content: string, lookup: ItemLookup): BlockNode[] {
  const normalized = preprocessMarkdown(content)
  if (!normalized.trim()) return []
  const tokens = MD_PARSER.parse(normalized, {})
  return parseBlockTokens(tokens, lookup)
}
