// familiar/chainSelect.ts — which card a chain works next (spec-familiar-chains
// CH3, §4.2). Pure and Electron-free: the engine reads the board fresh before
// every step and asks again, so cards added or edited mid-chain are seen.

import {
  KANBAN_PRIORITY_RANK,
  TRIAGE_STATUS,
  type KanbanCard,
  type KanbanColumn
} from '../../shared/kanban'
import type {
  ChainRunWindow,
  ChainStep,
  DirectiveSchedule,
  WorkstreamOwnership
} from '../../shared/familiar/types'
import { inWallWindow, wallMinute } from '../../shared/familiar/wallClock'

/** The label that always keeps a card for a human (CH1). */
export const VERIFICATION_LABEL = 'verification'

const REVIEW_COLUMN = 'in-review'
const DONE_COLUMN = 'done'

export interface ChainSelectInput {
  /** The owned workstream's tag. */
  workstream: string
  filter?: WorkstreamOwnership['filter']
  /** Every card on the board: a blocker can sit outside the workstream. */
  cards: KanbanCard[]
  columns: KanbanColumn[]
  /** The episode's steps so far. A card it already worked is never picked again. */
  steps: ChainStep[]
  /**
   * Cards someone else holds, from the bindings: a chat, or a Familiar run
   * outside this chain. They are left alone like human-only cards.
   */
  held: ReadonlySet<string>
  /** The access's human labels, besides `verification`. */
  humanLabels?: string[]
}

/**
 * `next` names the card to work and the planned order of the rest; `wait`
 * says what blocks every card left; `land` means only human-only cards, or
 * none, remain after at least one merge; `idle` means there's nothing to work
 * and nothing to land.
 */
export type ChainDecision =
  | { kind: 'next'; taskId: string; order: string[] }
  | { kind: 'wait'; reason: string }
  | { kind: 'land' }
  | { kind: 'idle' }

/** A card as a reason names it: its workstream id, else its title. */
function ref(card: KanbanCard): string {
  return card.workstreamId ?? `"${card.title}"`
}

function matchesFilter(card: KanbanCard, filter: ChainSelectInput['filter']): boolean {
  if (filter?.labels?.length && !filter.labels.some((l) => card.labels.includes(l))) return false
  return !filter?.excludeLabels?.some((l) => card.labels.includes(l))
}

/** Columns before in-review, by their place on the board; a board without one stops at Done. */
function openColumns(input: ChainSelectInput): Map<string, number> {
  const columns = [...input.columns].sort((a, b) => a.order - b.order)
  const stop = columns.findIndex((c) => c.id === REVIEW_COLUMN)
  const end = stop >= 0 ? stop : columns.findIndex((c) => c.id === DONE_COLUMN)
  return new Map(
    columns.slice(0, end >= 0 ? end : columns.length).map((c, i) => [c.id, i] as const)
  )
}

/** The workstream's cards the chain may still work: open, unworked, not human-only or held. */
function remainingCards(input: ChainSelectInput, open: Map<string, number>): KanbanCard[] {
  const worked = new Set(input.steps.map((s) => s.taskId))
  const human = new Set([VERIFICATION_LABEL, ...(input.humanLabels ?? [])])
  return input.cards.filter(
    (c) =>
      c.workstream === input.workstream &&
      c.status !== TRIAGE_STATUS &&
      open.has(c.status) &&
      !worked.has(c.taskId) &&
      matchesFilter(c, input.filter) &&
      !c.labels.some((l) => human.has(l)) &&
      !input.held.has(c.taskId)
  )
}

/** The workstream's open, unworked cards only you take (§4.2), which the land PR lists. */
export function humanOnlyCards(input: ChainSelectInput): KanbanCard[] {
  const open = openColumns(input)
  const worked = new Set(input.steps.map((s) => s.taskId))
  const human = new Set([VERIFICATION_LABEL, ...(input.humanLabels ?? [])])
  return input.cards.filter(
    (c) =>
      c.workstream === input.workstream &&
      c.status !== TRIAGE_STATUS &&
      open.has(c.status) &&
      !worked.has(c.taskId) &&
      matchesFilter(c, input.filter) &&
      c.labels.some((l) => human.has(l))
  )
}

/**
 * The cards left in the chain that depend on `taskId`, by ref (CH7): Skip
 * card is refused while there are any, since they'd wait on it for good.
 */
export function chainDependents(input: ChainSelectInput, taskId: string): string[] {
  return remainingCards(input, openColumns(input))
    .filter((c) => c.dependsOn?.includes(taskId))
    .map(ref)
}

