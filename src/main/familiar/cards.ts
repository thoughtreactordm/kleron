// familiar/cards.ts — the Summary feed's cards, derived from what the inbox
// and the runs table already say (spec-familiar-summary S4, S5, S7, §4.3).
//
// One source for the feed: every inbox item and every live run maps to a card
// in `familiar_cards`, and the host writes each card's update from what it
// knows (goal, state, stop reason). Agent and supervisor updates land on the
// same cards later. Re-deriving is idempotent: an unchanged update is dropped.

import type {
  Approval,
  FamiliarCard,
  FamiliarCardUpdate,
  FamiliarFeedCard,
  InboxItem,
  Run
} from '../../shared/familiar/types'
import { isSupervisorRun, runCardId } from '../../shared/familiar/types'
import type { CardDraft, FamiliarStore } from './store'

/** Cards the feed lists. */
export const FEED_CARD_LIMIT = 100

/** A host update's body is clipped to this many characters; the full text is a click away. */
const BODY_MAX = 600

/** The runs that have a living card without an inbox item: they're working, or about to. */
const LIVE_RUN_STATES = ['queued', 'running', 'waiting-approval'] as const

type Words = Omit<FamiliarCardUpdate, 'at' | 'author'>

type CardStore = Pick<
  FamiliarStore,
  'getRun' | 'getApproval' | 'listRuns' | 'listCards' | 'upsertCard'
>

export interface CardSyncDeps {
  store: CardStore
  /** Today's inbox, as the host enriches it. */
  inbox: InboxItem[]
  /** A run's goal in words (its card's title); null falls back to the job or the ref. */
  goalTitle?: (run: Run) => string | null
}

function clip(text: string | null | undefined): string | undefined {
  const t = text?.trim()
  if (!t) return undefined
  return t.length > BODY_MAX ? `${t.slice(0, BODY_MAX - 1)}…` : t
}

/** A run's goal in words: what it was told, its card's title, its job or its ref. */
export function goalOf(run: Run, title?: string | null): string {
  // A coordinator turn's text is the host's line, not something the owner said.
  if (run.recovery?.supervise?.coordinate) return 'the chain coordinator'
  const told = run.recovery?.supervise?.text.replace(/\s+/g, ' ').trim()
  if (told) return `“${told.length > 80 ? `${told.slice(0, 79)}…` : told}”`
  return title ?? run.job?.title ?? run.goalRef ?? `a ${run.trigger} run`
}

/** What the host can say about a run from its row alone. */
export function runWords(run: Run, title?: string | null): Words {
  const goal = goalOf(run, title)
  const rec = run.recovery
  const reason = clip(rec?.blocked ?? rec?.stopReason)
  switch (rec?.resolution) {
    case 'resumed':
      return { headline: `Resumed: ${goal}`, body: 'A new run picked it up.' }
    case 'discarded':
      return { headline: `Discarded: ${goal}` }
    case 'continued':
      return { headline: `Continued in chat: ${goal}` }
    case 'skipped':
      return { headline: `Skipped: ${goal}` }
  }
  switch (run.state) {
    case 'queued':
      return { headline: `Queued: ${goal}` }
    case 'running':
      return { headline: `Working on ${goal}` }
    case 'waiting-approval':
      return { headline: `Waiting for your approval: ${goal}` }
    case 'done':
      return { headline: `Done: ${goal}`, ...(clip(run.summary) && { body: clip(run.summary) }) }
    case 'failed':
      return {
        headline: `Failed: ${goal}`,
        ...((reason ?? clip(run.summary)) && { body: reason ?? clip(run.summary) })
      }
    case 'parked':
    case 'interrupted':
      return { headline: `Stopped: ${goal}`, ...(reason && { body: reason }) }
  }
}

/** When the state a run's words describe began. */
export function runStateAt(run: Run): number {
  if (run.finishedAt != null) return run.finishedAt
  if (run.state === 'queued') return run.createdAt
  return run.startedAt ?? run.createdAt
}

const DECIDED: Record<Exclude<Approval['status'], 'pending'>, string> = {
  approved: 'Approved',
  denied: 'Denied',
  expired: 'Expired'
}

