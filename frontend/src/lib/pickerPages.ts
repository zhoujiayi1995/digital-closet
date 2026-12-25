interface Page<T> {
  items: T[]
  has_more: boolean
  next_cursor?: string | null
}

// Pickers need a complete pool for local search, cross-category selection and shuffling.
export async function pickerPages<T extends { id: string }>(
  fetchPage: (cursor?: string) => Promise<Page<T>>,
  signal?: AbortSignal,
) {
  const entries = new Map<string, T>()
  const visited = new Set<string>()
  let cursor: string | undefined
  for (;;) {
    signal?.throwIfAborted()
    const page = await fetchPage(cursor)
    for (const item of page.items) entries.set(item.id, item)
    if (!page.has_more) return { items: [...entries.values()], total: entries.size }
    if (!page.next_cursor || visited.has(page.next_cursor)) throw new Error('衣橱分页加载失败')
    cursor = page.next_cursor
    visited.add(cursor)
  }
}

export function matchesItem(item: { name: string; brand?: string; category?: { name_zh?: string; slot?: string } }, search: string) {
  const query = search.trim().toLowerCase()
  return !query || [item.name, item.brand, item.category?.name_zh].some((field) => field?.toLowerCase().includes(query))
}
