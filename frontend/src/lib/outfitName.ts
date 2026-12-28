const DEFAULT_OUTFIT_NAME_PATTERNS = [
  /^灵感搭配\d+\s+\d{2}-\d{2}$/,
  /^灵感搭配\s+\d{2}-\d{2}(?:\s+\d{2}:\d{2})?$/,
  /^灵感组合\s+\d{2}-\d{2}$/,
  /^未命名搭配\s+\d{2}-\d{2}$/,
]

export function isDefaultOutfitName(name?: string | null): boolean {
  const trimmed = (name || '').trim()
  if (!trimmed) return true
  return DEFAULT_OUTFIT_NAME_PATTERNS.some((re) => re.test(trimmed))
}

export function fallbackDefaultOutfitName(closetDayIso: string): string {
  const mmdd = /^\d{4}-(\d{2}-\d{2})$/.exec(closetDayIso)?.[1] || ''
  return mmdd ? `灵感搭配1 ${mmdd}` : '灵感搭配1'
}
