// =============================================================================
// Plan composition (WS43-8, spec-spec-to-ship K10, K40, K43) — pure
// =============================================================================
// `kleron_plan_propose` checks a proposal and builds the spec body it will
// write in memory, every anchor resolved, before it touches the wiki: a
// refused proposal writes nothing. Block ids come from the same writer as
// `WikiService.ensureAnchor` (`addHeadingAnchor`), applied to the body the
// one write will carry.
// =============================================================================

import {
  PLAN_CARDS_MAX,
  PLAN_CARD_BODY_MAX,
  PLAN_MARKDOWN_MAX,
  type PlanCard,
  type PlanLane
} from '../../../shared/plans'
import {
  anchorSlug,
  blockIdsIn,
  freeBlockId,
  insertSection,
  locateAnchor,
  parseSpecRef,
  specRefOf,
  type WikiAnchorKind
} from '../../../shared/wikiAnchors'

/** A proposed card, as the tool takes it: `dependsOn` holds 1-based card numbers. */
export interface ProposedCard {
  title: string
  body: string
  anchor?: string
  lane: PlanLane
  dependsOn?: number[]
}

export interface PlanProposal {
  title: string
  markdown: string
  anchor?: string
  cards: ProposedCard[]
}

/** Why a proposal can't be taken as it stands, or null. Checked before any write. */
export function checkProposal(p: PlanProposal): string | null {
  if (!p.title.trim()) return 'Give the plan section a "title".'
  if (!p.markdown.trim()) return 'Write the plan itself in "markdown".'
  if (p.markdown.length > PLAN_MARKDOWN_MAX) {
    return `The plan is ${p.markdown.length} characters; keep it under ${PLAN_MARKDOWN_MAX}.`
  }
  if (!p.cards.length) return 'Propose at least one card.'
  if (p.cards.length > PLAN_CARDS_MAX) {
    return (
      `${p.cards.length} cards is more than one plan takes (${PLAN_CARDS_MAX}). Cut it into ` +
      'phases: plan the first phase now, and propose a card for planning the rest.'
    )
  }
  for (const [i, card] of p.cards.entries()) {
    const n = i + 1
    if (!card.title.trim()) return `Card ${n} has no title.`
    if (card.body.length > PLAN_CARD_BODY_MAX) {
      return `Card ${n}'s body is over ${PLAN_CARD_BODY_MAX} characters; put the detail in the plan.`
    }
    for (const dep of card.dependsOn ?? []) {
      if (!Number.isInteger(dep) || dep < 1 || dep >= n) {
        return (
          `Card ${n} depends on ${dep}: dependsOn takes the numbers of earlier cards in the ` +
          'list (1 is the first), so order the cards so each comes after what it waits on.'
        )
      }
    }
  }
  return null
}

/** A new doc's name for a plan with nowhere to go (K10): `plan-<slug>`, unused. */
export async function planDocName(
  spec: string,
  title: string,
  exists: (name: string) => Promise<boolean>
): Promise<string> {
  const asked = anchorSlug(spec)
  const base = asked.startsWith('plan-') ? asked : `plan-${anchorSlug(title)}`
  let name = base
  for (let n = 2; await exists(name); n++) name = `${base}-${n}`
  return name
}

export interface ComposeInput extends PlanProposal {
  /** The doc the section goes into, and its body as it stands ('' for a new one). */
  doc: string
  body: string
  /** Whether a ref's doc part names `doc` (by name or link). */
  isDoc(ref: string): Promise<boolean>
  /** Whether a ref into another doc resolves in this space's wiki. */
  resolvesElsewhere(ref: string): Promise<boolean>
}

export type ComposeResult =
  | { error: string }
  | {
      body: string
      /** The plan section's specRef. */
      anchor: string
      /** The section planned under, as a specRef. */
      under?: string
      cards: PlanCard[]
    }

/** An anchor's part after `#` when it names `doc`; the whole ref when it names another doc. */
type AnchorTarget = { local: string } | { elsewhere: string } | { error: string }

async function targetOf(raw: string, input: ComposeInput): Promise<AnchorTarget> {
  const a = raw.trim()
  if (!a.includes('#')) return { local: a }
  const ref = parseSpecRef(a)
  if (!ref)
    return { error: `"${raw}" isn't an anchor: use "^block-id", a decision id or a heading.` }
  if (await input.isDoc(ref.doc)) return { local: ref.kind === 'block' ? `^${ref.id}` : ref.id }
  return { elsewhere: specRefOf(ref.doc, ref.kind, ref.id) }
}

/** The body with the plan section in it, and every anchor as a specRef. */
export async function composePlan(input: ComposeInput): Promise<ComposeResult> {
  let body = input.body

  // The section to plan under: it must be in this doc.
  let under: { kind: WikiAnchorKind; id: string } | undefined
  if (input.anchor?.trim()) {
    const t = await targetOf(input.anchor, input)
    if ('error' in t) return t
    if ('elsewhere' in t) {
      return { error: `"${input.anchor}" is in another doc. Plan under a section of ${input.doc}.` }
    }
    const hit = locateAnchor(body, t.local)
    if (!hit)
      return { error: `There is no section "${input.anchor}" in ${input.doc} to plan under.` }
    body = hit.body
    under = { kind: hit.kind, id: hit.id }
  }

  const planId = freeBlockId(input.title.replace(/^#+\s*/, ''), [
    blockIdsIn(body),
    blockIdsIn(input.markdown)
  ])

  // Card anchors: a heading of the plan first, else a place in the doc as it
  // will stand, else another doc of this space's wiki.
  let markdown = input.markdown
  const refs: Array<string | null> = input.cards.map(() => null)
  const pending: Array<{ index: number; local: string }> = []
  for (const [i, card] of input.cards.entries()) {
    if (!card.anchor?.trim()) continue
    const t = await targetOf(card.anchor, input)
    if ('error' in t) return { error: `Card ${i + 1}: ${t.error}` }
    if ('elsewhere' in t) {
      if (!(await input.resolvesElsewhere(t.elsewhere))) {
        return {
          error: `Card ${i + 1} cites "${card.anchor}", which isn't in this space's wiki.`
        }
      }
      refs[i] = t.elsewhere
      continue
    }
    const inPlan = locateAnchor(markdown, t.local, new Set([...blockIdsIn(body), planId]))
    if (inPlan) {
      markdown = inPlan.body
      refs[i] = specRefOf(input.doc, inPlan.kind, inPlan.id)
    } else {
      pending.push({ index: i, local: t.local })
    }
  }

  const placed = insertSection(body, { under, title: input.title, id: planId, markdown })
  if (!placed) return { error: `The section "${input.anchor}" moved while planning; try again.` }
  body = placed.body

  for (const { index, local } of pending) {
    const hit = locateAnchor(body, local)
    if (!hit) {
      return {
        error:
          `Card ${index + 1} cites "${input.cards[index].anchor}", which is neither a heading ` +
          `of the plan nor a place in ${input.doc}.`
      }
    }
    body = hit.body
    refs[index] = specRefOf(input.doc, hit.kind, hit.id)
  }

  const anchor = specRefOf(input.doc, 'block', planId)
  return {
    body,
    anchor,
    ...(under ? { under: specRefOf(input.doc, under.kind, under.id) } : {}),
    cards: input.cards.map((card, i) => ({
      title: card.title.trim(),
      body: card.body,
      specRef: refs[i] ?? anchor,
      lane: card.lane,
      dependsOn: [...new Set(card.dependsOn ?? [])].map((n) => n - 1)
    }))
  }
}
