// familiar/squad/SquadRouting.ts — trigger-column routing (spec-familiar-squad §3,
// R5, R6, R9, R10, U4; spec-spec-to-ship K14, K18). A card entering Agent To Do
// or Agent Planning gets a route among the switched-on Familiars holding that
// column's trigger: a lone holder claims it, else Jev's typed choice over their
// outcome lines does, or one route ask offers you the top two. A claimed card is a queued job: when the host
// starts it, the card moves to In Progress. No rules or match config (R6).
// After that the card follows its job (R27, U17): `jobChanged` moves it to In
// Review, Done, or back to its column when the job is stuck.
//
// Level-triggered: `sweep` compares a space's board with its open routes, so a
// quit mid-route, a card dragged out, or a board edit from git all settle the
// same way. Electron-free: the board, Jev and the host come in through deps.
//
// Dependency order (WS37-28): a card waits while a card it depends on isn't
// Done, and a space's cards are routed one at a time in board order, so their
// jobs queue, and start, in that order too.

import { monotonicFactory } from 'ulid'
import type {
  DecisionAnswer,
  DecisionQuestion,
  DecisionRequest,
  DecisionResult
} from '../../../shared/decision/types'
import { DECISION_MAX_CHOICE_OPTIONS } from '../../../shared/decision/types'
import { VERIFY_STATUS } from '../../../shared/checks'
import {
  OPEN_ROUTE_STATES,
  describeSquadTrigger,
  isSquadColumn,
  type CardRoute,
  type CardRouteBy,
  type Familiar,
  type FamiliarId,
  type Job,
  type JobState,
  type SquadAskRecord,
  type SquadCardView,
  type SquadColumnTrigger,
  type SquadFamiliarRef,
  type SquadSnapshot
} from '../../../shared/familiar/squad'
import type { SquadMessageRoute } from '../../../shared/familiar/squadThread'
import {
  AGENT_PLANNING_STATUS,
  AGENT_TODO_STATUS,
  DONE_STATUS,
  findDependencyCycle,
  openDependencies
} from '../../../shared/kanban'
import {
  DECISION_STATE_TOKEN_BUDGET,
  estimateTokens,
  truncateState
} from '../../services/decision/state'
import { DecisionError, DecisionUnavailableError } from '../../services/decision/types'
import type { SquadHost } from './SquadHost'
import type { RoutePatch, SquadStore } from './SquadStore'

// Monotonic: routes made in the same millisecond keep their order (newest last).
const ulid = monotonicFactory()

/** Where a claimed card goes when its job starts (§3 Pickup). */
export const PICKED_UP_STATUS = 'in-progress'

/** Where a card goes when its job's PR opens (R27). Your merge then moves it to Done. */
export const IN_REVIEW_STATUS = 'in-review'

/** Where Move to To Do sends a stuck card (U17): off the squad's column, back to you. */
export const TODO_STATUS = 'todo'

/** A board card as routing reads it. */
export interface RoutingCard {
  id: string
  status: string
  title: string
  body: string
  labels: string[]
  /** Workstream tag, e.g. `WS9`. */
  workstream?: string
  /** Workstream id, e.g. `WS9-4`. */
  ref?: string
  /** Ids of the cards this one depends on: it isn't routed until they're Done. */
  dependsOn?: string[]
}

export interface SquadRoutingDeps {
  store: SquadStore
  host: Pick<SquadHost, 'startJob' | 'withdrawJob'>
  squad(): SquadSnapshot
  caps(): { maxDomains: number; routingConfidence: number }
  /** The space's cards; null when its board can't be read (no board, space gone). */
  board(spaceId: string): RoutingCard[] | null
  /** Move a card to a column on the space's board. */
  moveCard(spaceId: string, cardId: string, status: string): void
  /**
   * Whether the space's finished cards go through Verify (a `checks.json`,
   * K42). Moving a card there runs its checks; absent means straight to review.
   */
  verifies?(spaceId: string): boolean
  /** Check a card out to a chat, as `kleron_kanban_assign_to_me` does: a taken-over job's card is yours (U14). */
  claimCard?(spaceId: string, cardId: string, chatId: string): void
  /**
   * Whether Agent To Do cards in the space are picked up on their own. A space
   * switched off, or with no git repo, keeps its cards where they are; handing
   * one to a Familiar yourself still works. Absent means every space takes them.
   */
  takesCards?(spaceId: string): boolean
  /** Jev (DecisionService.decide). Without it every card with a choice to make asks you. */
  decide?(req: DecisionRequest): Promise<DecisionResult>
  now?: () => number
  /** Called after a route or a route ask changes. */
  onChange?: () => void
}

// ── Jev's question (R9) ──────────────────────────────────────────────────────

