// familiar/squad/squadPump.ts — the SquadHost's scheduling and pumping
// (spec-familiar-squad §4, §5, R15, R16): every `SQUAD_PUMP_MS` it reads the
// running jobs' chats to their outcome (done, landed, in review, retried or
// stuck), then starts the waiting jobs the caps allow. It parks running jobs
// on a pause or quit, and resumes them. Electron-free.

import type { AgentBrand } from '../../../shared/adapters/types'
import { clampEffortForBrand } from '../../../shared/agents/chatBounds'
import {
  API_BILLED_BRANDS,
  isHubJob,
  type Familiar,
  type Job,
  type JobParkedBy
} from '../../../shared/familiar/squad'
import type { ReasoningEffort } from '../../../shared/modelCapabilities'
import type { HubDispatchOutcome } from '../../kleron-tools/hub'
import { jobPrompt } from './jobBrief'
import type { LandResult } from './landJob'
import type { SquadAllowance } from './squadAllowance'
import type { SquadAskFlow } from './squadHostAsks'
import {
  CHECKPOINT_MAX,
  LOST_AFTER_MS,
  SQUAD_PUMP_MS,
  jobProgress,
  parseFamiliarAgent,
  truncate,
  type HostCore,
  type SquadModelDefaults,
  type SquadRoutedModel
} from './squadHostTypes'
import type { JobPatch } from './SquadStore'
import { findPrUrl, type SquadReviews } from './squadReviews'

/** The resolved agent and clamped effort for a Squad job launch (SH5, SH6, SH7). */
export interface ResolvedJobModel {
  agentId?: string
  brand?: string
  model?: string
  effort: ReasoningEffort | null
  source: 'card' | 'router' | 'familiar' | 'squad-default' | 'chat-default' | 'none'
  routeReason?: string
}

/**
 * Resolve agent & effort for a Squad job using strict precedence (SH5, SH6, SH7):
 *   1. Card / Job defined (`job.agent` / `job.effort`)
 *   2. Smart Routing (`routed.agent` / `routed.effort`, WS52-4 hook)
 *   3. Familiar Default (`familiar.agent` / `familiar.effort`)
 *   4. Squad Default (`defaults.defaultAgent` / `defaults.defaultEffort`)
 *   5. App Default (`defaults.chatDefaultModel`)
 * Never inherits `chat.lastComposerSelection`. Clamps effort to the resolved brand.
 */
export function resolveJobModel(
  job: Pick<Job, 'agent' | 'effort'>,
  familiar: Pick<Familiar, 'agent' | 'effort'>,
  defaults?: SquadModelDefaults,
  routed?: SquadRoutedModel | null
): ResolvedJobModel {
  let rawAgent: string | null | undefined
  let source: ResolvedJobModel['source'] = 'none'
  if (job.agent?.trim()) {
    rawAgent = job.agent
    source = 'card'
  } else if (routed?.agent?.trim()) {
    rawAgent = routed.agent
    source = 'router'
  } else if (familiar.agent?.trim()) {
    rawAgent = familiar.agent
    source = 'familiar'
  } else if (defaults?.defaultAgent?.trim()) {
    rawAgent = defaults.defaultAgent
    source = 'squad-default'
  } else if (defaults?.chatDefaultModel?.trim()) {
    rawAgent = defaults.chatDefaultModel
    source = 'chat-default'
  }

  const parsed = parseFamiliarAgent(rawAgent)

  let rawEffort: ReasoningEffort | null = null
  if (job.effort !== undefined) {
    rawEffort = job.effort
  } else if (source === 'router' && routed?.effort !== undefined) {
    rawEffort = routed.effort
  } else if (familiar.effort !== undefined && familiar.effort !== null) {
    rawEffort = familiar.effort
  } else if (defaults?.defaultEffort !== undefined) {
    rawEffort = defaults.defaultEffort
  }

  const effort = parsed.brand ? clampEffortForBrand(rawEffort, parsed.brand) : rawEffort

  return {
    ...(parsed.agentId ? { agentId: parsed.agentId } : {}),
    ...(parsed.brand ? { brand: parsed.brand } : {}),
    ...(parsed.model ? { model: parsed.model } : {}),
    effort,
    source,
    ...(source === 'router' && routed?.reason ? { routeReason: routed.reason } : {})
  }
}