export function approvalWords(approval: Approval): Words {
  if (approval.status === 'pending') {
    return { headline: approval.summary, next: 'Approve or deny it.' }
  }
  return { headline: `${DECIDED[approval.status]}: ${approval.summary}` }
}

/** The brief's first paragraph that isn't a heading, as the digest card's body. */
function briefExcerpt(markdown: string): string | undefined {
  const para = markdown
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .find((p) => p && !p.startsWith('#'))
  return clip(para)
}

/** What a stopped run's inbox actions ask of you, in words. */
function nextFor(item: InboxItem): string | undefined {
  const a = new Set(item.actions)
  if (a.has('retry') && a.has('skip-card')) return 'Retry it, skip the card or continue it in chat.'
  if (a.has('mark-done')) return 'Mark the episode cards Done.'
  if (a.has('retry')) return 'Retry the landing or stop the chain.'
  if (a.has('resume')) {
    return a.has('continue') ? 'Resume, discard or continue it in chat.' : 'Resume or discard it.'
  }
  if (a.has('run-now')) return 'Run it now or skip it.'
  return undefined
}

/** A draft for a run's living card. */
function runDraft(run: Run, words: Words, at: number): CardDraft {
  return {
    id: runCardId(run.id),
    kind: 'run',
    runId: run.id,
    mandateId: run.mandateId,
    createdAt: run.createdAt,
    update: { at, author: 'host', ...words }
  }
}

interface Derived {
  draft: CardDraft
  item: InboxItem | null
}

/**
 * The cards today's inbox and live runs map to, one per card id. An approval
 * becomes an action card under its run's card, which it also derives; a chain
 * parked on a failed step is its step run's card; a brief is the digest.
 */
export function deriveCards(
  inbox: InboxItem[],
  liveRuns: Run[],
  lookupRun: (id: string) => Run | null,
  goalTitle: (run: Run) => string | null = () => null
): Derived[] {
  const out = new Map<string, Derived>()
  // First wins, except that a card with an inbox item beats one derived without.
  const put = (d: Derived): void => {
    const had = out.get(d.draft.id)
    if (!had || (!had.item && d.item)) out.set(d.draft.id, d)
  }
  const putRun = (run: Run, item: InboxItem | null, title = goalTitle(run)): void => {
    const words = runWords(run, title)
    const next = item && nextFor(item)
    put({ draft: runDraft(run, { ...words, ...(next && { next }) }, runStateAt(run)), item })
  }

  for (const item of inbox) {
    switch (item.kind) {
      case 'run':
        putRun(item.run, item)
        break
      case 'chain': {
        const body = clip(item.step.failure?.output ?? item.step.reason)
        const words = runWords(item.run, item.card?.title ?? goalTitle(item.run))
        const next = nextFor(item)
        put({
          draft: runDraft(
            item.run,
            { ...words, ...(body && { body }), ...(next && { next }) },
            item.createdAt
          ),
          item
        })
        break
      }
      case 'approval': {
        const { approval } = item
        const run = lookupRun(approval.runId)
        put({
          draft: {
            id: item.id,
            kind: 'action',
            runId: approval.runId,
            mandateId: run?.mandateId ?? null,
            approvalId: approval.id,
            createdAt: approval.createdAt,
            update: { at: approval.createdAt, author: 'host', ...approvalWords(approval) }
          },
          item
        })
        if (run) putRun(run, null)
        break
      }
      case 'episode': {
        const { chain } = item
        const landRun = chain.landing?.runIds.at(-1) ?? null
        const body = clip(chain.landing?.failure?.output ?? chain.waitReason)
        const next = nextFor(item)
        put({
          draft: {
            id: item.id,
            kind: 'action',
            runId: landRun,
            mandateId: (landRun && lookupRun(landRun)?.mandateId) || null,
            createdAt: item.createdAt,
            update: {
              at: item.createdAt,
              author: 'host',
              headline:
                chain.status === 'landed'
                  ? `Episode ${item.episode} landed: ${chain.phaseBranch}`
                  : `Episode ${item.episode} stopped landing: ${chain.phaseBranch}`,
              ...(body && { body }),
              ...(next && { next })
            }
          },
          item
        })
        break
      }
      case 'catch-up':
        put({
          draft: {
            id: item.id,
            kind: 'action',
            runId: null,
            mandateId: null,
            createdAt: item.offer.offeredAt,
            update: {
              at: item.offer.offeredAt,
              author: 'host',
              headline: `Missed: ${item.offer.label}`,
              next: nextFor(item) ?? 'Run it now or skip it.'
            }
          },
          item
        })
        break
      case 'brief': {
        const body = briefExcerpt(item.brief.markdown)
        put({
          draft: {
            id: item.id,
            kind: 'digest',
            runId: null,
            mandateId: null,
            createdAt: item.brief.createdAt,
            update: {
              at: item.brief.createdAt,
              author: 'host',
              headline: `Brief for ${item.brief.day}`,
              ...(body && { body })
            }
          },
          item
        })
        break
      }
    }
  }
  // A live supervisor turn's card already says what it was told; its own update follows.
  for (const run of liveRuns) if (!isSupervisorRun(run)) putRun(run, null)
  return [...out.values()]
}

