// =============================================================================
// Verify flow (spec-kanban-v2 V11)
// =============================================================================
// A card that enters In Review on a project with checks runs its project's
// checks in-place (no separate Verify column). Pass: stays in In Review and
// releases its chat checkout. Fail: back to the author with the digest — a
// squad job gets it as its next brief, a chat as a follow-up turn — and the
// card returns to In Progress. After VERIFY_MAX_FAILURES in a row the digest
// stops going back: a squad job is stuck (its tries run out), and a chat gets
// the same three ways out.
//
// Every way in — `kleron_task_in_review`, a drag into In Review, a squad job's
// finish — is a move into the column, so `start` is the one entry point.
// Electron-free: main wires the deps in `./index.ts`.
// =============================================================================
import {
  isFailedResult,
  VERIFY_MAX_FAILURES,
  type CheckRun,
  type VerifyChatEvent,
  type VerifyStuckInput
} from '../../../shared/checks'
import type { KanbanCard } from '../../../shared/kanban'
import type { CheckRunHandle, CheckRunRequest } from './CheckRunner'

export const IN_REVIEW_STATUS = 'in-review'
export const IN_PROGRESS_STATUS = 'in-progress'
export const TODO_STATUS = 'todo'

/** The squad's side of a card it is working (registered while the squad runs). */
export interface VerifySquadHook {
  /**
   * The job behind `cardId`, and its worktree, or null when no squad job owns it.
   * `running: true` means the Familiar is still mid-turn; VerifyFlow defers until it settles (SH10).
   * `chatId` is the squad job's own conversation id, used to distinguish it from a chat that took over.
   */
  jobFor(
    pmRoot: string,
    cardId: string
  ): { jobId: string; dir: string | null; running?: boolean; chatId?: string | null } | null
  /** Checks passed: reset check-failure retry count on the squad job (SH10). */
  passed?(jobId: string): void
  /** Checks failed: the job takes the digest as its next brief, or is stuck when its tries run out. */
  failed(jobId: string, digest: string): void
}

export interface VerifyStartOptions {
  /**
   * Fallback conversation to receive failure/cancel/error notices when the card has no
   * binding (e.g. an unbound chat moved it via MCP). Routes results without assigning the card.
   */
  fallbackConversationId?: string | null
}

export interface VerifySettlement {
  run: CheckRun | null
  outcome: 'passed' | 'failed' | 'stuck' | 'cancelled' | 'stale' | 'start-failed'
  failures?: number
  error?: string
}

export type VerifyStartHandle =
  | { kind: 'active'; runId: string; promise: Promise<VerifySettlement> }
  | { kind: 'deferred'; jobId: string }

export interface VerifyFlowDeps {
  /** Start a check run and return its runId immediately (preferred over `run`). */
  start?(req: CheckRunRequest): CheckRunHandle
  /** Fallback for callers/tests that only supply a settled CheckRun promise. */
  run?(req: CheckRunRequest): Promise<CheckRun>
  board(pmRoot: string): {
    getCard(id: string): Promise<KanbanCard | null>
    moveCard(id: string, status: string): Promise<KanbanCard>
  }
  /** True when `pmRoot` has a valid `checks.json` with a verify-stage check. */
  verifies(pmRoot: string): boolean
  /** The chat working `cardId` and the folder it works in, or null. */
  chatFor(pmRoot: string, cardId: string): { conversationId: string; dir: string | null } | null
  /** Folder for a fallback conversation when the card has no binding. */
  chatDir?(pmRoot: string, conversationId: string): string | null
  /** Look up a persisted or in-memory run by id (for kicking back cancelled runs). */
  getRun?(pmRoot: string, runId: string): CheckRun | null
  /** Where a card with no worktree or chat folder verifies (K46). */
  defaultDir(pmRoot: string): string
  /** The card reached In Review: release its chat checkout. */
  reachedReview(card: KanbanCard, pmRoot: string): void
  /** Hand a chat's card back to the user: no more bounces into that chat. */
  releaseChat(pmRoot: string, cardId: string, conversationId: string): void
  toChat(event: VerifyChatEvent): void
  /** A run that could not start: say why (the card stays in Verify). */
  notify(title: string, description: string): void
}

