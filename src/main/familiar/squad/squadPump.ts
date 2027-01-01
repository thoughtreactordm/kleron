// The SquadHost's pump: reads running jobs' chats to their outcome, then starts the waiting jobs
// the caps allow. Electron-free.
import { recordDiagnostic } from '../../diagnostics/record'
import { serializeError } from '@shared/diagnostics'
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

export interface ResolvedJobModel {
  agentId?: string
  brand?: string
  model?: string
  effort: ReasoningEffort | null
  source: 'card' | 'router' | 'familiar' | 'squad-default' | 'chat-default' | 'none'
  routeReason?: string
}

/**
 * Precedence: the card or job, Smart Routing, the Familiar's default, the Squad default, the app
 * default. Never inherits `chat.lastComposerSelection`.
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

export function jobRouteReason(resolved: ResolvedJobModel): string | undefined {
  switch (resolved.source) {
    case 'router':
      return resolved.routeReason?.trim() || 'Smart Routing'
    case 'card':
      return 'Card'
    case 'familiar':
      return 'Familiar default'
    case 'squad-default':
      return 'Familiars default'
    case 'chat-default':
      return 'App default'
    default:
      return undefined
  }
}

const UNATTENDED = 'auto' as const

export interface PumpParts {
  allowance: SquadAllowance
  asks: SquadAskFlow
  reviews: SquadReviews

  launchBrief(job: Job): Promise<string>
}

export class SquadPump {
  private timer: ReturnType<typeof setInterval> | null = null
  private pumping: Promise<void> | null = null
  private again = false

  private readonly unseen = new Map<string, number>()

  constructor(
    private readonly core: HostCore,
    private readonly parts: PumpParts
  ) {}

  private get deps(): HostCore['deps'] {
    return this.core.deps
  }

  /**
   * Begin pumping. A job still `running` was cut off by a crash: it parks like a quit, so it
   * resumes with the rest.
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

  dispose(reason: 'quit' | 'off'): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    const why = reason === 'quit' ? 'Kleron quit mid-job' : 'Familiar was switched off mid-job'
    for (const job of this.deps.store.listJobs(['running'])) this.park(job, 'quit', why)
  }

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

        void this.parts.reviews.poll()
      } catch (err) {
        recordDiagnostic({
          level: 'warn',
          tag: 'squad',
          msg: 'pump failed',
          data: { error: serializeError(err) }
        })
      } finally {
        this.pumping = null
      }
    })()
    return this.pumping
  }

  park(job: Job, by: JobParkedBy, why: string): void {
    const chat = job.chatId ? this.deps.readChat(job.chatId) : null
    if (job.chatId) {
      try {
        this.deps.stopChat(job.chatId)
      } catch (err) {
        recordDiagnostic({
          level: 'warn',
          tag: 'squad',
          msg: 'could not stop a job chat',
          data: { error: serializeError(err) }
        })
      }
    }
    this.core.update(job.id, {
      state: 'parked',
      parkedBy: by,
      waitReason: why,
      ...(chat ? jobProgress(job, chat, this.core.now()) : {})
    })
  }

  private async skippedSlot(job: Job): Promise<boolean> {
    if (typeof job.trigger !== 'object' || job.startedAt !== undefined || isHubJob(job)) {
      return false
    }

    // an unreadable skip setting means "don't skip": the slot's job runs as queued
    return !!(await this.deps.familiarsSkip?.(job.spaceId).catch((err) => {
      recordDiagnostic({
        level: 'warn',
        tag: 'squad:skip-read',
        msg: 'familiars skip state read failed; job runs',
        data: { spaceId: job.spaceId, jobId: job.id, error: serializeError(err) }
      })
      return null
    }))
  }

  private dropSlotJob(job: Job): void {
    const open = this.deps.store.listAsks(['open'])
    for (const ask of open.filter((a) => 'jobId' in a.ask && a.ask.jobId === job.id)) {
      this.deps.store.setAskState(ask.id, 'done', this.core.now())
    }
    this.deps.store.deleteJob(job.id)
    this.deps.onChange?.()
  }

  private async dropSkippedSlots(): Promise<void> {
    for (const job of this.deps.store.listJobs(['stuck'])) {
      if (await this.skippedSlot(job)) this.dropSlotJob(job)
    }
  }

  private pollRunning(): void {
    const now = (): number => this.core.now()
    for (const job of this.deps.store.listJobs(['running'])) {
      if (!job.chatId) continue
      const chat = this.deps.readChat(job.chatId)
      if (!chat) {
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

        const prUrl = findPrUrl(report.reply ?? chat.lastReply ?? '') ?? job.prUrl

        const nextState = job.cardId || prUrl ? 'in-review' : 'done'
        this.core.update(job.id, {
          ...progress,
          state: nextState,
          prUrl,
          prState: prUrl ? (job.prState ?? 'open') : null,
          verifyFailure: null,
          waitReason: null,
          endedAt: now()
        })
        if (prUrl) this.captureCardGit(job, { prUrl })
        continue
      }

      const error = report.error || 'The turn failed'
      const tries = job.tries + 1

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
   * A Hub job's turn ended: its reply is the brief, kept whole before the job is done, so the
   * thread line, the pin and Discord all read it. Its reply names other jobs' PRs, so it is never
   * read as its own.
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
        recordDiagnostic({
          level: 'warn',
          tag: 'squad',
          msg: 'smart model routing failed; falling back to defaults',
          data: { error: serializeError(err) }
        })
      }
    }
    return resolveJobModel(job, familiar, this.deps.defaults?.(), routed)
  }

  /** `blockFor` runs before Smart Routing, so a routed paid model meets the allowance here. */
  private holdOverspend(job: Job, resolved: ResolvedJobModel): boolean {
    const { brand } = resolved
    if (!brand || job.spendAllowed || !API_BILLED_BRANDS.has(brand as AgentBrand)) return false
    const over = this.parts.allowance.spent()
    if (!over) return false
    const reason = this.parts.allowance.spentReason(over)
    this.park(job, 'allowance', reason)
    this.parts.asks.raiseSpendAsk({ ...job, brand }, reason)
    return true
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

    if (await this.skippedSlot(job)) return this.dropSlotJob(job)
    try {
      const resolved = await this.resolveModel(job, familiar)
      if (this.holdOverspend(job, resolved)) return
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
      this.core.update(job.id, {
        waitReason: `Couldn't start: ${err instanceof Error ? err.message : String(err)}`
      })
    }
  }

  private async launchInHub(job: Job, familiar: Familiar): Promise<void> {
    try {
      if (!this.deps.dispatchHub) throw new Error("Kleron can't start a chat in the Hub from here")
      const resolved = await this.resolveModel(job, familiar)
      if (this.holdOverspend(job, resolved)) return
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
      this.core.update(job.id, {
        waitReason: `Couldn't start: ${err instanceof Error ? err.message : String(err)}`
      })
    }
  }

  private launched(
    job: Job,
    brief: string,
    outcome: HubDispatchOutcome,
    resolved: ResolvedJobModel
  ): void {
    if (!outcome.ok) {
      // A space another instance holds, or one that can't be reached, stays that way: stuck for you,
      // rather than starting the moment it frees up.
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

      costBaseUsd: job.costUsd,
      startedAt: job.startedAt ?? this.core.now(),
      waitReason: null,
      parkedBy: null
    })
    if (branch) this.captureCardGit(job, { branch })
  }

  private captureCardGit(job: Job, patch: { branch?: string; prUrl?: string }): void {
    if (!job.cardId || !this.deps.updateCard) return
    if (!patch.branch && !patch.prUrl) return
    this.deps.updateCard(job.spaceId, job.cardId, patch).catch((err: unknown) => {
      recordDiagnostic({
        level: 'warn',
        tag: 'squad',
        msg: 'could not capture git metadata on card',
        data: { cardId: job.cardId, spaceId: job.spaceId, err }
      })
    })
  }
}
