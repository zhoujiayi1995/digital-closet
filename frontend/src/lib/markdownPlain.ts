const ITEM_UUID_RE = /\[\[item:[0-9a-fA-F-]{36}\]\]/g
const ITEM_ALIAS_RE = /\[\[\s*[a-zA-Z]\d{1,5}\s*\]\]/g
const CLOSET_ACTIONS_BLOCK_RE = /```\s*closet-actions\b[\s\S]*?(?:```|$)/gi
const FENCE_LINE_RE = /^\s*(?:`{3,}|~{3,})[^\n]*$/
const HR_LINE_RE = /^\s*(?:[-*_]\s*){3,}$/
const REF_LINK_DEF_RE = /^\s*\[[^\]]+\]:\s+\S+.*$/
const TABLE_SEP_LINE_RE = /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/
const BLOCKQUOTE_PREFIX_RE = /^\s*(?:>\s+|>{2,}\s*|>$)+/
const HEADING_LINE_RE = /^\s*(?:#{1,6}\s+|#{2,6}(?=[^#\s]))(.*?)(?:\s+#{1,6})?\s*$/
const LIST_MARKER_RE = /^\s*[-*+•]\s+(?:\[[ xX]\]\s+)?/

/**
 * Strips Markdown formatting and internal item markers into clean single-line plain text
 * for compact surfaces like session history previews.
 */
export function stripMarkdownPlain(text: string): string {
  const withoutMarkers = (text || '')
    .replace(ITEM_UUID_RE, '')
    .replace(ITEM_ALIAS_RE, '')
    .replace(CLOSET_ACTIONS_BLOCK_RE, '')
    .trim()
  if (!withoutMarkers) return ''

  const rawLines = withoutMarkers.replace(/\r\n?/g, '\n').split('\n')
  const hasTableSep = rawLines.some((line) => TABLE_SEP_LINE_RE.test(line))
  const plainLines: string[] = []

  for (const rawLine of rawLines) {
    if (
      FENCE_LINE_RE.test(rawLine) ||
      HR_LINE_RE.test(rawLine) ||
      REF_LINK_DEF_RE.test(rawLine) ||
      TABLE_SEP_LINE_RE.test(rawLine)
    ) {
      continue
    }

    let line = rawLine.trim()
    if (!line) continue

    if ((line.startsWith('|') && line.indexOf('|', 1) !== -1) || (hasTableSep && line.includes('|'))) {
      line = line.replace(/^\|+|\|+$/g, '').replace(/\s*\|\s*/g, ' ').trim()
    }

    line = line
      .replace(BLOCKQUOTE_PREFIX_RE, '')
      .replace(HEADING_LINE_RE, '$1')
      .replace(LIST_MARKER_RE, '')
      .replace(/!\[([^\]]*)\]\([^)\n]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)\n]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
      .replace(/<(https?:\/\/[^>\s]+)>/g, '$1')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/?(?:strong|b|em|i|code|del|s|u|mark)\b[^>]*>/gi, '')
      .replace(/``([^`\n]+?)``/g, '$1')
      .replace(/`([^`\n]+?)`/g, '$1')

    for (let i = 0; i < 2; i += 1) {
      const prev = line
      line = line
        .replace(/(^|[^\\])\*\*\*([^\n]+?)\*\*\*/g, '$1$2')
        .replace(/(^|[^\\])\*\*([^\n]+?)\*\*/g, '$1$2')
        .replace(/(^|[^A-Za-z0-9\\])___([^\n]+?)___(?![A-Za-z0-9])/g, '$1$2')
        .replace(/(^|[^A-Za-z0-9\\])__([^\n]+?)__(?![A-Za-z0-9])/g, '$1$2')
        .replace(/(^|[^\\])~~([^\n]+?)~~/g, '$1$2')
        .replace(/(^|[^\\])\*([^\s*](?:[^*\n]*?[^\s*])?)\*/g, '$1$2')
        .replace(/(^|[^A-Za-z0-9\\])_([^\s_](?:[^_\n]*?[^\s_])?)_(?![A-Za-z0-9])/g, '$1$2')
      if (line === prev) break
    }

    line = line
      .replace(/(^|[^\\])(?:\*{2,}|~~|`+)/g, '$1')
      .replace(/(^|[^A-Za-z0-9\\])_{2,}(?![A-Za-z0-9])/g, '$1')
      .replace(/\\([\\`*_{}[\]()#+\-.!~|>])/g, '$1')
      .trim()

    if (line) plainLines.push(line)
  }

  return plainLines.join(' ').replace(/\s+/g, ' ').trim()
}
