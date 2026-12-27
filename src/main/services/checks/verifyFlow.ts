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
import type { CheckRunRequest } from './CheckRunner'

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

export interface VerifyFlowDeps {
  run(req: CheckRunRequest): Promise<CheckRun>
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

const MAX_CANCELLED_REMEMBERED = 100

const keyOf = (pmRoot: string, cardId: string): string => `${pmRoot}\0${cardId}`

export class VerifyFlow {
  private squad: VerifySquadHook | null = null
  /** Cards whose run is in flight: a second move in doesn't start another. */
  private readonly running = new Set<string>()
  /** Cards whose verify run was deferred while a squad job was still running (SH10). */
  private readonly deferred = new Map<string, { pmRoot: string; cardId: string }>()
  /** Chat cards' failures in a row (squad jobs count theirs as tries). */
  private readonly streaks = new Map<string, number>()
  /** Chat cards past VERIFY_MAX_FAILURES, waiting on one of the three ways out. */
  private readonly stuck = new Map<string, Stuck>()
  /** User-cancelled verify runs kept in memory so kickBack can route notices even for fallback chats. */
  private readonly cancelledRuns = new Map<string, CancelledVerifyRun>()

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

  /** Run a verification that was deferred while `jobId` was still running (SH10). */
  resumeDeferred(jobId: string): Promise<void> | null {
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
   * Returns the settled run's promise, or null when one is already running.
   */
  start(pmRoot: string, cardId: string, opts?: VerifyStartOptions): Promise<void> | null {
    const key = keyOf(pmRoot, cardId)
    if (this.running.has(key)) return null
    const squadJob = this.squad?.jobFor(pmRoot, cardId) ?? null
    if (squadJob?.running) {
      this.deferred.set(squadJob.jobId, { pmRoot, cardId })
      return null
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

    this.running.add(key)
    return this.deps
      .run({
        dir,
        pmRoot,
        cardId,
        stage: 'verify',
        trigger: 'verify',
        conversationId,
        shouldRun: async () =>
          (await this.deps.board(pmRoot).getCard(cardId))?.status === IN_REVIEW_STATUS
      })
      .then((run) => this.settle(pmRoot, cardId, owner, run))
      .catch(async (err: unknown) => {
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
      })
      .finally(() => this.running.delete(key))
  }

  private rememberCancelled(runId: string, entry: CancelledVerifyRun): void {
    this.cancelledRuns.delete(runId)
    this.cancelledRuns.set(runId, entry)
    while (this.cancelledRuns.size > MAX_CANCELLED_REMEMBERED) {
      this.cancelledRuns.delete(this.cancelledRuns.keys().next().value as string)
    }
  }

  private async settle(pmRoot: string, cardId: string, owner: Owner, run: CheckRun): Promise<void> {
    if (run.status === 'cancelled') {
      if (run.cancelReason !== 'user') return
      const board = this.deps.board(pmRoot)
      const card = await board.getCard(cardId)
      if (!card || card.status !== IN_REVIEW_STATUS) return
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
      return
    }
    const board = this.deps.board(pmRoot)
    const card = await board.getCard(cardId)
    // Moved out while the checks ran (dragged back, deleted): the result is stale.
    if (!card || card.status !== IN_REVIEW_STATUS) return
    const key = keyOf(pmRoot, cardId)
    if (run.status === 'passed') {
      this.streaks.delete(key)
      this.stuck.delete(key)
      if (owner.kind === 'squad') this.squad?.passed?.(owner.jobId)
      this.deps.reachedReview(card, pmRoot)
      return
    }
    const digest = run.digest ?? 'Checks failed.'
    if (owner.kind === 'squad') {
      // The squad counts these as tries: requeued with the digest, or stuck (its routing moves the card).
      this.squad?.failed(owner.jobId, digest)
      return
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
      return
    }
    const stuck = failures >= VERIFY_MAX_FAILURES
    if (stuck) this.stuck.set(key, { title: card.title, digest, failures })
    this.deps.toChat({
      kind: stuck ? 'stuck' : 'bounce',
      pmRoot,
      cardId,
      cardTitle: card.title,
      conversationId: owner.conversationId,
      digest,
      failures,
      runId: run.id
    })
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