/** Short human-readable label explaining why a resolved model was chosen (WS52-4). */
export function jobRouteReason(resolved: ResolvedJobModel): string | undefined {
  switch (resolved.source) {
    case 'router':
      return resolved.routeReason?.trim() || 'Smart Routing'
    case 'card':
      return 'Card'
    case 'familiar':
      return 'Familiar default'
    case 'squad-default':
      return 'Squad default'
    case 'chat-default':
      return 'App default'
    default:
      return undefined
  }
}

/** The unattended mode jobs run in (R13): no prompts mid-job; hooks hold the hard lines. */
const UNATTENDED = 'auto' as const

/** The pump's partners: the caps, the asks it raises, the PR poll beside it, and each job's first brief. */
export interface PumpParts {
  allowance: SquadAllowance
  asks: SquadAskFlow
  reviews: SquadReviews
  /** The brief a job launches with: its memory joins it on the first launch. Never throws. */
  launchBrief(job: Job): Promise<string>
}

type Land = NonNullable<HostCore['deps']['land']>

export class SquadPump {
  private timer: ReturnType<typeof setInterval> | null = null
  private pumping: Promise<void> | null = null
  private again = false
  /** When each running job's chat was first found unreadable. */
  private readonly unseen = new Map<string, number>()
  /** Finished jobs whose branch is landing on their base right now. */
  private readonly landing = new Set<string>()

  constructor(
    private readonly core: HostCore,
    private readonly parts: PumpParts
  ) {}

  private get deps(): HostCore['deps'] {
    return this.core.deps
  }

  /**
   * Begin pumping. A job still `running` was cut off by a crash: it parks like
   * a quit, so it resumes with the rest.
   */
  start(): void {
    for (const job of this.deps.store.listJobs(['running'])) {
      this.core.update(job.id, {
        state: 'parked',
        parkedBy: 'quit',
        waitReason: 'Kleron stopped mid-job'
      })
    }
    if (!this.timer) this.timer = setInterval(() => void this.pump(), SQUAD_PUMP_MS)
    void this.dropSkippedSlots()
  }

