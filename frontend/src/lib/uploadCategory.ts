/** Return the next unassigned photo index after `currentIndex`, wrapping around if needed. */
export function findNextUnassignedIndex(selections: (number | null)[], currentIndex: number): number | null {
  const len = selections.length
  if (len === 0) return null

  for (let i = currentIndex + 1; i < len; i += 1) {
    if (typeof selections[i] !== 'number') return i
  }

  const end = Math.min(currentIndex - 1, len - 1)
  for (let i = 0; i <= end; i += 1) {
    if (typeof selections[i] !== 'number') return i
  }

  return null
}

/** Return which photo should become active after removing `removedIndex`. */
export function resolveActiveAfterRemove(remaining: (number | null)[], removedIndex: number): number | null {
  if (remaining.length === 0) return null
  const start = Math.min(removedIndex, remaining.length - 1)
  if (typeof remaining[start] !== 'number') return start
  return findNextUnassignedIndex(remaining, start)
}
