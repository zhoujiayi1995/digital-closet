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

type StarterItem = { id: string; category?: { id?: number; slot: string }; status?: string }

function partitionStarterItems<T extends { category?: { id?: number; slot: string }; status?: string }>(items: T[]) {
  const stylable = items.filter(isStylableItem)
  const slot = (key: string) => stylable.filter((i) => i.category?.slot === key)
  return {
    stylable,
    tops: slot('top'),
    bottoms: slot('bottom'),
    dresses: slot('onepiece'),
  }
}

function pickRandom<T>(list: T[], rng: () => number): T {
  const raw = Math.floor(rng() * list.length)
  return list[Math.max(0, Math.min(raw, list.length - 1))]
}

// Walk all complete base looks without allocating a Cartesian product.
export function starterLook<T extends { category?: { id?: number; slot: string }; status?: string }>(items: T[], index: number) {
  const { tops, bottoms, dresses } = partitionStarterItems(items)
  const count = dresses.length + tops.length * bottoms.length
  if (!count) return []
  const position = ((index % count) + count) % count
  if (position < dresses.length) return [dresses[position]]
  const pair = position - dresses.length
  return [tops[pair % tops.length], bottoms[Math.floor(pair / tops.length)]]
}

export function resolveStarterLook<T extends StarterItem>(
  items: T[],
  pickedIds?: readonly string[] | null,
): T[] {
  if (!pickedIds?.length) return starterLook(items, 0)
  const { stylable } = partitionStarterItems(items)
  const byId = new Map(stylable.map((item) => [item.id, item]))
  const picked = pickedIds.map((id) => byId.get(id)).filter((item): item is T => Boolean(item))
  if (picked.length === 1 && picked[0].category?.slot === 'onepiece') return picked
  if (
    picked.length === 2 &&
    picked[0].category?.slot === 'top' &&
    picked[1].category?.slot === 'bottom'
  ) {
    return picked
  }
  return starterLook(items, 0)
}

// Pick a random complete look, changing every multi-item slot when possible.
export function randomStarterLook<T extends StarterItem>(
  items: T[],
  currentIds: readonly string[] = [],
  rng: () => number = Math.random,
): T[] {
  const { tops, bottoms, dresses } = partitionStarterItems(items)
  const hasSeparates = tops.length > 0 && bottoms.length > 0
  if (!dresses.length && !hasSeparates) return []

  const currentSet = new Set(currentIds)
  const currentIsSep = tops.some((t) => currentSet.has(t.id)) && bottoms.some((b) => currentSet.has(b.id))
  const otherDresses = dresses.filter((d) => !currentSet.has(d.id))
  const canPickOtherSep = hasSeparates && (!currentIsSep || tops.length > 1 || bottoms.length > 1)

  if (!otherDresses.length && !canPickOtherSep) {
    return starterLook(items, 0)
  }

  const nextTops = currentIsSep && tops.length > 1 ? tops.filter((t) => !currentSet.has(t.id)) : tops
  const nextBottoms = currentIsSep && bottoms.length > 1 ? bottoms.filter((b) => !currentSet.has(b.id)) : bottoms
  const candidateTops = nextTops.length ? nextTops : tops
  const candidateBottoms = nextBottoms.length ? nextBottoms : bottoms

  const dressWeight = otherDresses.length
  const sepWeight = canPickOtherSep ? Math.max(candidateTops.length, candidateBottoms.length) : 0
  const pickDress = dressWeight > 0 && (sepWeight === 0 || rng() * (dressWeight + sepWeight) < dressWeight)

  if (pickDress) return [pickRandom(otherDresses, rng)]
  return [pickRandom(candidateTops, rng), pickRandom(candidateBottoms, rng)]
}