type Owner =
  { kind: 'squad'; jobId: string } | { kind: 'chat'; conversationId: string } | { kind: 'none' }

interface Stuck {
  title: string
  digest: string
  failures: number
}

interface CancelledVerifyRun {
  pmRoot: string
  cardId: string
  cardTitle: string
  owner: Owner
}

interface ActiveVerifyEntry {
  runId: string
  promise: Promise<VerifySettlement>
  deliveredToChat: boolean
}

interface DeliveryClaim {
  /** Follow-up bounce held back while claimed; flushed once if the claim is released after settle. */
  pendingEvent: VerifyChatEvent | null
}

const MAX_CANCELLED_REMEMBERED = 100

const keyOf = (pmRoot: string, cardId: string): string => `${pmRoot}\0${cardId}`

export class VerifyFlow {
  private squad: VerifySquadHook | null = null
  /** Cards whose run is in flight: a second move in joins the same handle. */
  private readonly activeRuns = new Map<string, ActiveVerifyEntry>()
  /** In-flight entries indexed by handle runId for claim coordination. */
  private readonly activeByRunId = new Map<string, ActiveVerifyEntry>()
  /** In-call delivery claims keyed by handle runId (C5 exactly-once delivery). */
  private readonly claims = new Map<string, DeliveryClaim>()
  /** Synthetic runId counter when deps.start is absent or throws synchronously. */
  private fallbackRunSeq = 0
  /** Cards whose verify run was deferred while a squad job was still running (SH10). */
  private readonly deferred = new Map<string, { pmRoot: string; cardId: string }>()
  /** Chat cards' failures in a row (squad jobs count theirs as tries). */
  private readonly streaks = new Map<string, number>()
  /** Chat cards past VERIFY_MAX_FAILURES, waiting on one of the three ways out. */
  private readonly stuck = new Map<string, Stuck>()
  /** User-cancelled verify runs kept in memory so kickBack can route notices even for fallback chats. */
  private readonly cancelledRuns = new Map<string, CancelledVerifyRun>()
  /** In-flight verify runIds flagged to kick back to In Progress on user cancel (single chat notice). */
  private readonly pendingKickBacks = new Set<string>()

  constructor(private readonly deps: VerifyFlowDeps) {}

  setSquad(hook: VerifySquadHook | null): void {
    this.squad = hook
    if (!hook) this.deferred.clear()
  }

  /** Whether verification for `(pmRoot, cardId)` is deferred until its running squad job settles. */
  isDeferred(pmRoot: string, cardId: string): boolean {
    for (const entry of this.deferred.values()) {
      if (entry.pmRoot === pmRoot && entry.cardId === cardId) return true
    }
    return false
  }

  /**
   * Claim in-call delivery for `runId` so `settle()` holds back the follow-up chat message
   * while the tool call waits (C5). Returns false if already claimed or already delivered.
   */
  claimDelivery(runId: string): boolean {
    if (this.claims.has(runId)) return false
    if (this.activeByRunId.get(runId)?.deliveredToChat) return false
    this.claims.set(runId, { pendingEvent: null })
    return true
  }

  /** Confirm the caller delivered the settled result in-call, dropping any held follow-up. */
  confirmDelivery(runId: string): void {
    this.claims.delete(runId)
  }

  /**
   * Release an in-call delivery claim on timeout or request abort. If the run already settled
   * with a held-back follow-up message before release, emit that follow-up message once now.
   */
  releaseDelivery(runId: string): void {
    const claim = this.claims.get(runId)
    if (!claim) return
    this.claims.delete(runId)
    if (claim.pendingEvent) {
      const entry = this.activeByRunId.get(runId)
      if (entry) entry.deliveredToChat = true
      this.deps.toChat(claim.pendingEvent)
    }
  }

  /** Run a verification that was deferred while `jobId` was still running (SH10). */
  resumeDeferred(jobId: string): VerifyStartHandle | null {
    const pending = this.deferred.get(jobId)
    if (!pending) return null
    this.deferred.delete(jobId)
    return this.start(pending.pmRoot, pending.cardId)
  }

