// familiar/cards.ts — the Summary feed's cards, derived from what the inbox
// and the runs table already say (spec-familiar-summary S4, S5, S7, §4.3).
//
// One source for the feed: every inbox item and every live run maps to a card
// in `familiar_cards`, and the host writes each card's update from what it
// knows (goal, state, stop reason). Agent and supervisor updates land on the
// same cards later. Re-deriving is idempotent: an unchanged update is dropped.
// A chain's landing has its own living card (spec-familiar-chains §4.8): its
// history as keyed host updates, with its parked or landing inbox item.

import type {
  Approval,
  Chain,
  ChainLandingFailure,
  FamiliarBrief,
  FamiliarCard,
  FamiliarCardUpdate,
  FamiliarFeedCard,
  FeedChain,
  InboxItem,
  Run
} from '../../shared/familiar/types'
import {
  briefRequestId,
  chainCardId,
  isDigestCard,
  isHostRun,
  isSupervisorRun,
  runCardId
} from '../../shared/familiar/types'
import { CARD_UPDATE_CAP, type CardDraft, type FamiliarStore } from './store'
import { requestRefilable } from './filing'

/** Cards the feed lists. */
export const FEED_CARD_LIMIT = 100

/** A host update's body is clipped to this many characters; the full text is a click away. */
const BODY_MAX = 600

/** The runs that have a living card without an inbox item: they're working, or about to. */
const LIVE_RUN_STATES = ['queued', 'running', 'waiting-approval'] as const

/** A landed chain with no card yet gets one for this long after it landed. */
const LANDED_CARD_MS = 7 * 24 * 60 * 60 * 1000

type Words = Omit<FamiliarCardUpdate, 'at' | 'author'>

type CardStore = Pick<
  FamiliarStore,
  'getRun' | 'getApproval' | 'getCard' | 'listRuns' | 'listCards' | 'upsertCard'
> &
  Partial<Pick<FamiliarStore, 'getDeferredForRequest'>>

/** What the host knows about a chain that its record doesn't say: the board and its notes. */
export interface ChainCardSource {
  accessId: string
  feed: FeedChain
  events: Omit<ChainEventDeps, 'now'>
}