/** One `choice` over the candidates, keyed by name (made unique), each criterion its outcome line. */
export function routeQuestion(
  candidates: Familiar[],
  subject: 'card' | 'message' = 'card'
): {
  questions: Record<string, DecisionQuestion>
  keys: Map<string, FamiliarId>
} {
  const keys = new Map<string, FamiliarId>()
  const criteria: Record<string, string> = {}
  for (const f of candidates.slice(0, DECISION_MAX_CHOICE_OPTIONS)) {
    const base = f.name.trim() || f.id
    let key = base
    for (let n = 2; keys.has(key); n++) key = `${base} (${n})`
    keys.set(key, f.id)
    criteria[key] = f.outcome.trim() || base
  }
  return {
    questions: {
      familiar: {
        type: 'choice',
        instructions:
          subject === 'card'
            ? 'A developer put the card below on their board for their agents. Each option is ' +
              'one agent and the outcome it owns. Which agent should work the card?'
            : 'A developer sent the message below to their agents. Each option is one agent ' +
              'and the outcome it owns. Which agent should answer it?',
        criteria
      }
    },
    keys
  }
}

/** How many of your routing answers Jev sees as examples (U29): newest first. */
export const ROUTING_EXAMPLES = 10

/** A card's title, workstream and labels on one line, as Jev reads them. */
function cardLine(c: { title: string; workstream?: string; labels?: string[] }): string {
  return [
    `Title: ${c.title}`,
    c.workstream ? `Workstream: ${c.workstream}` : null,
    c.labels?.length ? `Labels: ${c.labels.join(', ')}` : null
  ]
    .filter(Boolean)
    .join(' | ')
}

/**
 * The card as Jev reads it: your past routing answers as few-shot examples
 * (U29), each mapped to the option you picked, then the card's title,
 * workstream and labels, then its body cut to fit.
 */
export function routeState(
  card: RoutingCard,
  examples: { title: string; workstream?: string; labels?: string[]; pick: string }[] = []
): string {
  const head = [
    `Title: ${card.title}`,
    card.ref || card.workstream ? `Workstream: ${card.ref ?? card.workstream}` : null,
    card.labels.length ? `Labels: ${card.labels.join(', ')}` : null
  ]
    .filter(Boolean)
    .join('\n')
  const memory = examples.length
    ? 'Cards the developer routed themselves, newest first. Route a similar card the same way.\n\n' +
      examples.map((e) => `- ${cardLine(e)} -> ${e.pick}`).join('\n') +
      '\n\nThe card to route:\n\n'
    : ''
  const lead = `${memory}${head}\n\nBody:\n\n`
  const room = DECISION_STATE_TOKEN_BUDGET - estimateTokens(lead)
  return lead + truncateState(card.body || '(empty)', Math.max(room, 0))
}

/** Every candidate, best first, with Jev's probability where it gave one. */
export function rankFromAnswers(
  answers: Record<string, DecisionAnswer>,
  keys: Map<string, FamiliarId>
): { ranked: FamiliarId[]; confidence: number } | null {
  const a = answers.familiar
  if (a?.type !== 'choice') return null
  const top = keys.get(a.choice)
  if (!top) return null
  const p = a.probabilities ?? {}
  const rest = [...keys.entries()]
    .filter(([, id]) => id !== top)
    .sort(([ka], [kb]) => (p[kb] ?? 0) - (p[ka] ?? 0))
    .map(([, id]) => id)
  return { ranked: [top, ...rest], confidence: a.confidence }
}

export type JevRoute =
  | { ranked: FamiliarId[]; confidence: number }
  | { error: string; confidence?: number; ranked?: FamiliarId[] }

/**
 * Ask Jev. A card comes with your past routing answers (`answered`, newest
 * first); those to a Familiar that isn't a candidate now are left out. Never
 * throws: an unavailable Jev or a failure comes back as `error`.
 */
export async function routeByJev(
  decide: (req: DecisionRequest) => Promise<DecisionResult>,
  subject: RoutingCard | { message: string },
  candidates: Familiar[],
  answered: CardRoute[] = []
): Promise<JevRoute> {
  const isMessage = 'message' in subject
  const { questions, keys } = routeQuestion(candidates, isMessage ? 'message' : 'card')
  const keyOf = new Map([...keys].map(([key, id]) => [id, key]))
  const examples = answered.flatMap((r) => {
    const pick = r.familiar && keyOf.get(r.familiar)
    return pick ? [{ title: r.title, workstream: r.workstream, labels: r.labels, pick }] : []
  })
  const state = isMessage
    ? truncateState(subject.message, DECISION_STATE_TOKEN_BUDGET)
    : routeState(subject, examples)
  try {
    const result = await decide({ state, questions })
    return rankFromAnswers(result.answers, keys) ?? { error: "Jev's answer named no Familiar" }
  } catch (err) {
    // surfaced: returned to the caller as the JevRoute `error`
    if (err instanceof DecisionUnavailableError) return { error: 'Jev is unavailable' }
    if (err instanceof DecisionError) {
      return { error: err.code === 'aborted' ? 'Jev took too long' : `Jev failed (${err.code})` }
    }
    return { error: `Jev failed: ${err instanceof Error ? err.message : String(err)}` }
  }
}