  /** Whether finishing a card in `pmRoot` goes through Verify (K42: only with checks.json). */
  verifies(pmRoot: string | null | undefined): boolean {
    if (!pmRoot) return false
    try {
      return this.deps.verifies(pmRoot)
    } catch (err) {
      console.warn('[verify] could not read checks.json:', err)
      return false
    }
  }

  /**
   * A card moved into Verify: run its checks in its owner's folder — the
   * squad job's worktree, else its chat's folder, else the checkout (K46).
   * Returns an active handle (newly started, queued, or joined) or a deferred handle
   * when waiting on a running squad job.
   */
  start(pmRoot: string, cardId: string, opts?: VerifyStartOptions): VerifyStartHandle {
    const key = keyOf(pmRoot, cardId)
    const existing = this.activeRuns.get(key)
    if (existing) {
      return { kind: 'active', runId: existing.runId, promise: existing.promise }
    }
    const squadJob = this.squad?.jobFor(pmRoot, cardId) ?? null
    if (squadJob?.running) {
      this.deferred.set(squadJob.jobId, { pmRoot, cardId })
      return { kind: 'deferred', jobId: squadJob.jobId }
    }
    if (squadJob) this.deferred.delete(squadJob.jobId)

    const boundChat = this.deps.chatFor(pmRoot, cardId)
    const fallbackId = opts?.fallbackConversationId ?? null
    const effectiveChat =
      boundChat ??
      (fallbackId
        ? { conversationId: fallbackId, dir: this.deps.chatDir?.(pmRoot, fallbackId) ?? null }
        : null)

    // Prefer the current chat over a finished squad job when it isn't the squad job's own chat.
    const chatOutranksSquad =
      !!effectiveChat &&
      !!squadJob &&
      squadJob.chatId !== undefined &&
      effectiveChat.conversationId !== squadJob.chatId

    const owner: Owner =
      squadJob && !chatOutranksSquad
        ? { kind: 'squad', jobId: squadJob.jobId }
        : effectiveChat
          ? { kind: 'chat', conversationId: effectiveChat.conversationId }
          : { kind: 'none' }

    const dir =
      owner.kind === 'squad'
        ? (squadJob!.dir ?? this.deps.defaultDir(pmRoot))
        : (effectiveChat?.dir ?? this.deps.defaultDir(pmRoot))

    const conversationId =
      owner.kind === 'chat'
        ? owner.conversationId
        : owner.kind === 'squad'
          ? (squadJob?.chatId ?? null)
          : null

    const req: CheckRunRequest = {
      dir,
      pmRoot,
      cardId,
      stage: 'verify',
      trigger: 'verify',
      conversationId,
      shouldRun: async () =>
        (await this.deps.board(pmRoot).getCard(cardId))?.status === IN_REVIEW_STATUS
    }

    let runId: string
    let done: Promise<CheckRun>
    try {
      if (this.deps.start) {
        const handle = this.deps.start(req)
        runId = handle.runId
        done = handle.done
      } else if (this.deps.run) {
        runId = `verify-${++this.fallbackRunSeq}`
        done = this.deps.run(req)
      } else {
        throw new Error('VerifyFlow requires either deps.start or deps.run.')
      }
    } catch (err) {
      runId = `verify-failed-${++this.fallbackRunSeq}`
      done = Promise.reject(err)
    }

    const entry: ActiveVerifyEntry = {
      runId,
      promise: Promise.resolve({ run: null, outcome: 'stale' }),
      deliveredToChat: false
    }
    entry.promise = done
      .then((run) => this.settle(pmRoot, cardId, owner, run, runId))
      .catch(async (err: unknown): Promise<VerifySettlement> => {
        const reason = err instanceof Error ? err.message : String(err)
        console.warn('[verify] checks did not run', { pmRoot, cardId, reason })
        const detail = `${reason} Fix checks.json, then run checks again.`
        this.deps.notify("Couldn't run the checks", detail)
        if (owner.kind === 'chat') {
          const card = await this.deps
            .board(pmRoot)
            .getCard(cardId)
            .catch(() => {
              // Best-effort title lookup for the error notice; fall back to cardId.
              return null
            })
          this.deps.toChat({
            kind: 'start-failed',
            pmRoot,
            cardId,
            cardTitle: card?.title ?? cardId,
            conversationId: owner.conversationId,
            digest: detail,
            failures: 0,
            reason
          })
        }
        return { run: null, outcome: 'start-failed', error: reason }
      })
      .finally(() => {
        if (this.activeRuns.get(key) === entry) this.activeRuns.delete(key)
        if (this.activeByRunId.get(runId) === entry) this.activeByRunId.delete(runId)
      })

    this.activeRuns.set(key, entry)
    this.activeByRunId.set(runId, entry)
    return { kind: 'active', runId, promise: entry.promise }
  }

