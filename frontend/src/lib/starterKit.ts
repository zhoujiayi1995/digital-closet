import { isStylableItem } from './slots'

export const STARTER_TOTAL = 8

export function starterProgress(categories: { id: number; count: number }[], hasWorn = false, target = STARTER_TOTAL) {
  const count = (id: number) => categories.find((c) => c.id === id)?.count ?? 0
  const total = categories.filter((c) => c.id < 800).reduce((sum, c) => sum + c.count, 0)
  const combinations = count(400) + count(100) * count(200)
  const ready = combinations > 0
  const missing = count(100) ? '下装' : count(200) ? '上装' : '上装和下装，或一件连体装'
  const phase = !ready ? 'collect' : !hasWorn ? 'wear' : total < target ? 'grow' : 'explore'
  return { total, ready, missing, phase, target, combinations, hasDress: count(400) > 0 }
}

export type StarterProgress = ReturnType<typeof starterProgress>

// Walk all complete base looks without allocating a Cartesian product.
export function starterLook<T extends { category?: { id?: number; slot: string }; status?: string }>(items: T[], index: number) {
  const stylable = items.filter(isStylableItem)
  const slot = (key: string) => stylable.filter((i) => i.category?.slot === key)
  const tops = slot('top')
  const bottoms = slot('bottom')
  const dresses = slot('onepiece')
  const count = dresses.length + tops.length * bottoms.length
  if (!count) return []
  const position = index % count
  if (position < dresses.length) return [dresses[position]]
  const pair = position - dresses.length
  return [tops[pair % tops.length], bottoms[Math.floor(pair / tops.length)]]
}