const percent = (p: number): string => `${Math.round(p * 100)}%`

/** The column a route holds its card in. Routes from before trigger columns are Agent To Do's. */
const columnOf = (route: Pick<CardRoute, 'column'>): SquadColumnTrigger =>
  route.column ?? AGENT_TODO_STATUS

// ── Dependency order (WS37-28) ───────────────────────────────────────────────

/** A card as a reason names it: its workstream id, else its title. */
const cardName = (c: RoutingCard | undefined, id: string): string =>
  c ? (c.ref ?? `"${c.title}"`) : id

/**
 * Why `card` can't be routed yet: a card it depends on isn't Done (one that's
 * gone counts as Done, as on the board), or its dependencies loop back to it.
 * Null when it's ready.
 */
export function dependencyWait(card: RoutingCard, byId: Map<string, RoutingCard>): string | null {
  const blockersOf = (id: string): string[] =>
    openDependencies(byId.get(id)?.dependsOn, (dep) => byId.get(dep)?.status)
  const open = blockersOf(card.id)
  if (open.length === 0) return null
  const cycle = findDependencyCycle([card.id], blockersOf)
  if (cycle?.includes(card.id)) {
    const loop = cycle.map((id) => cardName(byId.get(id), id)).join(' → ')
    return `${loop} depend on each other in a cycle. Remove one of those dependencies to let them route.`
  }
  const names = open.map((id) => cardName(byId.get(id), id)).join(', ')
  return `Waiting on ${names}: it routes once ${open.length === 1 ? 'that card is' : 'they are'} Done.`
}

// ── Routing ──────────────────────────────────────────────────────────────────

export class SquadRouting {
  /** Routes Jev is deciding right now, or that wait for their space's turn. */
  private readonly deciding = new Set<string>()
  /** Each space's latest routing decision: the next one waits for it. */
  private readonly turns = new Map<string, Promise<void>>()
  private disposed = false