  private deliverFollowUp(claimRunId: string, event: VerifyChatEvent): void {
    const claim = this.claims.get(claimRunId)
    if (claim) {
      claim.pendingEvent = event
      return
    }
    const entry = this.activeByRunId.get(claimRunId)
    if (entry) entry.deliveredToChat = true
    this.deps.toChat(event)
  }

  private rememberCancelled(runId: string, entry: CancelledVerifyRun): void {
    this.cancelledRuns.delete(runId)
    this.cancelledRuns.set(runId, entry)
    while (this.cancelledRuns.size > MAX_CANCELLED_REMEMBERED) {
      this.cancelledRuns.delete(this.cancelledRuns.keys().next().value as string)
    }
  }

  /**
   * Flag an active verify run so user cancellation immediately moves the card to
   * In Progress and emits a single `kicked-back` notice instead of `cancelled` (C10).
   */
  markKickBackOnCancel(runId: string): void {
    this.pendingKickBacks.add(runId)
  }

  clearKickBackOnCancel(runId: string): void {
    this.pendingKickBacks.delete(runId)
  }

  waitForActiveRun(runId: string): Promise<VerifySettlement | null> {
    return this.activeByRunId.get(runId)?.promise ?? Promise.resolve(null)
  }

  private async settle(
    pmRoot: string,
    cardId: string,
    owner: Owner,
    run: CheckRun,
    claimRunId: string
  ): Promise<VerifySettlement> {
    if (run.status === 'cancelled') {
      const shouldKickBack = this.pendingKickBacks.delete(run.id)
      if (run.cancelReason !== 'user') return { run, outcome: 'cancelled' }
      const board = this.deps.board(pmRoot)
      const card = await board.getCard(cardId)
      if (!card || card.status !== IN_REVIEW_STATUS) return { run, outcome: 'stale' }
      if (shouldKickBack) {
        await board.moveCard(cardId, IN_PROGRESS_STATUS)
        if (owner.kind === 'chat') {
          this.deps.toChat({
            kind: 'kicked-back',
            pmRoot,
            cardId,
            cardTitle: card.title,
            conversationId: owner.conversationId,
            digest: '',
            failures: 0,
            runId: run.id
          })
        }
        return { run, outcome: 'cancelled' }
      }
      // C10: user cancel leaves the card in In Review by default and notifies the owning chat.
      this.rememberCancelled(run.id, { pmRoot, cardId, cardTitle: card.title, owner })
      if (owner.kind === 'chat') {
        this.deps.toChat({
          kind: 'cancelled',
          pmRoot,
          cardId,
          cardTitle: card.title,
          conversationId: owner.conversationId,
          digest: '',
          failures: 0,
          runId: run.id
        })
      }
      return { run, outcome: 'cancelled' }
    }
    this.pendingKickBacks.delete(run.id)
    const board = this.deps.board(pmRoot)
    const card = await board.getCard(cardId)
    // Moved out while the checks ran (dragged back, deleted): the result is stale.
    if (!card || card.status !== IN_REVIEW_STATUS) return { run, outcome: 'stale' }
    const key = keyOf(pmRoot, cardId)
    if (run.status === 'passed') {
      this.streaks.delete(key)
      this.stuck.delete(key)
      if (owner.kind === 'squad') this.squad?.passed?.(owner.jobId)
      this.deps.reachedReview(card, pmRoot)
      return { run, outcome: 'passed' }
    }
    const digest = run.digest ?? 'Checks failed.'
    if (owner.kind === 'squad') {
      // The squad counts these as tries: requeued with the digest, or stuck (its routing moves the card).
      this.squad?.failed(owner.jobId, digest)
      return { run, outcome: 'failed' }
    }
    const failures = (this.streaks.get(key) ?? 0) + 1
    this.streaks.set(key, failures)
    await board.moveCard(cardId, IN_PROGRESS_STATUS)
    if (owner.kind !== 'chat') {
      const failedNames = run.results.filter(isFailedResult).map((r) => r.name)
      const detail =
        failedNames.length > 0
          ? `${failedNames.join(', ')} failed in ${run.dir}. Click the check chip on the card to view the log.`
          : `Moved back to In Progress (${run.dir}). Click the check chip on the card to view the log.`
      this.deps.notify(`Checks failed on "${card.title}"`, detail)
      return { run, outcome: 'failed', failures }
    }
    const stuck = failures >= VERIFY_MAX_FAILURES
    if (stuck) {
      this.stuck.set(key, { title: card.title, digest, failures })
      // Stuck posts the user's recovery UI card without sending an agent follow-up turn.
      this.deps.toChat({
        kind: 'stuck',
        pmRoot,
        cardId,
        cardTitle: card.title,
        conversationId: owner.conversationId,
        digest,
        failures,
        runId: run.id
      })
      return { run, outcome: 'stuck', failures }
    }
    this.deliverFollowUp(claimRunId, {
      kind: 'bounce',
      pmRoot,
      cardId,
      cardTitle: card.title,
      conversationId: owner.conversationId,
      digest,
      failures,
      runId: run.id
    })
    return { run, outcome: 'failed', failures }
  }

