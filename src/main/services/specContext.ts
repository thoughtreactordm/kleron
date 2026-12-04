import type { KanbanCard } from '../../shared/kanban'
import { capExcerpt, type CardSpecContext, type SpecSectionContext } from '../../shared/specContext'
import { anchorTitle, parseSpecRef } from '../../shared/wikiAnchors'
import type { WikiService } from './WikiService'

/** The services a card's spec context reads, scoped to the card's PM root. */
export interface SpecContextDeps {
  wiki: Pick<WikiService, 'resolveAnchor'>
  getCard: (taskId: string) => Promise<KanbanCard | null>
}

/** Resolve one `specRef` to its section; null when the ref is malformed. */
export async function resolveSpecSection(
  ref: string,
  wiki: SpecContextDeps['wiki']
): Promise<SpecSectionContext | null> {
  const parsed = parseSpecRef(ref)
  if (!parsed) return null
  const hit = await wiki.resolveAnchor(ref)
  if (!hit.found) {
    return { ref, doc: parsed.doc, found: false, title: '', excerpt: '', truncated: false }
  }
  return {
    ref,
    doc: parsed.doc,
    found: true,
    title: anchorTitle(parsed.kind, parsed.id, hit.excerpt),
    ...capExcerpt(hit.excerpt)
  }
}

/**
 * Where a planning card's plan lives. The planner writes the plan section and
 * cites it on the planning card (K10, K47), so it is the card's `specRef`.
 */
function planRefOf(planningCard: KanbanCard): string | undefined {
  return planningCard.specRef
}

/**
 * A work card's spec context (K34): its cited section and, when it was cut by
 * a planning card, that card's plan section. Null when there is neither.
 */
export async function cardSpecContext(
  card: KanbanCard,
  deps: SpecContextDeps
): Promise<CardSpecContext | null> {
  const ctx: CardSpecContext = {}
  const spec = card.specRef ? await resolveSpecSection(card.specRef, deps.wiki) : null
  if (spec) ctx.spec = spec

  const planner = card.plannedFrom ? await deps.getCard(card.plannedFrom) : null
  const planRef = planner ? planRefOf(planner) : undefined
  // The same section twice adds nothing.
  if (planner && planRef && planRef !== card.specRef) {
    const plan = await resolveSpecSection(planRef, deps.wiki)
    if (plan) ctx.plan = { ...plan, taskId: planner.taskId }
  }

  // Seam (post-v1, I): a bound workstream's one-line ticket marker goes in ctx.ticket.
  return ctx.spec || ctx.plan || ctx.ticket ? ctx : null
}
