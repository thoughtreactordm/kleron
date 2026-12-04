// =============================================================================
// Answering a pending plan (WS43-10, spec-spec-to-ship K41, K47)
// =============================================================================
// Approve cuts the ticked cards in one batch and closes the planning card into
// Done with `planned` filled in. Reject keeps the plan section, marked
// rejected, and sends the planning card back to Backlog with the note. Both
// take the plan out of the pending store first and put it back on a failure,
// so a retry starts from where the owner left it and never cuts twice. The
// plan leaves the store before the first await, so a second answer to the same
// plan, sent while the first is still writing, is refused.
// =============================================================================

import { DONE_STATUS, type KanbanCard } from '../../../shared/kanban'
import {
  PLAN_LANES,
  type PendingPlan,
  type PlanApprovalView,
  type PlanPick
} from '../../../shared/plans'
import { markSectionRejected, parseSpecRef } from '../../../shared/wikiAnchors'
import type { KanbanService } from '../KanbanService'
import type { WikiService } from '../WikiService'
import type { PendingPlanStore } from './planStore'

/** Where a rejected planning card goes back to (K41). */
export const REJECTED_PLAN_STATUS = 'backlog'

export interface PlanDecisionDeps {
  kanban: KanbanService
  wiki: WikiService
  store: PendingPlanStore
}

/** How the plan `planId` for card `taskId` stands, for the approval component. */
export async function planApprovalView(
  deps: PlanDecisionDeps,
  taskId: string,
  planId: string
): Promise<PlanApprovalView> {
  const pending = deps.store.get(taskId)
  if (pending?.id === planId) return { state: 'pending', plan: pending }
  if (pending) return { state: 'replaced' }
  const card = await deps.kanban.getCard(taskId)
  if (card?.status === DONE_STATUS && card.planned?.length) {
    return { state: 'approved', planned: card.planned }
  }
  return { state: 'closed' }
}

/** The card's pending plan, when it is still `planId`; throws a reason the owner can act on otherwise. */
function pendingPlan(store: PendingPlanStore, taskId: string, planId: string): PendingPlan {
  const plan = store.get(taskId)
  if (!plan) throw new Error('This plan was already answered.')
  if (plan.id !== planId) throw new Error('A newer plan replaced this one. Answer that one.')
  return plan
}

/** Run `fn` with the plan out of the store; a failure puts it back, so the plan can be answered again. */
async function withPlanTaken<T>(
  store: PendingPlanStore,
  plan: PendingPlan,
  fn: () => Promise<T>
): Promise<T> {
  store.remove(plan.taskId)
  try {
    return await fn()
  } catch (err) {
    store.put(plan)
    throw err
  }
}

/**
 * Cut the ticked cards (K41) and close the planning card (K47). Cards go in
 * plan order with `plannedFrom`, `specRef`, the planning card's `workstream`
 * and `dependsOn` mapped to the new taskIds (a wait on an unticked card is
 * dropped). The batch is all or nothing: a failure deletes what it made.
 */