  /**
   * C10: move a user-cancelled verify run's card from In Review back to In Progress
   * and notify the owning chat. Returns false if the run isn't a cancelled verify run
   * or its card is no longer in In Review.
   */
  async kickBack(pmRoot: string, runId: string): Promise<boolean> {
    let cardId: string | null = null
    let conversationId: string | null = null
    const remembered = this.cancelledRuns.get(runId)
    if (remembered && remembered.pmRoot === pmRoot) {
      cardId = remembered.cardId
      conversationId = remembered.owner.kind === 'chat' ? remembered.owner.conversationId : null
    } else {
      const run = this.deps.getRun?.(pmRoot, runId)
      if (!run || !run.cardId || run.status !== 'cancelled') return false
      if (run.trigger !== 'verify' && run.stage !== 'verify') return false
      cardId = run.cardId
      conversationId =
        run.conversationId ?? this.deps.chatFor(pmRoot, cardId)?.conversationId ?? null
    }
    const board = this.deps.board(pmRoot)
    const card = await board.getCard(cardId)
    if (!card || card.status !== IN_REVIEW_STATUS) return false
    await board.moveCard(cardId, IN_PROGRESS_STATUS)
    this.cancelledRuns.delete(runId)
    if (conversationId) {
      this.deps.toChat({
        kind: 'kicked-back',
        pmRoot,
        cardId,
        cardTitle: card.title,
        conversationId,
        digest: '',
        failures: 0,
        runId
      })
    }
    return true
  }

  /**
   * One of a stuck chat card's ways out (K49, U17): a hint and retry sends the
   * digest again with your hint and a fresh run of tries; Take over hands the
   * card to you in In Progress; To Do moves it there. Both of those release the
   * chat, so later runs don't bounce into it.
   */
  async resolveStuck(input: VerifyStuckInput): Promise<void> {
    const key = keyOf(input.pmRoot, input.cardId)
    const stuck = this.stuck.get(key)
    if (!stuck) throw new Error("That card isn't stuck in Verify any more.")
    if (input.action === 'retry') {
      const hint = input.hint?.trim()
      if (!hint) throw new Error('Write the hint the agent should get.')
      this.stuck.delete(key)
      this.streaks.delete(key)
      this.deps.toChat({
        kind: 'bounce',
        pmRoot: input.pmRoot,
        cardId: input.cardId,
        cardTitle: stuck.title,
        conversationId: input.conversationId,
        digest: stuck.digest,
        failures: stuck.failures,
        hint
      })
      return
    }
    if (input.action === 'todo') {
      await this.deps.board(input.pmRoot).moveCard(input.cardId, TODO_STATUS)
    }
    this.stuck.delete(key)
    this.streaks.delete(key)
    this.deps.releaseChat(input.pmRoot, input.cardId, input.conversationId)
  }
}