  /**
   * Stop pumping. `quit` and `off` park running jobs at their checkpoint and stop
   * their chats; they resume when the squad next starts (R15).
   */
  dispose(reason: 'quit' | 'off'): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    const why = reason === 'quit' ? 'Kleron quit mid-job' : 'Familiar was switched off mid-job'
    for (const job of this.deps.store.listJobs(['running'])) this.park(job, 'quit', why)
  }

  /** Read running jobs, then start what the caps allow. Calls during a pass run one more pass. */
  pump(): Promise<void> {
    if (this.pumping) {
      this.again = true
      return this.pumping
    }
    this.pumping = (async () => {
      try {
        do {
          this.again = false
          this.pollRunning()
          await this.startWaiting()
        } while (this.again)
        // Slow (a gh call per PR), so it runs beside the pump, not in it.
        void this.parts.reviews.poll()
      } catch (err) {
        console.warn('[squad] pump failed:', err)
      } finally {
        this.pumping = null
      }
    })()
    return this.pumping
  }

  /** Park a running job: stop its chat and keep where it got to. */
  park(job: Job, by: JobParkedBy, why: string): void {
    const chat = job.chatId ? this.deps.readChat(job.chatId) : null
    if (job.chatId) {
      try {
        this.deps.stopChat(job.chatId)
      } catch (err) {
        console.warn('[squad] could not stop a job chat:', err)
      }
    }
    this.core.update(job.id, {
      state: 'parked',
      parkedBy: by,
      waitReason: why,
      ...(chat ? jobProgress(job, chat, this.core.now()) : {})
    })
  }

  // ── Schedule slots a skipped space never ran ──────────────────────────────

  /**
   * A schedule slot's job that never ran, in a space automatic runs now skip.
   * You didn't ask for it there, so it goes without a Needs you.
   */
  private async skippedSlot(job: Job): Promise<boolean> {
    if (typeof job.trigger !== 'object' || job.startedAt !== undefined || isHubJob(job)) {
      return false
    }
    // an unreadable skip setting means "don't skip": the slot's job runs as queued
    return !!(await this.deps.familiarsSkip?.(job.spaceId).catch(() => null))
  }

  /** Drop a slot's job that never ran, closing the asks it raised. */
  private dropSlotJob(job: Job): void {
    const open = this.deps.store.listAsks(['open'])
    for (const ask of open.filter((a) => 'jobId' in a.ask && a.ask.jobId === job.id)) {
      this.deps.store.setAskState(ask.id, 'done', this.core.now())
    }
    this.deps.store.deleteJob(job.id)
    this.deps.onChange?.()
  }

  /**
   * Slot jobs that stuck in a space automatic runs skip, from before the skip
   * existed (a plain folder failed its worktree and asked for you): drop them.
   */
  private async dropSkippedSlots(): Promise<void> {
    for (const job of this.deps.store.listJobs(['stuck'])) {
      if (await this.skippedSlot(job)) this.dropSlotJob(job)
    }
  }

  // ── Running jobs to their outcome ─────────────────────────────────────────

  private pollRunning(): void {
    const now = (): number => this.core.now()
    for (const job of this.deps.store.listJobs(['running'])) {
      if (!job.chatId || this.landing.has(job.id)) continue
      const chat = this.deps.readChat(job.chatId)
      if (!chat) {
        // A chat a beat old, or in a space mid-switch, can be briefly unreadable.
        const since = this.unseen.get(job.id) ?? now()
        this.unseen.set(job.id, since)
        if (now() - since >= LOST_AFTER_MS) {
          this.unseen.delete(job.id)
          this.core.update(job.id, {
            state: 'parked',
            parkedBy: 'lost',
            waitReason: "Its chat can't be read: its space was closed"
          })
        }
        continue
      }
      this.unseen.delete(job.id)
      const progress = jobProgress(job, chat, now())
      const { report } = chat
      if (report.status === 'running' || report.status === 'needs-you') {
        const waiting = report.status === 'needs-you' ? (report.detail ?? 'Needs you') : null
        if (waiting !== (job.waitReason ?? null)) progress.waitReason = waiting
        const current = Object.keys(progress).length ? this.core.update(job.id, progress) : job
        // A paid job that spends the allowance mid-job waits for you (§5, U18).
        const over = current?.paid && !current.spendAllowed ? this.parts.allowance.spent() : null
        if (current && over) {
          const reason = this.parts.allowance.spentReason(over)
          this.park(current, 'allowance', reason)
          this.parts.asks.raiseSpendAsk(current, reason)
        }
        continue
      }
      if (report.status === 'done') {
        if (isHubJob(job)) {
          this.finishHubJob(job, report.reply ?? chat.lastReply, progress)
          continue
        }
        const { land } = this.deps
        if (job.base && job.worktree && land) {
          this.landing.add(job.id)
          void this.land(land, { ...job, base: job.base, worktree: job.worktree }, progress)
          continue
        }
        // A run Verify sent back keeps the PR it already opened.
        const prUrl = findPrUrl(report.reply ?? chat.lastReply ?? '') ?? job.prUrl
        this.core.update(job.id, {
          ...progress,
          state: prUrl ? 'in-review' : 'done',
          prUrl,
          prState: prUrl ? (job.prState ?? 'open') : null,
          waitReason: null,
          endedAt: now()
        })
        if (prUrl) this.captureCardGit(job, { prUrl })
        continue
      }
      // Failed: another attempt in the same worktree, told why, until the tries run out.
      const error = report.error || 'The turn failed'
      const tries = job.tries + 1
      // The reply usually carries the error too (the chat's error card): say it once.
      const reply = chat.lastReply?.replace(error, '').trim()
      const checkpoint = {
        summary: truncate(
          [`The last attempt failed: ${error}`, reply].filter(Boolean).join('\n\n'),
          CHECKPOINT_MAX
        ),
        at: now()
      }
      if (tries < this.deps.caps().maxTries) {
        this.core.update(job.id, {
          ...progress,
          checkpoint,
          tries,
          state: 'queued',
          waitReason: `Retrying after a failed attempt: ${error}`
        })
      } else {
        const times = tries === 1 ? 'once' : `${tries} times`
        this.core.stick(job, error, `"${job.title}" failed ${times}. The last attempt: ${error}`, {
          ...progress,
          checkpoint,
          tries
        })
      }
    }
  }

  /**
   * A Hub job's turn ended (U36): its reply is the brief, kept whole before the
   * job is done, so the thread line, the pin and Discord all read it. Its reply
   * names other jobs' PRs, so it is never read as its own.
   */
  private finishHubJob(job: Job, reply: string | null | undefined, progress: JobPatch): void {
    const body = reply?.trim()
    if (body) {
      this.deps.store.saveBrief({
        jobId: job.id,
        familiar: job.familiar,
        ...(job.chatId ? { chatId: job.chatId } : {}),
        body,
        at: this.core.now()
      })
    }
    this.core.update(job.id, {
      ...progress,
      state: 'done',
      waitReason: null,
      endedAt: this.core.now()
    })
  }

  /**
   * Land a finished job on its base. Landed (or with nothing to land), it is
   * done; refused (a conflict, a change of yours in the way), it is stuck with
   * why, and a retry with a hint gives it the chance to fix that.
   */
  private async land(
    land: Land,
    job: Job & { base: string; worktree: string },
    progress: JobPatch
  ): Promise<void> {
    let result: LandResult
    try {
      result = await land(job)
    } catch (err) {
      // surfaced: becomes a refused LandResult, so the job sticks with this reason
      const why = err instanceof Error ? err.message : String(err)
      result = {
        ok: false,
        reason: `Landing on ${job.base} failed`,
        note: `"${job.title}" finished, but landing it on ${job.base} failed: ${why}`
      }
    } finally {
      this.landing.delete(job.id)
    }
    // It may have moved on (taken over, stopped) while git ran.
    if (this.deps.store.getJob(job.id)?.state !== 'running') return
    if (!result.ok) {
      this.core.stick(job, result.reason, `"${job.title}": ${result.note}`, progress)
      return
    }
    this.core.update(job.id, {
      ...progress,
      state: 'done',
      ...(result.moved ? { landedOn: job.base } : {}),
      waitReason: null,
      endedAt: this.core.now()
    })
  }

  // ── Waiting jobs to a start ───────────────────────────────────────────────

  /** Jobs that may start now, oldest first: queued ones, and parked ones nothing holds. */
  private waiting(): Job[] {
    const paused = this.deps.store.pauses()
    return this.deps.store
      .listJobs(['queued', 'parked'])
      .filter(
        (j) =>
          j.state === 'queued' ||
          j.parkedBy === 'quit' ||
          j.parkedBy === 'allowance' ||
          (j.parkedBy === 'pause' && !paused.squad && !paused.familiars.has(j.familiar))
      )
  }

  private async startWaiting(): Promise<void> {
    // One at a time, each awaited: a start is recorded before the next job's caps are read.
    for (const job of this.waiting()) {
      const block = await this.parts.allowance.blockFor(job)
      if (block?.spend) this.parts.asks.raiseSpendAsk(job, block.reason)
      if (block) {
        const state = block.park ? 'parked' : job.state
        if (block.reason !== job.waitReason || state !== job.state) {
          this.core.update(job.id, {
            state,
            waitReason: block.reason,
            ...(block.park ? { parkedBy: block.park } : {})
          })
        }
        continue
      }
      // Nothing holds it now (a raise, a new week): the allowance's ask is answered.
      this.parts.asks.closeOpen(job.id, 'spend', 'host')
      await this.launch(job)
    }
  }

  private async resolveModel(job: Job, familiar: Familiar): Promise<ResolvedJobModel> {
    let routed: SquadRoutedModel | null = null
    if (!job.agent?.trim() && this.deps.routeModel) {
      try {
        routed = await this.deps.routeModel(job, familiar)
      } catch (err) {
        console.warn('[squad] smart model routing failed; falling back to defaults:', err)
      }
    }
    return resolveJobModel(job, familiar, this.deps.defaults?.(), routed)
  }

  private async launch(job: Job): Promise<void> {
    const familiar = this.deps.squad().familiars.find((f) => f.id === job.familiar)
    if (!familiar) return
    if (isHubJob(job)) return this.launchInHub(job, familiar)
    const entry = this.deps.space(job.spaceId)
    if (!entry) {
      const why = 'Its space is gone from the registry'
      this.core.stick(job, why, `"${job.title}" can't start: ${why.toLowerCase()}.`)
      return
    }
    // Queued before the space was switched off, or before skipping existed.
    if (await this.skippedSlot(job)) return this.dropSlotJob(job)
    try {
      const resolved = await this.resolveModel(job, familiar)
      const brief = await this.parts.launchBrief(job)
      const outcome = await this.deps.dispatch({
        origin: { kind: 'squad-job', familiar: familiar.id, jobId: job.id },
        entry,
        prompt: jobPrompt({ ...job, brief }),
        title: `${familiar.name}: ${job.title}`,
        ...(resolved.agentId ? { agentId: resolved.agentId } : {}),
        ...(resolved.brand ? { agent: resolved.brand } : {}),
        ...(resolved.model ? { model: resolved.model } : {}),
        effort: resolved.effort,
        permissionMode: UNATTENDED,
        worktree: {
          branch: job.branch,
          ...(job.worktree ? { path: job.worktree } : {}),
          ...(job.base ? { base: job.base } : {})
        }
      })
      this.launched(job, brief, outcome, resolved)
    } catch (err) {
      // surfaced: the job's waitReason shows why it didn't start
      this.core.update(job.id, {
        waitReason: `Couldn't start: ${err instanceof Error ? err.message : String(err)}`
      })
    }
  }

  /** Start a Hub job's chat in the Hub (U34): no space to wake, no worktree to cut. */
  private async launchInHub(job: Job, familiar: Familiar): Promise<void> {
    try {
      if (!this.deps.dispatchHub) throw new Error("Kleron can't start a chat in the Hub from here")
      const resolved = await this.resolveModel(job, familiar)
      const brief = await this.parts.launchBrief(job)
      const outcome = await this.deps.dispatchHub({
        origin: { kind: 'squad-job', familiar: familiar.id, jobId: job.id },
        prompt: jobPrompt({ ...job, brief }),
        title: `${familiar.name}: ${job.title}`,
        ...(resolved.agentId ? { agentId: resolved.agentId } : {}),
        ...(resolved.brand ? { agent: resolved.brand } : {}),
        ...(resolved.model ? { model: resolved.model } : {}),
        effort: resolved.effort,
        permissionMode: UNATTENDED
      })
      this.launched(job, brief, outcome, resolved)
    } catch (err) {
      // surfaced: the job's waitReason shows why it didn't start
      this.core.update(job.id, {
        waitReason: `Couldn't start: ${err instanceof Error ? err.message : String(err)}`
      })
    }
  }

  /** Record a dispatch: the job runs in its chat, or waits (or sticks) with why. */
  private launched(
    job: Job,
    brief: string,
    outcome: HubDispatchOutcome,
    resolved: ResolvedJobModel
  ): void {
    if (!outcome.ok) {
      // A space another instance holds, or one that can't be reached, stays
      // that way: stuck for you, rather than starting the moment it frees up.
      if (outcome.lasting) {
        this.core.stick(job, outcome.error, `"${job.title}" can't start: ${outcome.error}`)
      } else {
        this.core.update(job.id, { waitReason: `Couldn't start: ${outcome.error}` })
      }
      return
    }
    const ranOn = outcome.brand ?? resolved.brand ?? null
    const branch = outcome.prepared?.branch ?? job.branch
    const resolvedAgentId =
      resolved.agentId ??
      (resolved.brand && resolved.model ? `${resolved.brand}:${resolved.model}` : resolved.model) ??
      null
    const routeReason = jobRouteReason(resolved) ?? null
    this.core.update(job.id, {
      state: 'running',
      ...(brief !== job.brief ? { brief } : {}),
      chatId: outcome.chatId,
      branch,
      worktree: outcome.prepared?.path ?? job.worktree,
      brand: ranOn,
      agentId: resolvedAgentId,
      effort: resolved.effort,
      routeReason,
      paid: !!ranOn && API_BILLED_BRANDS.has(ranOn as AgentBrand),
      // A new chat's cost starts at zero: carry what the earlier ones spent.
      costBaseUsd: job.costUsd,
      startedAt: job.startedAt ?? this.core.now(),
      waitReason: null,
      parkedBy: null
    })
    if (branch) this.captureCardGit(job, { branch })
  }

  /** Best-effort capture of a job's branch or PR URL onto its bound card (V10). */
  private captureCardGit(job: Job, patch: { branch?: string; prUrl?: string }): void {
    if (!job.cardId || !this.deps.updateCard) return
    if (!patch.branch && !patch.prUrl) return
    this.deps.updateCard(job.spaceId, job.cardId, patch).catch((err: unknown) => {
      console.warn('[squad] could not capture git metadata on card:', {
        cardId: job.cardId,
        spaceId: job.spaceId,
        err
      })
    })
  }
}