export interface CardSyncDeps {
  store: CardStore
  /** Today's inbox, as the host enriches it. */
  inbox: InboxItem[]
  /** A run's goal in words (its card's title); null falls back to the job or the ref. */
  goalTitle?: (run: Run) => string | null
  /** Recent chains, newest first; each live or recent one has a card. */
  chains?: Chain[]
  /** A chain's card source; null when its ownership is gone. */
  describeChain?: (chain: Chain) => ChainCardSource | null
  now?: () => number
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
  return (
    title ?? run.recovery?.goal?.title ?? run.job?.title ?? run.goalRef ?? `a ${run.trigger} run`
  )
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

/** The narrative's first paragraph (an older brief's first that isn't a heading), as the digest card's body. */
function briefExcerpt(brief: FamiliarBrief): string | undefined {
  const para = (brief.narrative.trim() || brief.markdown)
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .find((p) => p && !p.startsWith('#'))
  return clip(para)
}

/** What a stopped run's inbox actions ask of you, in words. */
function nextFor(item: InboxItem): string | undefined {
  const a = new Set(item.actions)
  if (a.has('discard-retry')) {
    return 'Retry it with the changes, discard them and retry, skip the card or continue it in chat.'
  }
  if (a.has('retry') && a.has('skip-card')) return 'Retry it, skip the card or continue it in chat.'
  if (a.has('mark-done')) return 'Mark the landed cards Done.'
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
    accessId: run.accessId,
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
 * parked on a failed step derives its step run's card; a brief with no request
 * (written before P2, or with no access to file it under) is the digest.
 * Chain and landing (`episode`) items go on chain cards, which `syncChainCards`
 * writes. A host run (an upkeep check) has no card: its request says what it found.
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
        // The park's actions are on the chain's card; its step run's card nests under it.
        const body = clip(item.step.failure?.output ?? item.step.reason)
        const words = runWords(item.run, item.card?.title ?? goalTitle(item.run))
        put({
          draft: runDraft(item.run, { ...words, ...(body && { body }) }, item.createdAt),
          item: null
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
            accessId: run?.accessId ?? null,
            approvalId: approval.id,
            createdAt: approval.createdAt,
            update: { at: approval.createdAt, author: 'host', ...approvalWords(approval) }
          },
          item
        })
        if (run) putRun(run, null)
        break
      }
      case 'episode':
        // On the chain's card (`syncChainCards`).
        break
      case 'catch-up':
        put({
          draft: {
            id: item.id,
            kind: 'action',
            runId: null,
            accessId: null,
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
        const body = briefExcerpt(item.brief)
        put({
          draft: {
            id: item.id,
            kind: 'digest',
            runId: null,
            accessId: null,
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
  for (const run of liveRuns) if (!isSupervisorRun(run) && !isHostRun(run)) putRun(run, null)
  return [...out.values()]
}

/**
 * A card nothing in the inbox or live runs stands for any more: its run
 * finished or was resolved, or its approval was decided. Null when the host
 * has nothing new to say (a catch-up or landing that was acted on, a digest).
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
      accessId: card.accessId,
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
  // The brief rides on its request (P2), which the host opened when it wrote it.
  const derivable = inbox.filter((item) => {
    if (item.kind !== 'brief') return true
    const request = store.getCard(briefRequestId(item.brief.day))
    if (request) live.set(request.id, { card: request, item })
    return !request
  })
  for (const { draft, item } of deriveCards(derivable, liveRuns, lookupRun, goalTitle)) {
    const { card } = store.upsertCard(draft)
    live.set(card.id, { card, item })
  }
  const feeds = syncChainCards(deps, live)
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
        // A legacy digest pins while its brief is today's; the brief's request until it's read.
        pinned:
          isDigestCard(card) && card.readAt == null && (card.kind !== 'digest' || item != null),
        item,
        run: card.runId ? lookupRun(card.runId) : null,
        chain: feeds.get(card.id) ?? null,
        ...(card.kind === 'request' && {
          refilable: requestRefilable(store.listRuns({ requestId: card.id })),
          ...scheduledAt(store, card.id)
        })
      }
    })
  // Stable: the pinned digest rises, everything else keeps its order.
  return [...cards.filter((c) => c.pinned), ...cards.filter((c) => !c.pinned)]
}

/** A deferred request still waiting for its start (spec-familiar-p3 §4.2): its `scheduled` state. */
function scheduledAt(store: CardStore, requestId: string): { scheduledAt?: number } {
  const d = store.getDeferredForRequest?.(requestId)
  return d && d.firedAt === null ? { scheduledAt: d.at } : {}
}

// ── Chain cards (spec-familiar-chains §4.8) ─────────────────────────────────

const LIVE_CHAIN_STATUSES: ReadonlySet<Chain['status']> = new Set([
  'running',
  'waiting',
  'parked',
  'landing'
])

const LANDING_FAILURE: Readonly<Record<ChainLandingFailure['kind'], string>> = {
  conflict: 'the base branch conflicts',
  checks: 'the checks found new failures',
  'no-pr': 'the land run ended without a PR'
}

/** One thing that happened on a chain, as its card says it. */
export interface ChainEvent extends Words {
  key: string
  at: number
}

export interface ChainEventDeps {
  /** A step's card as the feed names it: its workstream id, or its title. */
  cardName(taskId: string): string
  getRun(id: string): Run | null
  /** The handoff note the step's run left for later cards, when it left one. */
  handoff(taskId: string): string | null
  /** Stamps a state the chain keeps no time for (stopped, landing); its key keeps the first. */
  now: number
}

const withBody = (text: string | null | undefined): { body?: string } => {
  const body = clip(text)
  return body ? { body } : {}
}

/**
 * A chain's history, oldest first, with no model call: steps started,
 * retried, merged, failed and skipped, coordinator turns and what they
 * decided, a pause, a park, landing and how the chain ended.
 */
export function chainEvents(chain: Chain, deps: ChainEventDeps): ChainEvent[] {
  const events: ChainEvent[] = [
    {
      // The key keeps its legacy name so cards already holding it don't repeat it.
      key: 'episode',
      at: chain.createdAt,
      headline: `Started ${chain.phaseBranch}`
    }
  ]
  const latest = (): number => Math.max(deps.now, ...events.map((e) => e.at))

  for (const step of chain.steps) {
    const name = deps.cardName(step.taskId)
    if (step.runIds.length) {
      events.push({
        key: `start:${step.taskId}`,
        at: step.startedAt,
        headline: `Working on ${name}`
      })
    }
    step.runIds.forEach((id, i) => {
      // A resume after an approval joins the step too; only a fresh attempt is a retry.
      const previous = i > 0 ? deps.getRun(id) : null
      const attempt = previous?.recovery?.previousAttempt
      if (!previous || !attempt) return
      events.push({
        key: `retry:${step.taskId}:${i}`,
        at: previous.createdAt,
        headline: `Retrying ${name}, attempt ${i + 1}`,
        ...withBody(attempt.guidance ?? attempt.note ?? attempt.output)
      })
    })
    const endedAt = step.endedAt ?? step.startedAt
    if (step.outcome === 'merged') {
      events.push({
        key: `merged:${step.taskId}`,
        at: endedAt,
        headline: `Merged ${name}`,
        ...withBody(deps.handoff(step.taskId))
      })
    } else if (step.outcome === 'failed') {
      events.push({
        key: `failed:${step.taskId}:${step.runIds.length}`,
        at: endedAt,
        headline: `${name} failed`,
        ...withBody(step.failure?.output ?? step.reason)
      })
    } else if (step.outcome === 'skipped') {
      events.push({
        key: `skipped:${step.taskId}`,
        at: step.endedAt ?? deps.now,
        headline: `Skipped ${name}`,
        ...withBody(step.reason)
      })
    }
  }

  for (const c of chain.coordination ?? []) {
    const about = c.cause === 'landing' ? 'landing' : deps.cardName(c.taskId ?? '')
    events.push({
      key: `coordinator:${c.runId}`,
      at: c.startedAt,
      headline: `The coordinator is deciding about ${about}`,
      ...withBody(c.failure)
    })
    if (c.endedAt && c.outcome) {
      events.push({
        key: `decided:${c.runId}`,
        at: c.endedAt,
        headline: `Coordinator: ${c.outcome}`
      })
    }
  }

  if (chain.pausedAt) {
    events.push({
      key: `paused:${chain.pausedAt}`,
      at: chain.pausedAt,
      headline: 'Paused',
      next: 'It finishes the step it is on, then waits for Resume.'
    })
  }

  const landing = chain.landing
  if (landing) {
    events.push({
      key: `landing:${landing.tip}`,
      at: latest(),
      headline: `Landing ${chain.phaseBranch} into ${chain.base.branch}`
    })
    if (landing.failure) {
      events.push({
        key: `landing-failed:${landing.tip}:${landing.failure.kind}:${landing.runIds.length}`,
        at: latest(),
        headline: `Landing stopped: ${LANDING_FAILURE[landing.failure.kind]}`,
        ...withBody(landing.failure.output)
      })
    }
  }

  const last = chain.steps.at(-1)
  if (chain.status === 'parked') {
    const onStep = last?.outcome === 'failed' && !landing?.failure
    events.push({
      key: `parked:${chain.steps.length}:${last?.runIds.length ?? 0}:${chain.coordinatorTurns}:${landing?.runIds.length ?? 0}`,
      at: latest(),
      headline: onStep ? `Parked on ${deps.cardName(last.taskId)}` : 'Parked',
      ...withBody(chain.waitReason),
      next: onStep
        ? 'Retry it, skip the card, continue it in chat or stop the chain.'
        : 'Retry the landing or stop the chain.'
    })
  } else if (chain.status === 'landed') {
    const pr = landing?.pr
    events.push({
      key: 'landed',
      at: chain.landedAt ?? latest(),
      headline: pr ? `Landed: PR #${pr.number} is open` : `Landed ${chain.phaseBranch}`,
      next: 'Mark the landed cards Done once it merges.'
    })
  } else if (chain.status === 'stopped') {
    events.push({
      key: 'stopped',
      at: latest(),
      headline: 'Stopped',
      body: `${chain.phaseBranch} keeps what merged so far.`
    })
  }
  return events.sort((a, b) => a.at - b.at)
}

/**
 * Bring each live or recent chain's card up to date: every event its history
 * has that the card doesn't yet, oldest first. A chain's parked or landing
 * inbox item rides on its card. Returns each card's landing, by card id.
 */
function syncChainCards(
  deps: CardSyncDeps,
  live: Map<string, { card: FamiliarCard; item: InboxItem | null }>
): Map<string, FeedChain> {
  const feeds = new Map<string, FeedChain>()
  if (!deps.chains || !deps.describeChain) return feeds
  const { store } = deps
  const now = (deps.now ?? Date.now)()
  const items = new Map<string, Extract<InboxItem, { kind: 'chain' | 'episode' }>>()
  for (const item of deps.inbox) {
    if (item.kind !== 'chain' && item.kind !== 'episode') continue
    // A park on a failed step says more than the landing's item of the same chain.
    if (!items.has(item.chain.id) || item.kind === 'chain') items.set(item.chain.id, item)
  }
  // A chain with an inbox item has its card, however far back it started.
  const scanned = new Set(deps.chains.map((c) => c.id))
  const extra = [...items.values()].map((i) => i.chain).filter((c) => !scanned.has(c.id))
  for (const chain of [...deps.chains, ...extra]) {
    const id = chainCardId(chain.id)
    let card = store.getCard(id)
    const recent = chain.status === 'landed' && now - (chain.landedAt ?? 0) < LANDED_CARD_MS
    if (!card && !LIVE_CHAIN_STATUSES.has(chain.status) && !items.has(chain.id) && !recent) {
      continue
    }
    const source = deps.describeChain(chain)
    if (!source) continue
    const seen = new Set(card?.updates.flatMap((u) => (u.key ? [u.key] : [])))
    // Keys that fell off a full card stay off: nothing older than its oldest update comes back.
    const floor =
      card && card.updates.length >= CARD_UPDATE_CAP ? card.updates[0].at : Number.NEGATIVE_INFINITY
    const events = chainEvents(chain, { ...source.events, now })
    for (const event of events) {
      if (seen.has(event.key) || event.at <= floor) continue
      card = store.upsertCard({
        id,
        kind: 'chain',
        runId: null,
        accessId: source.accessId,
        createdAt: chain.createdAt,
        update: { ...event, author: 'host' }
      }).card
    }
    if (!card) continue
    live.set(id, { card, item: items.get(chain.id) ?? null })
    feeds.set(id, source.feed)
  }
  return feeds
}