  constructor(private readonly deps: SquadRoutingDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private changed(): void {
    if (!this.disposed) this.deps.onChange?.()
  }

  /** Stop: a Jev answer that lands after this is dropped (the store may be closed). */
  dispose(): void {
    this.disposed = true
  }

  private update(id: string, patch: RoutePatch): CardRoute | null {
    return this.deps.store.updateRoute(id, { ...patch, updatedAt: this.now() })
  }

  /** Switched-on Familiars that take `column`'s cards (its trigger), within the domain cap. */
  candidates(column: SquadColumnTrigger = AGENT_TODO_STATUS): Familiar[] {
    const on = this.deps.squad().familiars.filter((f) => f.on)
    return on.slice(0, this.deps.caps().maxDomains).filter((f) => f.triggers.includes(column))
  }

  /**
   * Who an unaddressed message to the squad goes to (R12), routed like a card:
   * the only Familiar switched on, else Jev's pick when it is sure enough,
   * else the two best for you to pick from. Any switched-on Familiar can take
   * a message, whatever its triggers.
   */
  async routeMessage(text: string): Promise<SquadMessageRoute> {
    const on = this.deps.squad().familiars.filter((f) => f.on)
    const candidates = on.slice(0, this.deps.caps().maxDomains)
    if (candidates.length === 0) return { error: 'No Familiar is switched on.' }
    if (candidates.length === 1) return { familiar: candidates[0].id, by: 'sole' }
    const pick: JevRoute = this.deps.decide
      ? await routeByJev(this.deps.decide, { message: text }, candidates)
      : { error: 'Jev is unavailable' }
    if (!('error' in pick) && pick.confidence >= this.deps.caps().routingConfidence) {
      return { familiar: pick.ranked[0], by: 'jev', confidence: pick.confidence }
    }
    const ranked = pick.ranked ?? candidates.map((c) => c.id)
    return { options: [ranked[0], ranked[1]] }
  }

  private familiar(id: FamiliarId): Familiar | undefined {
    return this.deps.squad().familiars.find((f) => f.id === id)
  }

  /** Spaces with a route still open: the ones a pickup or a dragged-out card can change. */
  openSpaces(): string[] {
    return [...new Set(this.deps.store.listRoutes(OPEN_ROUTE_STATES).map((r) => r.spaceId))]
  }

  /**
   * Settle each space's open routes against its board, then route the cards in
   * a trigger column that have none. Jev runs in the background; this returns first.
   */
  sweep(spaceIds: Iterable<string>): void {
    if (this.disposed) return
    for (const spaceId of new Set(spaceIds)) {
      try {
        this.sweepSpace(spaceId)
      } catch (err) {
        console.warn(`[squad] routing sweep failed for space ${spaceId}:`, err)
      }
    }
  }

  private sweepSpace(spaceId: string): void {
    const cards = this.deps.board(spaceId)
    if (!cards) return
    const byId = new Map(cards.map((c) => [c.id, c]))
    const place = new Map(cards.map((c, i) => [c.id, i]))
    const held = new Set<string>()
    const takesCards = this.deps.takesCards?.(spaceId) ?? true
    // Routed after the loops, in board order (WS37-28).
    const toDecide: { routeId: string; card: RoutingCard }[] = []
    let touched = false

    for (const route of this.deps.store.listRoutes(OPEN_ROUTE_STATES, spaceId)) {
      const card = byId.get(route.cardId)
      const job = route.jobId ? this.deps.store.getJob(route.jobId) : null

      // Pickup: its job started, so the card moves on with the avatar (§3). A
      // hinted retry has started before: it waits until it runs again.
      if (route.state === 'claimed' && job?.startedAt !== undefined && job.state !== 'queued') {
        if (card?.status === columnOf(route)) this.pickUp(spaceId, card.id)
        // `cards` was read before the move: don't route it again below.
        held.add(route.cardId)
        this.update(route.id, { state: 'picked' })
        touched = true
        continue
      }
      // The card left its column, or its queued job went away: let it go.
      if (card?.status !== columnOf(route) || (route.state === 'claimed' && !job)) {
        this.cancel(route, job)
        touched = true
        continue
      }
      held.add(card.id)

      // A dependency added while it waited for a Familiar, or before it was
      // decided: back to waiting. A job that has started before (a hinted retry) runs on.
      const unstarted =
        route.state === 'routing' ||
        route.state === 'asked' ||
        route.state === 'unrouted' ||
        (route.state === 'claimed' && job?.startedAt === undefined)
      const wait = route.state === 'waiting' || unstarted ? dependencyWait(card, byId) : null
      if (unstarted && wait) {
        this.hold(route, job, wait)
        touched = true
        continue
      }

      if (route.state === 'waiting') {
        if (wait) {
          const reason = this.waitingReason(route, wait)
          if (reason !== route.reason) {
            this.update(route.id, { reason })
            touched = true
          }
        } else if (takesCards || route.by === 'you') {
          // Its last blocker is Done: route it now.
          this.update(route.id, { state: 'routing', reason: null })
          toDecide.push({ routeId: route.id, card })
          touched = true
        } else {
          this.update(route.id, {
            state: 'unrouted',
            reason:
              "What it waited on is Done. It routes once this space takes Familiars' cards again."
          })
          touched = true
        }
      } else if (route.state === 'asked') {
        const ask = route.askId ? this.deps.store.getAsk(route.askId) : null
        if (!ask || ask.state === 'dismissed') {
          this.update(route.id, {
            state: 'unrouted',
            reason: 'You dismissed the ask. Drag the card onto a Familiar to hand it over.'
          })
          touched = true
        }
      } else if (route.state === 'routing' && !this.deciding.has(route.id)) {
        // Kleron stopped mid-route: decide again.
        toDecide.push({ routeId: route.id, card })
      } else if (
        route.state === 'unrouted' &&
        !route.askId &&
        takesCards &&
        this.candidates(columnOf(route)).length > 0
      ) {
        // Nobody could take it; now somebody can.
        this.update(route.id, { state: 'routing', reason: null })
        toDecide.push({ routeId: route.id, card })
        touched = true
      }
    }

    for (const card of cards) {
      if (!takesCards) break
      if (!isSquadColumn(card.status) || held.has(card.id)) continue
      const wait = dependencyWait(card, byId)
      const route = this.insertRoute(spaceId, card, card.status, wait)
      touched = true
      if (!wait) toDecide.push({ routeId: route.id, card })
    }

    toDecide.sort((a, b) => place.get(a.card.id)! - place.get(b.card.id)!)
    for (const { routeId, card } of toDecide) this.decide(spaceId, routeId, card)
    if (touched) this.changed()
  }

  /**
   * Send an unstarted route back to waiting on its dependencies: its queued
   * job is withdrawn and its open ask closed. A card you handed to a Familiar
   * keeps that Familiar, so it goes to them once it's ready.
   */
  private hold(route: CardRoute, job: Job | null, wait: string): void {
    if (job) this.deps.host.withdrawJob(job.id)
    if (route.askId) {
      const ask = this.deps.store.getAsk(route.askId)
      if (ask?.state === 'open') this.deps.store.setAskState(ask.id, 'dismissed', this.now())
    }
    const yours = route.by === 'you' && route.familiar ? route : null
    this.update(route.id, {
      state: 'waiting',
      familiar: yours?.familiar ?? null,
      by: yours ? 'you' : null,
      confidence: null,
      options: null,
      askId: null,
      jobId: null,
      reason: this.waitingReason(route, wait)
    })
  }

  /** A waiting route's chip line: what it waits on, and who takes it then if you picked. */
  private waitingReason(route: CardRoute, wait: string): string {
    const name = route.by === 'you' && route.familiar ? this.familiar(route.familiar)?.name : null
    return name ? `${wait} Then it goes to ${name}, as you asked.` : wait
  }

  /** A new route from `column`: `routing`, or `waiting` with `wait` as its reason. */
  private insertRoute(
    spaceId: string,
    card: RoutingCard,
    column: SquadColumnTrigger,
    wait?: string | null
  ): CardRoute {
    const at = this.now()
    const route: CardRoute = {
      id: ulid(),
      spaceId,
      cardId: card.id,
      title: card.title,
      ...(card.labels.length ? { labels: card.labels } : {}),
      ...(card.ref || card.workstream ? { workstream: card.ref ?? card.workstream } : {}),
      column,
      state: wait ? 'waiting' : 'routing',
      ...(wait ? { reason: wait } : {}),
      createdAt: at,
      updatedAt: at
    }
    this.deps.store.insertRoute(route)
    return route
  }

  private pickUp(spaceId: string, cardId: string): void {
    try {
      this.deps.moveCard(spaceId, cardId, PICKED_UP_STATUS)
    } catch (err) {
      // A board without In Progress keeps the card where it is; the job runs regardless.
      console.warn(`[squad] could not move card ${cardId} to ${PICKED_UP_STATUS}:`, err)
    }
  }

  /**
   * Close an open route: withdraw its unstarted job and its open ask. A stuck
   * card you moved out of the column has had its answer, so its ask is done.
   */
  private cancel(route: CardRoute, job: Job | null): void {
    if (job) this.deps.host.withdrawJob(job.id)
    if (route.askId) {
      const ask = this.deps.store.getAsk(route.askId)
      if (ask?.state === 'open') {
        this.deps.store.setAskState(
          ask.id,
          route.state === 'stuck' ? 'done' : 'dismissed',
          this.now()
        )
      }
    }
    this.update(route.id, { state: 'cancelled' })
  }

  // ── The card follows its job (R27, U17) ───────────────────────────────────

  /**
   * A job moved to another state. The PR opens: its card goes to In Review,
   * through Verify when the space has checks (K42). Your merge: Done. Stuck:
   * back to its column, held there with a note while the stuck ask waits in
   * Needs you. A hinted retry claims it again; one sent back by Verify goes
   * back to In Progress. Jobs without a card never touch the board (R30).
   */
  jobChanged(job: Job, from: JobState): void {
    if (this.disposed || !job.cardId) return
    if (job.state === 'in-review') this.toReview(job)
    // Landed on its workstream's integration branch: that merge is the card's.
    else if (job.state === 'done' && job.landedOn) this.follow(job, DONE_STATUS)
    // Finished with no PR (a board job, or a push that failed): the work waits on your check.
    else if (job.state === 'done' && from === 'running' && !job.prUrl) this.toReview(job)
    // Verify sent it back with the digest (K48): it is being worked again.
    else if (job.state === 'queued' && (from === 'in-review' || from === 'done')) {
      this.follow(job, PICKED_UP_STATUS)
    } else if (job.state === 'done' && job.prState === 'merged') this.follow(job, DONE_STATUS)
    else if (job.state === 'stuck') this.holdStuck(job)
    else if (job.state === 'taken-over') this.handOver(job)
    else if (from === 'stuck' && job.state === 'queued') {
      const route = this.routeOfJob(job, ['stuck'])
      if (route) {
        this.update(route.id, { state: 'claimed', askId: null, reason: 'Retrying with your hint' })
        this.changed()
      }
    }
  }

  /** `job`'s newest route, in one of `states` (any when omitted). */
  private routeOfJob(job: Job, states?: readonly CardRoute['state'][]): CardRoute | null {
    return (
      this.deps.store
        .listRoutes(states, job.spaceId)
        .filter((r) => r.jobId === job.id)
        .pop() ?? null
    )
  }

  private reviewColumn(job: Job): string {
    return this.deps.verifies?.(job.spaceId) ? VERIFY_STATUS : IN_REVIEW_STATUS
  }

  /**
   * A finished job's card goes for your review, through Verify when the space
   * has checks (K42). A planning job's card changed no code: it waits on its
   * plan in In Review, never Verify, and only while still In Progress, since
   * a plan answered before the job ended has already moved it (WS43-10).
   */
  private toReview(job: Job): void {
    if (job.trigger !== AGENT_PLANNING_STATUS) return this.follow(job, this.reviewColumn(job))
    const card = this.deps.board(job.spaceId)?.find((c) => c.id === job.cardId)
    if (card?.status === PICKED_UP_STATUS) this.follow(job, IN_REVIEW_STATUS)
  }

  private follow(job: Job, status: string): void {
    try {
      this.deps.moveCard(job.spaceId, job.cardId!, status)
    } catch (err) {
      // A board without that column keeps the card where it is.
      console.warn(`[squad] could not move card ${job.cardId} to ${status}:`, err)
    }
  }

  /** Hold a stuck job's card in its column, so it isn't routed again, then move it there. */
  private holdStuck(job: Job): void {
    const name = this.familiar(job.familiar)?.name ?? job.familiar
    const ask = this.deps.store.openAsksFor(job.id, 'stuck').pop()
    const reason = `${name} is stuck and waiting on you: give a hint and retry, take over, or move the card to To Do.`
    const route = this.routeOfJob(job)
    if (route) {
      this.update(route.id, {
        state: 'stuck',
        familiar: job.familiar,
        askId: ask?.id ?? null,
        reason
      })
    } else {
      // A job started without routing (the dev seam): a route of its own holds the card.
      const at = this.now()
      this.deps.store.insertRoute({
        id: ulid(),
        spaceId: job.spaceId,
        cardId: job.cardId!,
        title: job.title,
        state: 'stuck',
        familiar: job.familiar,
        ...(ask ? { askId: ask.id } : {}),
        reason,
        jobId: job.id,
        createdAt: at,
        updatedAt: at
      })
    }
    this.changed()
    this.follow(
      job,
      route ? columnOf(route) : isSquadColumn(job.trigger) ? job.trigger : AGENT_TODO_STATUS
    )
  }

  /**
   * Take over (U14): the card leaves the squad for you. A stuck route stops
   * holding it, it moves to In Progress, and it is checked out to the chat you
   * carry on in.
   */
  private handOver(job: Job): void {
    const route = this.routeOfJob(job, OPEN_ROUTE_STATES)
    // Closed before the move, so the sweep it sets off finds nothing to settle.
    if (route) {
      this.update(route.id, { state: 'cancelled' })
      this.changed()
    }
    this.follow(job, PICKED_UP_STATUS)
    if (!job.chatId || !this.deps.claimCard) return
    try {
      this.deps.claimCard(job.spaceId, job.cardId!, job.chatId)
    } catch (err) {
      console.warn(`[squad] could not check card ${job.cardId} out to its chat:`, err)
    }
  }

  /**
   * Move to To Do (U17): the stuck card goes back to you, off the squad's
   * column, and its stuck asks close. The job and its worktree are kept.
   */
  moveStuckToTodo(jobId: string): void {
    const job = this.deps.store.getJob(jobId)
    if (!job) throw new Error(`No squad job "${jobId}".`)
    if (job.state !== 'stuck') throw new Error(`"${job.title}" isn't stuck: it is ${job.state}.`)
    if (!job.cardId) throw new Error(`"${job.title}" has no card to move.`)
    for (const ask of this.deps.store.openAsksFor(jobId, 'stuck')) {
      this.deps.store.setAskState(ask.id, 'done', this.now())
    }
    const route = this.routeOfJob(job, ['stuck'])
    // Closed before the move, so the sweep it sets off finds nothing to settle.
    if (route) this.update(route.id, { state: 'cancelled' })
    this.changed()
    this.deps.moveCard(job.spaceId, job.cardId, TODO_STATUS)
  }

  /**
   * Route a card in its space's turn: one decision at a time per space, so
   * cards swept together claim, and their jobs queue, in the order they were
   * sent here (board order, WS37-28), not in the order Jev happens to answer.
   */
  private decide(spaceId: string, routeId: string, card: RoutingCard): void {
    if (this.deciding.has(routeId)) return
    this.deciding.add(routeId)
    // Nothing in flight: start now. Otherwise wait for the decision before it.
    const before = this.turns.get(spaceId)
    const turn = before ? before.then(() => this.route(routeId, card)) : this.route(routeId, card)
    this.turns.set(spaceId, turn)
    void turn.then(() => {
      if (this.turns.get(spaceId) === turn) this.turns.delete(spaceId)
    })
  }

  /** Jev's pick (R9), or the ask (R10). Re-checks the route after Jev answers. Never throws. */
  private async route(routeId: string, card: RoutingCard): Promise<void> {
    try {
      // It went back to waiting, or left the column, while it queued for its turn.
      const queued = this.deps.store.getRoute(routeId)
      if (this.disposed || queued?.state !== 'routing') return
      // A card you handed to a Familiar while it waited on its dependencies goes to them.
      const column = columnOf(queued)
      const pinned = queued.by === 'you' && queued.familiar ? this.familiar(queued.familiar) : null
      if (pinned) {
        if (pinned.on && this.candidates(column).includes(pinned)) {
          this.claim(routeId, pinned.id, 'you', `You handed it to ${pinned.name}`)
          return
        }
        this.update(routeId, { familiar: null, by: null })
      }
      const candidates = this.candidates(column)
      if (candidates.length === 0) {
        this.update(routeId, {
          state: 'unrouted',
          reason: `No switched-on Familiar takes ${describeSquadTrigger(column)}`
        })
        return
      }
      if (candidates.length === 1) {
        const only = candidates[0]
        this.claim(
          routeId,
          only.id,
          'sole',
          `Routed to ${only.name}: the only Familiar taking cards`
        )
        return
      }
      const pick: JevRoute = this.deps.decide
        ? await routeByJev(
            this.deps.decide,
            card,
            candidates,
            this.deps.store.answeredRoutes(ROUTING_EXAMPLES)
          )
        : { error: 'Jev is unavailable' }
      // The card may have left the column while Jev thought, or the squad stopped.
      if (this.disposed || this.deps.store.getRoute(routeId)?.state !== 'routing') return

      const threshold = this.deps.caps().routingConfidence
      if (!('error' in pick) && pick.confidence >= threshold) {
        const f = candidates.find((c) => c.id === pick.ranked[0])!
        this.claim(
          routeId,
          f.id,
          'jev',
          `Routed to ${f.name} (${percent(pick.confidence)} sure): ${f.outcome}`,
          pick.confidence
        )
        return
      }
      const ranked = pick.ranked ?? candidates.map((c) => c.id)
      const why =
        'error' in pick
          ? `${pick.error}, so it asked you`
          : `Jev wasn't sure (${percent(pick.confidence)})`
      this.raiseAsk(routeId, [ranked[0], ranked[1]], why, pick.confidence)
    } catch (err) {
      if (this.disposed) return
      console.warn('[squad] routing a card failed:', err)
      try {
        this.update(routeId, {
          state: 'unrouted',
          reason: `Routing failed: ${err instanceof Error ? err.message : String(err)}`
        })
      } catch {
        // The store is gone too: the next sweep decides again.
      }
    } finally {
      this.deciding.delete(routeId)
      this.changed()
    }
  }

  /** Queue the job; the host starts it when the Familiar is free under the caps (§3 Pickup). */
  private claim(
    routeId: string,
    familiar: FamiliarId,
    by: CardRouteBy,
    reason: string,
    confidence?: number
  ): void {
    const route = this.deps.store.getRoute(routeId)
    if (!route) return
    let job: Job
    try {
      job = this.deps.host.startJob({
        familiar,
        spaceId: route.spaceId,
        cardId: route.cardId,
        column: columnOf(route)
      })
    } catch (err) {
      // surfaced: the route goes back to unrouted with this as its reason
      this.update(routeId, {
        state: 'unrouted',
        familiar,
        by,
        reason: `Couldn't hand it over: ${err instanceof Error ? err.message : String(err)}`
      })
      return
    }
    this.update(routeId, {
      state: 'claimed',
      familiar,
      by,
      reason,
      confidence: confidence ?? null,
      jobId: job.id
    })
  }

  /** One route ask, offering the top two (R10). */
  private raiseAsk(
    routeId: string,
    options: [FamiliarId, FamiliarId],
    reason: string,
    confidence?: number
  ): void {
    const route = this.deps.store.getRoute(routeId)
    if (!route) return
    const rec: SquadAskRecord = {
      id: ulid(),
      ask: {
        kind: 'route',
        spaceId: route.spaceId,
        cardId: route.cardId,
        title: route.title,
        options
      },
      familiar: null,
      raisedBy: 'host',
      state: 'open',
      createdAt: this.now()
    }
    this.deps.store.insertAsk(rec)
    this.update(routeId, {
      state: 'asked',
      options,
      askId: rec.id,
      reason,
      confidence: confidence ?? null
    })
  }

  /** Your answer to a route ask. Kept on the route, for routing memory (R10). */
  answer(askId: string, familiar: FamiliarId): CardRoute {
    const rec = this.deps.store.getAsk(askId)
    if (rec?.ask.kind !== 'route') throw new Error(`No routing ask "${askId}".`)
    if (rec.state !== 'open') throw new Error(`That ask is already ${rec.state}.`)
    const route = this.deps.store
      .listRoutes(['asked'], rec.ask.spaceId)
      .find((r) => r.askId === askId)
    if (!route) throw new Error('That card is no longer waiting on you.')
    const f = this.requireCandidate(familiar, columnOf(route))
    this.claim(route.id, f.id, 'you', `You picked ${f.name}`)
    const out = this.deps.store.getRoute(route.id)!
    if (out.state === 'claimed') this.deps.store.setAskState(askId, 'done', this.now())
    this.changed()
    if (out.state !== 'claimed') throw new Error(out.reason ?? `Couldn't hand it to ${f.name}.`)
    return out
  }

  /**
   * Hand cards straight to a Familiar: a drop on its avatar (R9, K14). A card
   * in a trigger column stays there and the Familiar must hold its trigger; one
   * elsewhere on the board moves into Agent To Do first. A card whose job has
   * started stays with that job.
   */
  assign(spaceId: string, cardIds: string[], familiar: FamiliarId): CardRoute[] {
    const cards = this.deps.board(spaceId)
    if (!cards) throw new Error("That space's board can't be read.")
    const byId = new Map(cards.map((c) => [c.id, c]))
    const out: CardRoute[] = []
    try {
      for (const cardId of cardIds) {
        const card = cards.find((c) => c.id === cardId)
        if (!card) throw new Error(`No card ${cardId} on the board.`)
        const column = isSquadColumn(card.status) ? card.status : AGENT_TODO_STATUS
        const f = this.requireCandidate(familiar, column)
        const started = this.deps.store
          .listJobs(['running', 'parked'])
          .find((j) => j.spaceId === spaceId && j.cardId === cardId)
        if (started) {
          throw new Error(
            `${this.familiar(started.familiar)?.name ?? started.familiar} is already working "${card.title}".`
          )
        }
        for (const route of this.deps.store.listRoutes(OPEN_ROUTE_STATES, spaceId)) {
          if (route.cardId !== cardId) continue
          this.cancel(route, route.jobId ? this.deps.store.getJob(route.jobId) : null)
        }
        // Route first, then move: the sweep the move sets off finds it held.
        const wait = dependencyWait(card, byId)
        const route = this.insertRoute(spaceId, card, column, wait)
        if (wait) {
          // Not ready: it waits on its dependencies, then goes to `f`.
          out.push(
            this.update(route.id, {
              familiar: f.id,
              by: 'you',
              reason: this.waitingReason({ ...route, familiar: f.id, by: 'you' }, wait)
            })!
          )
          if (card.status !== column) this.deps.moveCard(spaceId, cardId, column)
          continue
        }
        this.claim(route.id, f.id, 'you', `You handed it to ${f.name}`)
        const claimed = this.deps.store.getRoute(route.id)!
        if (claimed.state !== 'claimed')
          throw new Error(claimed.reason ?? 'It could not be handed over.')
        if (card.status !== column) this.deps.moveCard(spaceId, cardId, column)
        out.push(claimed)
      }
    } finally {
      this.changed()
    }
    return out
  }

  private requireCandidate(id: FamiliarId, column: SquadColumnTrigger): Familiar {
    const f = this.familiar(id)
    if (!f) throw new Error(`No Familiar "${id}" in the squad.`)
    if (!f.on) throw new Error(`${f.name} is switched off.`)
    if (!this.candidates(column).includes(f)) {
      throw new Error(`${f.name} doesn't take ${describeSquadTrigger(column)}.`)
    }
    return f
  }

  // ── What the board shows (U4) ─────────────────────────────────────────────

  /** Each card in the space the squad has touched: its latest route and its latest job. */
  views(spaceId: string): SquadCardView[] {
    const routes = new Map<string, CardRoute>()
    for (const r of this.deps.store.listRoutes(undefined, spaceId)) {
      if (r.state !== 'cancelled') routes.set(r.cardId, r)
    }
    const jobs = new Map<string, Job>()
    for (const j of this.deps.store.listJobs()) {
      if (j.spaceId === spaceId && j.cardId) jobs.set(j.cardId, j)
    }
    // The newest hand-off that filed each card (R32).
    const filed = new Map(this.deps.store.listHandoffs(spaceId).map((h) => [h.cardId, h]))
    const ref = (id: FamiliarId | undefined): SquadFamiliarRef | undefined => {
      const f = id ? this.familiar(id) : undefined
      return f ? { id: f.id, name: f.name, avatar: f.avatar } : undefined
    }
    const out: SquadCardView[] = []
    for (const cardId of new Set([...routes.keys(), ...jobs.keys(), ...filed.keys()])) {
      const route = routes.get(cardId)
      const routeOpen = !!route && OPEN_ROUTE_STATES.includes(route.state)
      // A route that's still asking outranks an older job on the same card.
      const job = jobs.get(cardId)
      // A stuck job shows only while its route holds the card: moved out, the card is yours.
      const holds = routeOpen && route!.jobId === job?.id
      const jobCurrent = job && (routeOpen ? holds : job.state !== 'stuck') ? job : undefined
      const familiar = ref(jobCurrent?.familiar ?? route?.familiar)
      const options = route?.state === 'asked' && route.options ? route.options.map(ref) : []
      const handoff = filed.get(cardId)
      const filer = handoff ? ref(handoff.familiar) : undefined
      out.push({
        cardId,
        ...(route
          ? {
              route: {
                state: route.state,
                ...(route.by ? { by: route.by } : {}),
                ...(route.reason ? { reason: route.reason } : {}),
                ...(route.askId ? { askId: route.askId } : {})
              }
            }
          : {}),
        ...(familiar && (routeOpen ? route!.state === 'claimed' || route!.state === 'stuck' : true)
          ? { familiar }
          : {}),
        ...(options.length === 2 && options[0] && options[1]
          ? { options: [options[0], options[1]] as [SquadFamiliarRef, SquadFamiliarRef] }
          : {}),
        ...(jobCurrent
          ? {
              job: {
                id: jobCurrent.id,
                state: jobCurrent.state,
                ...(jobCurrent.waitReason ? { waitReason: jobCurrent.waitReason } : {}),
                ...(jobCurrent.prUrl ? { prUrl: jobCurrent.prUrl } : {}),
                branch: jobCurrent.branch,
                ...(jobCurrent.startedAt !== undefined ? { startedAt: jobCurrent.startedAt } : {})
              }
            }
          : {}),
        ...(handoff && filer
          ? {
              filedBy: {
                familiar: filer,
                from: handoff.from,
                ...(handoff.chatId ? { chatId: handoff.chatId } : {})
              }
            }
          : {})
      })
    }
    return out
  }
}