/**
 * A card nothing in the inbox or live runs stands for any more: its run
 * finished or was resolved, or its approval was decided. Null when the host
 * has nothing new to say (a catch-up or episode that was acted on, a digest).
 */
function settleDraft(
  card: FamiliarCard,
  store: CardStore,
  goalTitle: (run: Run) => string | null
): CardDraft | null {
  if (card.kind === 'run' && card.runId) {
    const run = store.getRun(card.runId)
    return run ? runDraft(run, runWords(run, goalTitle(run)), runStateAt(run)) : null
  }
  if (card.kind === 'action' && card.approvalId) {
    const approval = store.getApproval(card.approvalId)
    if (!approval || approval.status === 'pending') return null
    return {
      id: card.id,
      kind: 'action',
      runId: card.runId,
      mandateId: card.mandateId,
      approvalId: approval.id,
      createdAt: card.createdAt,
      update: {
        at: approval.decidedAt ?? approval.createdAt,
        author: 'host',
        ...approvalWords(approval)
      }
    }
  }
  return null
}

/**
 * Bring the stored cards up to date with the inbox and the runs table, then
 * list the feed: today's unread digest pinned first, then the most recently
 * updated cards. Each card carries the inbox item it stands for and its run.
 */
export function syncCards(deps: CardSyncDeps, limit = FEED_CARD_LIMIT): FamiliarFeedCard[] {
  const { store, inbox } = deps
  const goalTitle = deps.goalTitle ?? (() => null)
  const runs = new Map<string, Run | null>()
  const lookupRun = (id: string): Run | null => {
    if (!runs.has(id)) runs.set(id, store.getRun(id))
    return runs.get(id) ?? null
  }
  const liveRuns = store.listRuns({ states: [...LIVE_RUN_STATES] })
  for (const run of liveRuns) runs.set(run.id, run)

  const live = new Map<string, { card: FamiliarCard; item: InboxItem | null }>()
  for (const { draft, item } of deriveCards(inbox, liveRuns, lookupRun, goalTitle)) {
    const { card } = store.upsertCard(draft)
    live.set(card.id, { card, item })
  }
  for (const card of store.listCards(limit)) {
    if (live.has(card.id)) continue
    const draft = settleDraft(card, store, goalTitle)
    if (draft) store.upsertCard(draft)
  }

  // Everything live is listed, however old; the rest fills up to `limit`.
  const listed = store.listCards(limit)
  const seen = new Set(listed.map((c) => c.id))
  const cards = [...listed, ...[...live.values()].map((l) => l.card).filter((c) => !seen.has(c.id))]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((card): FamiliarFeedCard => {
      const item = live.get(card.id)?.item ?? null
      return {
        ...card,
        pinned: card.kind === 'digest' && card.readAt == null && item != null,
        item,
        run: card.runId ? lookupRun(card.runId) : null
      }
    })
  // Stable: the pinned digest rises, everything else keeps its order.
  return [...cards.filter((c) => c.pinned), ...cards.filter((c) => !c.pinned)]
}