export async function approvePlan(
  deps: PlanDecisionDeps,
  input: { taskId: string; planId: string; picks: PlanPick[] }
): Promise<{ plan: PendingPlan; created: KanbanCard[] }> {
  const plan = pendingPlan(deps.store, input.taskId, input.planId)

  const lanes = new Map<number, PlanPick['lane']>()
  for (const pick of input.picks) {
    if (!Number.isInteger(pick.index) || !plan.cards[pick.index]) {
      throw new Error(`The plan has no card ${pick.index + 1}.`)
    }
    if (!PLAN_LANES.includes(pick.lane))
      throw new Error(`"${pick.lane}" isn't a lane a plan cuts into.`)
    lanes.set(pick.index, pick.lane)
  }
  if (!lanes.size) throw new Error('Tick at least one card, or reject the plan.')

  return withPlanTaken(deps.store, plan, async () => {
    const planning = await deps.kanban.getCard(plan.taskId)
    if (!planning) throw new Error('The planning card is gone from the board.')
    const created: KanbanCard[] = []
    const idOf = new Map<number, string>()
    try {
      for (const [index, card] of plan.cards.entries()) {
        const lane = lanes.get(index)
        if (!lane) continue
        const dependsOn = card.dependsOn.flatMap((i) => idOf.get(i) ?? [])
        const made = await deps.kanban.createCard({
          title: card.title,
          body: card.body,
          status: lane,
          specRef: card.specRef,
          plannedFrom: plan.taskId,
          ...(planning.workstream ? { workstream: planning.workstream } : {}),
          ...(dependsOn.length ? { dependsOn } : {})
        })
        created.push(made)
        idOf.set(index, made.taskId)
      }
      await deps.kanban.moveCard(plan.taskId, DONE_STATUS)
      await deps.kanban.updateCard(plan.taskId, { planned: created.map((c) => c.taskId) })
    } catch (err) {
      await restoreStatus(deps.kanban, planning)
      const orphans = await rollBack(deps.kanban, created)
      if (orphans.length) {
        throw new Error(
          `${errText(err)} Kleron couldn't take back ${orphans.length} of the cards it made ` +
            `(${orphans.join(', ')}); delete them before you approve again.`
        )
      }
      throw err
    }
    return { plan, created }
  })
}

/** Delete the cards a failed batch made; the taskIds it couldn't delete. */
async function rollBack(kanban: KanbanService, created: KanbanCard[]): Promise<string[]> {
  const left: string[] = []
  for (const card of created) {
    let gone = false
    try {
      gone = (await kanban.deleteCard(card.taskId)) || !(await kanban.getCard(card.taskId))
    } catch (err) {
      console.warn('[plans] could not roll back a planned card', { taskId: card.taskId, err })
    }
    if (!gone) left.push(card.workstreamId ?? card.taskId)
  }
  return left
}

/** Put a planning card a failed approval moved back where it was. */
async function restoreStatus(kanban: KanbanService, planning: KanbanCard): Promise<void> {
  try {
    if ((await kanban.getCard(planning.taskId))?.status !== planning.status) {
      await kanban.moveCard(planning.taskId, planning.status, planning.order)
    }
  } catch (err) {
    console.warn('[plans] could not move the planning card back', { taskId: planning.taskId, err })
  }
}

/**
 * Turn the plan down (K41): the section stays in the spec marked rejected,
 * with `note`; the planning card goes back to Backlog with the note appended.
 */
export async function rejectPlan(
  deps: PlanDecisionDeps,
  input: { taskId: string; planId: string; note: string }
): Promise<{ plan: PendingPlan }> {
  const note = input.note.trim()
  if (!note) throw new Error('Say why, so the next plan can do better.')
  const plan = pendingPlan(deps.store, input.taskId, input.planId)

  return withPlanTaken(deps.store, plan, async () => {
    const planning = await deps.kanban.getCard(plan.taskId)
    if (!planning) throw new Error('The planning card is gone from the board.')
    // The spec first: marking is idempotent, so a retry after a card failure is safe.
    const id = parseSpecRef(plan.anchor)?.id
    const doc = await deps.wiki.read(plan.spec)
    const marked = doc && id ? markSectionRejected(doc.body, id, note) : null
    if (marked === null) {
      // Edited out by hand: nothing left to mark.
      console.warn('[plans] rejected plan section not found', {
        spec: plan.spec,
        anchor: plan.anchor
      })
    } else if (marked !== doc!.body) {
      await deps.wiki.update(plan.spec, { body: marked })
    }
    const body = [
      planning.body.trimEnd(),
      `**Plan rejected** ([[${plan.anchor}|${plan.title}]]): ${note}`
    ]
      .filter(Boolean)
      .join('\n\n')
    await deps.kanban.updateCard(plan.taskId, { status: REJECTED_PLAN_STATUS, body })
    return { plan }
  })
}

function errText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  return /[.!?]$/.test(msg) ? msg : `${msg}.`
}
