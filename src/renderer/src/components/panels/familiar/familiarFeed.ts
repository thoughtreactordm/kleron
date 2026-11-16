/**
 * The Summary feed's shape, shared by the thread that shows it (FamiliarInbox)
 * and the glyph badge that counts what's unread in it. A run's pending
 * approvals, a chain's open step runs (spec-familiar-chains §4.8) and the open
 * runs a request started (spec-familiar-sidekick §4.1) follow their card as
 * messages of their own; decided approvals and settled runs fold into the
 * card, and so does every run a resume took over, into the run that took it
 * over. A folded card is never on screen by itself, so it is never counted.
 */
import {
  chainRunIds,
  isSettledRun,
  type FamiliarFeedCard as FeedCard,
  type FamiliarProposal,
  type RunState
} from '@shared/familiar/types'

export interface FeedEntry {
  card: FeedCard
  approvals: FeedCard[]
  /** A chain card's step runs, or the runs a request card started. */
  steps: FeedEntry[]
  /** Runs a resume took over, which fold into the run that took them over. */
  earlier: FeedCard[]
}

/** One message in the thread, oldest first. */
export interface FeedRow {
  card: FeedCard
  /** Decided approvals, for its Tell me more. */
  approvals: FeedCard[]
  /** Settled step runs, for its Tell me more. */
  settled: FeedCard[]
  /** When its entry's latest news landed: the day it sits under. */
  at: number
}

const LIVE_STATES: ReadonlySet<RunState> = new Set(['queued', 'running', 'waiting-approval'])

const oldestFirst = (a: FeedCard, b: FeedCard): number => a.updatedAt - b.updatedAt

export const isProposalCard = (card: FeedCard): card is FeedCard & { proposal: FamiliarProposal } =>
  card.kind === 'proposal' && card.proposal != null

/** A request's thread; a card from before requests (`steer`) reads as a single-turn one. */
export const isRequestCard = (card: FeedCard): boolean =>
  card.kind === 'request' || card.kind === 'steer'

const isPending = (approval: FeedCard): boolean => approval.item?.kind === 'approval'

/**
 * Whether a message shows as unread, and so is read once it's seen. A pinned
 * brief stays unread until you mark it so, and the digest only when you read it.
 */
export function showsUnread(card: FeedCard): boolean {
  if (card.readAt != null) return false
  if (card.approvalId || isProposalCard(card)) return true
  if (isRequestCard(card)) return !card.pinned
  return card.kind !== 'digest'
}

/** Top-level cards, each with its run's approvals and its chain's or request's runs. */
export function feedEntries(cards: readonly FeedCard[]): FeedEntry[] {
  const runCardOf = new Map(
    cards.flatMap((c) => (c.kind === 'run' && c.runId ? [[c.runId, c] as const] : []))
  )
  const requests = new Set(cards.filter(isRequestCard).map((c) => c.id))
  // A run card under the chain card whose chain took it, or the request that started it.
  const parentOf = new Map<string, string>()
  for (const card of cards) {
    if (card.kind === 'run' && card.runId && requests.has(card.run?.requestId ?? '')) {
      parentOf.set(card.runId, card.run!.requestId!)
    }
    if (card.kind !== 'chain' || !card.chain) continue
    for (const runId of chainRunIds(card.chain.chain)) {
      if (runCardOf.has(runId)) parentOf.set(runId, card.id)
    }
  }
  // A resumed run's card folds into the card of the run that took it over, so
  // a run stopped by approvals and resumed reads as one message.
  const takenOverBy = (card: FeedCard): FeedCard | undefined => {
    const rec = card.run?.recovery
    return rec?.resolution === 'resumed' && rec.resumedBy ? runCardOf.get(rec.resumedBy) : undefined
  }
  const latestOf = (card: FeedCard): FeedCard => {
    const seen = new Set([card])
    let at = card
    for (let next = takenOverBy(at); next && !seen.has(next); next = takenOverBy(at)) {
      seen.add(next)
      at = next
    }
    return at
  }
  const nested = new Map<string, FeedCard[]>()
  const steps = new Map<string, FeedCard[]>()
  const earlier = new Map<string, FeedCard[]>()
  const top: FeedCard[] = []
  for (const card of cards) {
    const parentId = card.kind === 'run' && card.runId ? parentOf.get(card.runId) : undefined
    const latest = card.kind === 'run' ? latestOf(card) : card
    const runCard = card.kind === 'action' && card.approvalId && runCardOf.get(card.runId ?? '')
    if (runCard) {
      // An approval follows its run's card into the run that took it over, or
      // it would fold away with it and leave its Allow nowhere.
      const runId = latestOf(runCard).runId!
      nested.set(runId, [...(nested.get(runId) ?? []), card])
    } else if (latest !== card) {
      earlier.set(latest.id, [...(earlier.get(latest.id) ?? []), card])
    } else if (parentId) {
      steps.set(parentId, [...(steps.get(parentId) ?? []), card])
    } else top.push(card)
  }
  const entry = (card: FeedCard): FeedEntry => ({
    card,
    approvals: (card.kind === 'run' && card.runId ? (nested.get(card.runId) ?? []) : []).sort(
      oldestFirst
    ),
    steps: (steps.get(card.id) ?? []).sort(oldestFirst).map(entry),
    earlier: (earlier.get(card.id) ?? []).sort(oldestFirst)
  })
  return top.map(entry)
}

/** An entry sits where its latest news is. */
function entryAt({ card, approvals, steps }: FeedEntry): number {
  return Math.max(card.updatedAt, ...approvals.map((a) => a.updatedAt), ...steps.map(entryAt))
}

/** A step run stays its own message while it needs you or is going. */
function isOpenStep({ card, approvals }: FeedEntry): boolean {
  return (
    card.item != null ||
    approvals.some((a) => a.item) ||
    (card.run != null && !isSettledRun(card.run) && LIVE_STATES.has(card.run.state))
  )
}

/** Every message the thread shows, oldest first; folded cards ride inside theirs. */
export function feedRows(entries: readonly FeedEntry[]): FeedRow[] {
  const rows: FeedRow[] = []
  for (const entry of [...entries].sort((a, b) => entryAt(a) - entryAt(b))) {
    const at = entryAt(entry)
    const row = (card: FeedCard, approvals: FeedCard[] = [], settled: FeedCard[] = []): void => {
      rows.push({ card, approvals, settled, at })
    }
    row(
      entry.card,
      entry.approvals.filter((a) => !isPending(a)),
      [
        ...entry.earlier,
        // A settled step brings the runs its resumes took over along with it.
        ...entry.steps.filter((s) => !isOpenStep(s)).flatMap((s) => [...s.earlier, s.card])
      ]
    )
    for (const approval of entry.approvals.filter(isPending)) row(approval)
    for (const step of entry.steps.filter(isOpenStep)) {
      row(
        step.card,
        step.approvals.filter((a) => !isPending(a)),
        step.earlier
      )
      for (const approval of step.approvals.filter(isPending)) row(approval)
    }
  }
  return rows
}

/** Messages the thread shows as unread, oldest first: what reading the feed clears. */
export function unreadFeedCards(cards: readonly FeedCard[]): FeedCard[] {
  return feedRows(feedEntries(cards)).flatMap((r) => (showsUnread(r.card) ? [r.card] : []))
}

/** How many messages the thread shows as unread: the glyph's badge. */
export function unreadFeedCount(cards: readonly FeedCard[]): number {
  return unreadFeedCards(cards).length
}