export function chainSelect(input: ChainSelectInput): ChainDecision {
  const open = openColumns(input)
  const byId = new Map(input.cards.map((c) => [c.taskId, c]))
  const merged = new Set(input.steps.filter((s) => s.outcome === 'merged').map((s) => s.taskId))

  // A card that's gone blocks nothing.
  const satisfied = (id: string): boolean => {
    const card = byId.get(id)
    return !card || card.status === DONE_COLUMN || merged.has(id)
  }
  const blockersOf = (card: KanbanCard): string[] =>
    [...new Set(card.dependsOn ?? [])].filter((id) => id !== card.taskId && !satisfied(id))

  const work = remainingCards(input, open)
  // Priority (urgent first), then the column nearest in-review, then the card's order.
  const rank = (a: KanbanCard, b: KanbanCard): number =>
    KANBAN_PRIORITY_RANK[b.priority] - KANBAN_PRIORITY_RANK[a.priority] ||
    open.get(b.status)! - open.get(a.status)! ||
    a.order - b.order ||
    a.taskId.localeCompare(b.taskId)
  work.sort(rank)

  // Topological order: a card is ready once each blocker is satisfied or planned before it.
  const order: string[] = []
  const planned = new Set<string>()
  const pending = new Set(work)
  for (;;) {
    const ready = [...pending].find((c) => blockersOf(c).every((id) => planned.has(id)))
    if (!ready) break
    order.push(ready.taskId)
    planned.add(ready.taskId)
    pending.delete(ready)
  }
  // The first card planned had nothing to wait for, so it's eligible now.
  if (order.length) return { kind: 'next', taskId: order[0], order }
  if (work.length) return { kind: 'wait', reason: waitReason(work, byId, blockersOf) }
  return merged.size ? { kind: 'land' } : { kind: 'idle' }
}

/**
 * Everything the chain would work, for Assign's preview and the Chains section
 * (§4.8): `chainSelect`'s order, the cards it can't reach yet, and the cards
 * only you take.
 */
export function chainPlan(input: ChainSelectInput): {
  order: KanbanCard[]
  blocked: KanbanCard[]
  humanOnly: KanbanCard[]
  waitReason?: string
} {
  const decision = chainSelect(input)
  const byId = new Map(input.cards.map((c) => [c.taskId, c]))
  const order = decision.kind === 'next' ? decision.order.map((id) => byId.get(id)!) : []
  const planned = new Set(order)
  return {
    order,
    blocked: remainingCards(input, openColumns(input))
      .filter((c) => !planned.has(c))
      .sort((a, b) => a.order - b.order),
    humanOnly: humanOnlyCards(input),
    ...(decision.kind === 'wait' && { waitReason: decision.reason })
  }
}

/** Why no card is eligible: a dependency cycle, else the top card's blockers. */
function waitReason(
  blocked: KanbanCard[],
  byId: Map<string, KanbanCard>,
  blockersOf: (card: KanbanCard) => string[]
): string {
  const cycle = findCycle(blocked, byId, blockersOf)
  if (cycle) {
    const names = cycle.map((id) => ref(byId.get(id)!))
    return (
      `${names.join(' → ')} depend on each other in a cycle. ` +
      'Remove one of those dependencies to let the chain go on.'
    )
  }
  const top = blocked[0]
  const on = blockersOf(top).map((id) => {
    const b = byId.get(id)!
    return `${ref(b)} (${b.status})`
  })
  const more = blocked.length - 1
  return (
    `${ref(top)} waits on ${on.join(', ')}` +
    (more > 0 ? `, and ${more} more card${more === 1 ? '' : 's'} are blocked` : '')
  )
}

/** A dependency cycle through unsatisfied cards that one of `from` reaches, closed. */
function findCycle(
  from: KanbanCard[],
  byId: Map<string, KanbanCard>,
  blockersOf: (card: KanbanCard) => string[]
): string[] | null {
  const done = new Set<string>()
  const path: string[] = []
  const onPath = new Set<string>()
  const visit = (id: string): string[] | null => {
    if (onPath.has(id)) return [...path.slice(path.indexOf(id)), id]
    if (done.has(id)) return null
    const card = byId.get(id)
    if (!card) return null
    path.push(id)
    onPath.add(id)
    for (const next of blockersOf(card)) {
      const found = visit(next)
      if (found) return found
    }
    path.pop()
    onPath.delete(id)
    done.add(id)
    return null
  }
  for (const card of from) {
    const found = visit(card.taskId)
    if (found) return found
  }
  return null
}

/**
 * Why the ownership's run window holds a step's start right now, or null.
 * Working hours come from the directive's schedule; a window that needs them
 * waits until they're set.
 */
export function runWindowHold(
  window: ChainRunWindow,
  schedule: DirectiveSchedule | null,
  now: number
): string | null {
  if (window === 'any') return null
  const hours = schedule?.workingHours
  if (!schedule || !hours) {
    return (
      `This workstream runs ${window === 'working-hours' ? 'in' : 'outside'} working hours, ` +
      "and the directive has none. Set them in the directive's schedule."
    )
  }
  const inside = inWallWindow(wallMinute(now, schedule.timezone), hours)
  if (window === 'working-hours' && !inside) {
    return `Waiting for working hours (${hours.start}–${hours.end})`
  }
  if (window === 'outside-working-hours' && inside) {
    return `Waiting for working hours to end at ${hours.end}`
  }
  return null
}
