// Ordered id lists split into named groups (the routing tier ladder; a single-group list
// is the same shape with one key). Pure, so the drag and menu paths share one move rule.

export type OrderedGroups<G extends string> = Record<G, readonly string[]>

/** The group holding `id`, if any. */
export function groupOf<G extends string>(groups: OrderedGroups<G>, id: string): G | undefined {
  return (Object.keys(groups) as G[]).find((g) => groups[g].includes(id))
}

/**
 * Moves `id` into `to`, before the item now at `index` (`null` appends). Indices are read
 * against the lists as they are before the move, so "drop before row i" needs no
 * adjustment by the caller. Returns fresh arrays; an unknown id returns the input copied.
 */
export function moveInGroups<G extends string>(
  groups: OrderedGroups<G>,
  id: string,
  to: G,
  index: number | null
): Record<G, string[]> {
  const next = Object.fromEntries(
    (Object.keys(groups) as G[]).map((g) => [g, [...groups[g]]])
  ) as Record<G, string[]>
  const from = groupOf(groups, id)
  if (!from) return next
  const fromIdx = next[from].indexOf(id)
  next[from].splice(fromIdx, 1)
  let at = index ?? next[to].length
  if (from === to && index !== null && fromIdx < index) at -= 1
  next[to].splice(Math.max(0, Math.min(at, next[to].length)), 0, id)
  return next
}

/** Removes `id` from whichever group holds it. */
export function removeFromGroups<G extends string>(
  groups: OrderedGroups<G>,
  id: string
): Record<G, string[]> {
  return Object.fromEntries(
    (Object.keys(groups) as G[]).map((g) => [g, groups[g].filter((x) => x !== id)])
  ) as Record<G, string[]>
}
