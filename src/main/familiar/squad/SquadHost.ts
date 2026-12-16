// familiar/squad/SquadHost.ts — the squad's small core (spec-familiar-squad §4,
// §5, R16). A job is one Hub-dispatched chat in a space, in its own named
// worktree, running unattended. The host checks the caps before each start,
// watches running jobs to their outcome, and parks and resumes them.
//
// Apart from the old RunEngine, which it neither uses nor grows. Electron-free:
// the window, chat dbs and provider meters come in through `SquadHostDeps`.
//
// This file is the facade: the job lifecycle (start, stop, retry, take over),
// pauses and memory live here; the rest is split along four seams that share
// a `HostCore` (`squadHostTypes.ts`): pumping (`squadPump.ts`), asks and
// hand-offs (`squadHostAsks.ts`), PR polling (`squadReviews.ts`) and the
// allowance (`squadAllowance.ts`).

import path from 'path'
import {
  HUB_JOB_SPACE,
  OPEN_JOB_STATES,
  OPEN_ROUTE_STATES,
  TAKE_OVER_STATES,
  jobBranch,
  isHubJob,
  scheduleKey,
  type Familiar,
  type FamiliarId,
  type Job,
  type JobParkedBy,
  type JobVerifyFailure,
  type JobVerifySource,
  type SquadAskBulkResult,
  type SquadAskRecord,
  type SquadAskState,
  type SquadBrief,
  type SquadMemoryEntry
} from '../../../shared/familiar/squad'
import type {
  SquadAskView,
  SquadFamiliarStatus,
  SquadSummary
} from '../../../shared/familiar/squadThread'
import { localDay } from '../../../shared/familiar/wallClock'
import { AGENT_TODO_STATUS } from '../../../shared/kanban'
import type { ReasoningEffort } from '../../../shared/modelCapabilities'
import type { FamiliarLibraryIndex } from '../../../shared/familiar/library'
import { BRIEF_LOOKBACK_MS, briefFactsSection, isBriefSlot } from './crossSpaceBrief'
import {
  MEMORY_UNUSED_JOBS,
  jobBrief,
  libraryIndexSection,
  withMemory,
  withSection,
  type JobMemory,
  type JobSubject
} from './jobBrief'
import { ANY_SPACE, briefOrder, memoryInScope, type MemorySpace } from './memoryFile'
import type { MemoryWrite, SquadMemory } from './SquadMemory'
import type { JobPatch } from './SquadStore'
import { SquadAllowance } from './squadAllowance'
import { SquadAskFlow } from './squadHostAsks'
import {
  VERIFY_DIGEST_MAX,
  jobProgress,
  truncate,
  ulid,
  type AskAction,
  type HandoffInput,
  type HandoffOutcome,
  type HostCore,
  type JobAskInput,
  type SquadHostDeps,
  type StartJobInput,
  type VerifyFailedOptions
} from './squadHostTypes'
import { SquadPump } from './squadPump'
import { SquadReviews } from './squadReviews'
import { familiarStatuses } from './squadStatus'

export {
  LOST_AFTER_MS,
  SQUAD_PUMP_MS,
  VERIFY_DIGEST_MAX,
  parseFamiliarAgent,
  type AskAction,
  type HandoffInput,
  type HandoffOutcome,
  type JobAskInput,
  type JobChatState,
  type ParsedFamiliarAgent,
  type PrFailedCheck,
  type PrStateInfo,
  type SquadAskActions,
  type SquadCaps,
  type SquadCard,
  type SquadHostDeps,
  type SquadModelDefaults,
  type SquadRoutedModel,
  type StartJobInput,
  type VerifyFailedOptions
} from './squadHostTypes'
export { jobRouteReason, resolveJobModel, type ResolvedJobModel } from './squadPump'
export { nextWeekStart, weekStart } from './squadAllowance'
export { PR_POLL_MS, findPrUrl } from './squadReviews'

const samePath = (a: string, b: string): boolean => path.resolve(a) === path.resolve(b)

/** The space a job reads memory in: its own, or every space's for a Hub job, as a thread does. */
const memorySpaceOf = (job: Job): MemorySpace => (isHubJob(job) ? ANY_SPACE : job.spaceId)

export class SquadHost {
  private readonly core: HostCore
  private readonly allowance: SquadAllowance
  private readonly askFlow: SquadAskFlow
  private readonly reviews: SquadReviews
  private readonly pumper: SquadPump

  constructor(private readonly deps: SquadHostDeps) {
    this.core = {
      deps,
      now: () => this.now(),
      update: (id, patch) => this.update(id, patch),
      stick: (job, waitReason, note, patch) => this.stick(job, waitReason, note, patch),
      verifyFailed: (id, digest, opts) => this.verifyFailed(id, digest, opts),
      pump: () => this.pump(),
      nameOf: (id) => this.nameOf(id),
      jobOf: (id) => this.jobOf(id)
    }
    this.allowance = new SquadAllowance(this.core)
    this.askFlow = new SquadAskFlow(this.core, this.allowance)
    this.reviews = new SquadReviews(this.core)
    this.pumper = new SquadPump(this.core, {
      allowance: this.allowance,
      asks: this.askFlow,
      reviews: this.reviews,
      launchBrief: (job) => this.launchBrief(job)
    })
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private nameOf(id: FamiliarId): string {
    return this.deps.squad().familiars.find((f) => f.id === id)?.name ?? id
  }

  private jobOf(jobId: string): Job {
    const job = this.deps.store.getJob(jobId)
    if (!job) throw new Error(`No squad job "${jobId}".`)
    return job
  }

  private update(id: string, patch: JobPatch): Job | null {
    const before = patch.state ? this.deps.store.getJob(id) : null
    const job = this.deps.store.updateJob(id, patch)
    this.deps.onChange?.()
    if (job && before && before.state !== job.state) {
      try {
        this.deps.onJobState?.(job, before.state, before)
      } catch (err) {
        console.warn(`[squad] following job ${id} to ${job.state} failed:`, err)
      }
    }
    return job
  }

  /**
   * End a job as stuck (U17). The stuck ask lands in Needs you first, so the
   * card that follows the job back to Agent To Do can point at it.
   */
  private stick(job: Job, waitReason: string, note: string, patch: JobPatch = {}): void {
    if (this.deps.store.openAsksFor(job.id, 'stuck').length === 0) {
      this.fileAsk(job.id, { kind: 'stuck', note }, 'host')
    }
    this.update(job.id, { ...patch, state: 'stuck', waitReason, endedAt: this.now() })
  }

  /**
   * Give a hint and retry (U17): a stuck job queues again, in the same worktree,
   * with a fresh set of tries. Every attempt from here on is told your hint. Its
   * stuck asks close.
   */
  retryJob(id: string, hint: string): Job {
    const job = this.deps.store.getJob(id)
    if (!job) throw new Error(`No squad job "${id}".`)
    if (job.state !== 'stuck') throw new Error(`"${job.title}" isn't stuck: it is ${job.state}.`)
    const text = hint.trim()
    if (!text) throw new Error('Write the hint the Familiar should get.')
    for (const ask of this.deps.store.openAsksFor(id, 'stuck')) {
      this.deps.store.setAskState(ask.id, 'done', this.now())
    }
    const out = this.update(id, {
      state: 'queued',
      tries: 0,
      verifyTries: 0,
      hint: text,
      waitReason: 'Retrying with your hint',
      endedAt: null
    })!
    void this.pump()
    return out
  }

  /**
   * Checks passed on the job's finished work (SH10): clear `verifyFailure` and
   * reset `verifyTries` to 0 (keeping `verifyTries` only while a prior GitHub
   * Actions CI failure is awaiting a green remote CI run on a new SHA so
   * CI-only failures stay bounded by `maxTries`).
   */
  verifyPassed(id: string): void {
    const job = this.deps.store.getJob(id)
    if (!job) return
    const patch: JobPatch = {}
    if (job.verifyFailure) patch.verifyFailure = null
    if (!job.lastCiFailedSha && job.verifyTries > 0) patch.verifyTries = 0
    if (Object.keys(patch).length > 0) this.update(id, patch)
  }

  /**
   * Local checks or GitHub Actions CI failed on the job's finished work (K42,
   * K48, SH10, SH11): queues again in the same worktree with `verifyFailure`
   * (capped at `VERIFY_DIGEST_MAX = 6,000` chars) and dedicated `verifyTries`
   * (separate from turn crashes), sticking with a Needs You ask once
   * `familiar.squad.maxTries` is exhausted (K49, U17).
   */
  verifyFailed(id: string, digest: string, opts: VerifyFailedOptions = {}): void {
    const job = this.deps.store.getJob(id)
    if (!job) throw new Error(`No squad job "${id}".`)
    if (job.state !== 'in-review' && job.state !== 'done') return
    const source: JobVerifySource = opts.source ?? 'local'
    const verifyTries = (job.verifyTries ?? 0) + 1
    const capped = truncate(digest.trim(), VERIFY_DIGEST_MAX)
    const verifyFailure: JobVerifyFailure = {
      digest: capped,
      source,
      ...(opts.sha ? { sha: opts.sha } : {}),
      at: this.now()
    }
    const maxTries = this.deps.caps().maxTries
    const prefix = source === 'github-ci' ? 'Checks failed (GitHub Actions CI)' : 'Checks failed'
    if (verifyTries < maxTries) {
      this.update(id, {
        verifyTries,
        verifyFailure,
        ...(opts.sha ? { lastCiFailedSha: opts.sha } : {}),
        state: 'queued',
        waitReason: `${prefix} — retrying (attempt ${verifyTries + 1}/${maxTries})`,
        endedAt: null
      })
      void this.pump()
      return
    }
    const times = verifyTries === 1 ? 'once' : `${verifyTries} times`
    const headline = capped.split('\n')[0] || `${prefix}.`
    this.stick(
      job,
      prefix,
      `"${job.title}" failed ${source === 'github-ci' ? 'GitHub Actions CI' : 'its checks'} ${times}. ${headline}`,
      {
        verifyTries,
        verifyFailure,
        ...(opts.sha ? { lastCiFailedSha: opts.sha } : {})
      }
    )
  }

  /**
   * Stop (the job chat's header, or its composer's stop): the turn stops and
   * the job ends stuck, so its card isn't sent to review half done. The ways
   * out are the stuck ones (U17): a hint and retry, Take over, or To Do.
   */
  stopJob(id: string): Job {
    const job = this.deps.store.getJob(id)
    if (!job) throw new Error(`No squad job "${id}".`)
    if (!OPEN_JOB_STATES.includes(job.state)) {
      throw new Error(`"${job.title}" isn't running: it is ${job.state}.`)
    }
    const chat = job.chatId && job.state === 'running' ? this.deps.readChat(job.chatId) : null
    // Stuck first, so the stopped turn's outcome isn't read as the job's.
    this.stick(job, 'You stopped it', `You stopped "${job.title}".`, {
      ...(chat ? jobProgress(job, chat, this.now()) : {}),
      parkedBy: null
    })
    if (job.chatId && job.state === 'running') {
      try {
        this.deps.stopChat(job.chatId)
      } catch (err) {
        console.warn('[squad] could not stop a job chat:', err)
      }
    }
    return this.deps.store.getJob(id)!
  }

  /**
   * Take over (U14): the Familiar stops for good and the job chat becomes
   * yours. Its worktree and branch stay, without the squad's hooks, and the
   * chat's next message starts a fresh session outside the unattended mode.
   * The card follows (`onJobState`): In Progress, checked out to the chat.
   */
  async takeOver(id: string): Promise<Job> {
    const job = this.deps.store.getJob(id)
    if (!job) throw new Error(`No squad job "${id}".`)
    if (!TAKE_OVER_STATES.includes(job.state)) {
      throw new Error(`"${job.title}" can't be taken over: it is ${job.state}.`)
    }
    if (!job.chatId) {
      throw new Error(`"${job.title}" hasn't started, so there is no chat to take over yet.`)
    }
    const chat = job.state === 'running' ? this.deps.readChat(job.chatId) : null
    const out = this.update(id, {
      ...(chat ? jobProgress(job, chat, this.now()) : {}),
      state: 'taken-over',
      waitReason: null,
      parkedBy: null,
      endedAt: this.now()
    })!
    // What it asked of you on its own behalf ends with it; what it drafted for you stays.
    for (const kind of ['stuck', 'spend'] as const) {
      for (const ask of this.deps.store.openAsksFor(id, kind)) {
        this.deps.store.setAskState(ask.id, 'done', this.now())
      }
    }
    this.deps.onChange?.()
    try {
      this.deps.stopChat(job.chatId)
      this.deps.endChat?.(job.chatId)
    } catch (err) {
      console.warn('[squad] could not end a job chat:', err)
    }
    if (job.worktree) await this.deps.releaseWorktree?.(job.worktree)
    return out
  }

  /**
   * Begin pumping. A job still `running` was cut off by a crash: it parks like
   * a quit, so it resumes with the rest.
   */
  start(): void {
    this.pumper.start()
  }

  /**
   * Stop pumping. `quit` and `off` park running jobs at their checkpoint and stop
   * their chats; they resume when the squad next starts (R15).
   */
  dispose(reason: 'quit' | 'off'): void {
    this.pumper.dispose(reason)
  }

  /** Read running jobs, then start what the caps allow. Calls during a pass run one more pass. */
  pump(): Promise<void> {
    return this.pumper.pump()
  }

  /** Check the in-review jobs' PRs for your merge (R27). */
  pollReviews(): Promise<void> {
    return this.reviews.poll()
  }

  /**
   * Queue a job for a Familiar. It starts on the next pump that the caps allow.
   * A schedule slot whose last job in the space hasn't ended folds into it, so
   * slots a pause held run once on resume, not once each.
   */
  async startJob(input: StartJobInput): Promise<Job> {
    const familiar = this.deps.squad().familiars.find((f) => f.id === input.familiar)
    if (!familiar) throw new Error(`No Familiar "${input.familiar}" in the squad.`)
    if (input.spaceId === HUB_JOB_SPACE) return this.startHubJob(familiar, input)
    const space = this.deps.space(input.spaceId)
    if (!space) throw new Error(`No space "${input.spaceId}".`)
    let subject: JobSubject
    let title: string
    let ref: string | undefined
    let branchTitle: string | undefined
    let base: string | undefined
    let cardAgent: string | undefined
    let cardEffort: ReasoningEffort | null | undefined
    let trigger: Job['trigger'] = 'message'
    if (input.cardId) {
      const card = await this.deps.card(input.spaceId, input.cardId)
      if (!card) throw new Error(`No card "${input.cardId}" in that space.`)
      const origin = this.askFlow.originOf(input.spaceId, input.cardId)
      const column = input.column ?? AGENT_TODO_STATUS
      const hasChecks = this.deps.verifies?.(input.spaceId) ?? false
      subject = {
        kind: 'card',
        ref: card.ref,
        title: card.title,
        body: card.body,
        ...(origin ? { origin } : {}),
        ...(card.integrationBranch ? { base: card.integrationBranch } : {}),
        ...(hasChecks ? { hasChecks: true } : {})
      }
      title = card.title
      ref = card.ref
      base = card.integrationBranch
      cardAgent = card.agent
      cardEffort = card.effort
      trigger = column
    } else if (input.message?.trim()) {
      const text = input.message.trim()
      subject = { kind: 'message', text }
      title = truncate(text.split('\n')[0], 80)
    } else if (input.schedule) {
      const { trigger: fired, slot } = input.schedule
      const waiting = this.openScheduleJob(familiar.id, input.spaceId, fired.schedule)
      if (waiting) return waiting
      subject = {
        kind: 'schedule',
        schedule: fired.schedule,
        space: space.name,
        ...(fired.section ? { section: fired.section } : {})
      }
      title = fired.section ?? `Scheduled pass (${fired.schedule})`
      // Dated, so each slot's job gets its own branch (§4).
      branchTitle = `${title} ${localDay(new Date(slot))}`
      trigger = fired
    } else {
      throw new Error('A job needs a card or a message.')
    }
    const agent = input.agent?.trim() || cardAgent?.trim() || undefined
    const effort = input.effort !== undefined ? input.effort : cardEffort
    const job: Job = {
      id: ulid(),
      familiar: familiar.id,
      spaceId: input.spaceId,
      ...(input.cardId ? { cardId: input.cardId } : {}),
      trigger,
      title,
      brief: jobBrief(familiar, subject),
      branch: jobBranch(familiar.id, branchTitle ?? title, ref),
      ...(base ? { base } : {}),
      ...(agent ? { agent } : {}),
      ...(effort !== undefined ? { effort } : {}),
      worktree: null,
      chatId: null,
      state: 'queued',
      costUsd: 0,
      costBaseUsd: 0,
      paid: false,
      tries: 0,
      verifyTries: 0,
      createdAt: this.now()
    }
    return this.queue(job)
  }

  private queue(job: Job): Job {
    this.deps.store.insertJob(job)
    this.deps.onChange?.()
    void this.pump()
    return job
  }

  /**
   * The brief's slot (U34): one job in a Hub chat for every space, with no
   * worktree and no branch. Only that slot runs in the Hub: a card or a
   * message is always some space's work.
   */
  private startHubJob(familiar: Familiar, input: StartJobInput): Job {
    const fired = input.schedule?.trigger
    if (!fired || input.cardId || input.message || !isBriefSlot(familiar.id, fired)) {
      throw new Error('Only the morning brief runs in the Hub: name a space for any other job.')
    }
    const waiting = this.openScheduleJob(familiar.id, HUB_JOB_SPACE, fired.schedule)
    if (waiting) return waiting
    const section = fired.section!
    const agent = input.agent?.trim() || undefined
    return this.queue({
      id: ulid(),
      familiar: familiar.id,
      spaceId: HUB_JOB_SPACE,
      trigger: fired,
      title: section,
      brief: jobBrief(familiar, { kind: 'brief', schedule: fired.schedule, section }),
      branch: '',
      ...(agent ? { agent } : {}),
      ...(input.effort !== undefined ? { effort: input.effort } : {}),
      worktree: null,
      chatId: null,
      state: 'queued',
      costUsd: 0,
      costBaseUsd: 0,
      paid: false,
      tries: 0,
      verifyTries: 0,
      createdAt: this.now()
    })
  }

  /** The Familiar's job for `schedule` in the space that hasn't ended yet. */
  private openScheduleJob(familiar: FamiliarId, spaceId: string, schedule: string): Job | null {
    const key = scheduleKey(schedule)
    return (
      this.deps.store
        .listJobs(OPEN_JOB_STATES)
        .find(
          (j) =>
            j.familiar === familiar &&
            j.spaceId === spaceId &&
            typeof j.trigger === 'object' &&
            scheduleKey(j.trigger.schedule) === key
        ) ?? null
    )
  }

  /**
   * Drop a job that never started: its card left Agent To Do while it waited.
   * A job that ever ran is kept, so false.
   */
  withdrawJob(id: string): boolean {
    const job = this.deps.store.getJob(id)
    if (!job || job.startedAt !== undefined || job.state === 'running') return false
    this.deps.store.deleteJob(id)
    this.deps.onChange?.()
    return true
  }

  /**
   * Parked jobs (all reasons: `pause`, `quit`, `allowance`, `lost`), oldest first (SH4).
   * When `familiar` is given, returns only that Familiar's parked jobs.
   */
  listParkedJobs(familiar?: FamiliarId): Job[] {
    const parked = this.deps.store.listJobs(['parked'])
    return familiar ? parked.filter((j) => j.familiar === familiar) : parked
  }

  /**
   * Cleanly cancel a `queued` or `parked` job without creating a `stuck` ask (SH4).
   * Closes open `spend`/`stuck` asks (`dismissed`), cancels its open `CardRoute`,
   * deletes unstarted rows, and marks started rows `cancelled` (releasing squad
   * worktree hooks and letting routing move the card back to `todo`).
   */
  cancelJob(id: string): boolean {
    const ok = this.cancelOne(id)
    if (ok) this.deps.onChange?.()
    return ok
  }

  /**
   * Cancel all matching parked jobs in one pass, emitting a single `onChange` (SH4).
   * Returns the number of jobs cleared.
   */
  clearParkedJobs(opts?: { familiar?: FamiliarId; reasons?: JobParkedBy[] }): number {
    const reasons = opts?.reasons ? new Set(opts.reasons) : null
    const targets = this.listParkedJobs(opts?.familiar).filter(
      (j) => !reasons || (j.parkedBy !== undefined && reasons.has(j.parkedBy))
    )
    let cleared = 0
    for (const job of targets) {
      if (this.cancelOne(job.id)) cleared++
    }
    if (cleared > 0) this.deps.onChange?.()
    return cleared
  }

  private cancelOne(id: string): boolean {
    const job = this.deps.store.getJob(id)
    if (!job || (job.state !== 'queued' && job.state !== 'parked')) return false
    const at = this.now()
    for (const kind of ['spend', 'stuck'] as const) {
      for (const ask of this.deps.store.openAsksFor(id, kind)) {
        this.deps.store.setAskState(ask.id, 'dismissed', at)
      }
    }
    for (const route of this.deps.store.listRoutes(OPEN_ROUTE_STATES, job.spaceId)) {
      if (route.jobId === id) {
        this.deps.store.updateRoute(route.id, { state: 'cancelled', updatedAt: at })
      }
    }
    if (job.startedAt === undefined) {
      this.deps.store.deleteJob(id)
      return true
    }
    const updated = this.deps.store.updateJob(id, {
      state: 'cancelled',
      parkedBy: null,
      waitReason: 'Cleared by you',
      endedAt: at
    })
    if (job.worktree) {
      void this.deps.releaseWorktree?.(job.worktree).catch((err: unknown) => {
        console.warn('[squad] could not release worktree on cancel:', err)
      })
    }
    if (updated && job.state !== updated.state) {
      try {
        this.deps.onJobState?.(updated, job.state, job)
      } catch (err) {
        console.warn(`[squad] following cancelled job ${id} failed:`, err)
      }
    }
    return true
  }

  /** Pause the squad (no `familiar`) or one Familiar: running jobs park, nothing new starts (U18). */
  pause(familiar?: FamiliarId): void {
    this.deps.store.setPaused(true, familiar, this.now())
    const why = familiar ? `${this.nameOf(familiar)} is paused` : 'The squad is paused'
    for (const job of this.deps.store.listJobs(['running'])) {
      if (!familiar || job.familiar === familiar) this.pumper.park(job, 'pause', why)
    }
    this.deps.onChange?.()
  }

  /** Undo `pause`. Jobs it parked resume on the next pump. */
  resume(familiar?: FamiliarId): void {
    this.deps.store.setPaused(false, familiar)
    this.deps.onChange?.()
    void this.pump()
  }

  /** Each Familiar's strip tile and peek (R24, U1). */
  statuses(familiars: readonly Familiar[]): SquadFamiliarStatus[] {
    return familiarStatuses({
      familiars,
      jobs: this.deps.store.listJobs(),
      asks: this.asks(),
      pauses: this.deps.store.pauses(),
      now: this.now()
    })
  }

  /** The Hub's Squad box (U3, U18): the pause, the allowance, the quota and the next schedule. */
  summary(familiars: readonly Familiar[]): Promise<SquadSummary> {
    return this.allowance.summary(familiars)
  }

  /** One job, or null when there is none by that id. */
  job(id: string): Job | null {
    return this.deps.store.getJob(id)
  }

  /** A Familiar's jobs, newest first: its "recent work" is these chats and their outcomes (R23). */
  jobsOf(familiar: FamiliarId, limit = 20): Job[] {
    return this.deps.store
      .listJobs()
      .filter((j) => j.familiar === familiar)
      .reverse()
      .slice(0, limit)
  }

  /** The job a session belongs to: by its chat, else by its worktree. The newest wins. */
  jobFor(where: { chatId?: string; worktree?: string }): Job | null {
    const jobs = this.deps.store.listJobs().reverse()
    const { chatId, worktree } = where
    return (
      (chatId && jobs.find((j) => j.chatId === chatId)) ||
      (worktree && jobs.find((j) => j.worktree && samePath(j.worktree, worktree))) ||
      null
    )
  }

  /** The newest morning brief, or null before the first. */
  latestBrief(): SquadBrief | null {
    return this.deps.store.latestBrief()
  }

  /** A brief job's kept reply. */
  briefOf(jobId: string): SquadBrief | null {
    return this.deps.store.briefFor(jobId)
  }

  // ── Asks and hand-offs (§6.2, R14, R32–R34): `squadHostAsks.ts` ──────────

  /**
   * File a hand-back from `jobId`. It lands in Needs you, and the job carries on
   * (R13). Throws with what to fix when the ask can't be read.
   */
  fileAsk(
    jobId: string,
    input: JobAskInput,
    raisedBy: SquadAskRecord['raisedBy'] = 'job'
  ): SquadAskRecord {
    return this.askFlow.fileAsk(jobId, input, raisedBy)
  }

  /** File multiple hand-backs from `jobId` in one pass with a single `onChange()` (SH8). */
  fileAsks(
    jobId: string,
    inputs: readonly JobAskInput[],
    raisedBy: SquadAskRecord['raisedBy'] = 'job'
  ): SquadAskRecord[] {
    return this.askFlow.fileAsks(jobId, inputs, raisedBy)
  }

  /** File cross-domain work from `jobId` into Agent To Do, or past the depth ask first (R32, R33). */
  fileHandoff(jobId: string, input: HandoffInput): Promise<HandoffOutcome> {
    return this.askFlow.fileHandoff(jobId, input)
  }

  /** Asks in `states`, oldest first: the open ones by default. */
  asks(states: readonly SquadAskState[] = ['open']): SquadAskRecord[] {
    return this.askFlow.asks(states)
  }

  /** The open asks as Needs you lists them (R23, U2): the same ones `statuses` counts. */
  askViews(familiars: readonly Familiar[]): SquadAskView[] {
    return this.askFlow.views(familiars)
  }

  /** A click on an ask (§6.2): `do` runs its action, `dismiss` drops it. */
  actOnAsk(id: string, action: AskAction, draft?: string): Promise<SquadAskRecord> {
    return this.askFlow.act(id, action, draft)
  }

  /** Act on multiple asks sequentially, emitting one `onChange()` at the end (SH8). */
  actOnAsks(ids: readonly string[], action: AskAction): Promise<SquadAskBulkResult> {
    return this.askFlow.actMany(ids, action)
  }

  // ── Allowance (§5, U18): `squadAllowance.ts` ──────────────────────────────

  /**
   * Whether the job in `worktree` may make a paid call now: some allowance is
   * left, or you allowed it once. A session that isn't a job may.
   */
  canSpend(worktree: string): boolean {
    const job = this.jobFor({ worktree })
    return !job || this.allowance.maySpend(job)
  }

  // ── Memory (§9, U24–U26, U28) ─────────────────────────────────────────────

  private openMemory(): SquadMemory {
    if (!this.deps.memory) throw new Error("The squad's memory isn't open.")
    return this.deps.memory
  }

  /**
   * A job's memory write (`kleron_squad_remember`). Its own and its space's
   * entries land at once, its own under the cap; an "about you" write becomes
   * a `memory` ask, and lands when you accept it. A Hub job has no space, so,
   * as a thread does, it names the space a space note is about (`spaceId`); any
   * other job's notes are about its own. Throws with what to do instead.
   */
  async remember(
    jobId: string,
    input: MemoryWrite,
    spaceId?: string
  ): Promise<{ landed: SquadMemoryEntry } | { asked: SquadAskRecord; entry: SquadMemoryEntry }> {
    const job = this.jobOf(jobId)
    const space = isHubJob(job) && spaceId ? spaceId : memorySpaceOf(job)
    return this.rememberAs(job.familiar, space, input, job)
  }

  /**
   * A thread's memory write (U28): as a job's, but a space add names its space
   * (`spaceId`), and anything else sees every space's entries.
   */
  async threadRemember(
    familiar: FamiliarId,
    spaceId: string | null,
    input: MemoryWrite
  ): Promise<{ landed: SquadMemoryEntry } | { asked: SquadAskRecord; entry: SquadMemoryEntry }> {
    return this.rememberAs(familiar, spaceId ?? ANY_SPACE, input)
  }

  private async rememberAs(
    familiar: FamiliarId,
    spaceId: MemorySpace,
    input: MemoryWrite,
    job?: Job
  ): Promise<{ landed: SquadMemoryEntry } | { asked: SquadAskRecord; entry: SquadMemoryEntry }> {
    const memory = this.openMemory()
    const change = await memory.plan({ ...input, familiar, spaceId })
    if (change.entry.scope.kind !== 'you') return { landed: await memory.apply(change) }
    const rec = this.askFlow.fileMemoryAsk(change.op, change.entry, familiar, job)
    return { asked: rec, entry: change.entry }
  }

  /** Entry bodies by id for a job (`kleron_squad_recall`); each one's `usedAt` moves to now. */
  async recall(
    jobId: string,
    ids: readonly string[]
  ): Promise<{ entries: SquadMemoryEntry[]; missing: string[] }> {
    const job = this.jobOf(jobId)
    return this.openMemory().recall(job.familiar, memorySpaceOf(job), ids)
  }

  /** Entry bodies by id for a Familiar's thread, which sees every space's (U28). */
  async threadRecall(
    familiar: FamiliarId,
    ids: readonly string[]
  ): Promise<{ entries: SquadMemoryEntry[]; missing: string[] }> {
    return this.openMemory().recall(familiar, ANY_SPACE, ids)
  }

  /**
   * What a Familiar's thread loads on each session start (U28): the entries in
   * its scope (about you, its own, and every space's), in brief order. Keys
   * narrow a job to its card; a thread has none, so it sees them all.
   */
  threadMemory(familiar: FamiliarId): SquadMemoryEntry[] {
    if (!this.deps.memory) return []
    return this.deps.memory
      .listCached()
      .filter((e) => memoryInScope(e.scope, familiar, ANY_SPACE))
      .sort(briefOrder)
  }

  /** Compact top-15 Library index for a Familiar's thread steer or job brief (FP4 §6.3). */
  threadLibrary(familiar: FamiliarId): FamiliarLibraryIndex {
    if (!this.deps.library) return { total: 0, items: [] }
    try {
      return this.deps.library.listIndex(familiar)
    } catch (err) {
      console.warn('[squad] reading library index failed:', { familiar, err })
      return { total: 0, items: [] }
    }
  }

  /**
   * A job's memory as it first launches (U25, U26): the entries matching its
   * card, and the Familiar's own notes unused for {@link MEMORY_UNUSED_JOBS} or
   * more of its jobs. Unused counts the Familiar's jobs started since the note
   * was last recalled (or written), not time.
   */
  private async jobMemory(job: Job): Promise<JobMemory | null> {
    const { memory } = this.deps
    if (!memory) return null
    const card = job.cardId ? await this.deps.card(job.spaceId, job.cardId) : null
    const matched = await memory.match({
      familiar: job.familiar,
      spaceId: memorySpaceOf(job),
      ...(card ? { card: { workstream: card.workstream, labels: card.labels } } : {})
    })
    const started = this.deps.store
      .listJobs()
      .filter((j) => j.familiar === job.familiar && j.startedAt !== undefined)
      .map((j) => j.startedAt!)
    const unused = (await memory.list())
      .filter((e) => e.scope.kind === 'familiar' && e.scope.familiar === job.familiar)
      .filter((e) => {
        const since = e.usedAt ?? e.createdAt
        return started.filter((t) => t > since).length >= MEMORY_UNUSED_JOBS
      })
      .sort((a, b) => (a.usedAt ?? a.createdAt) - (b.usedAt ?? b.createdAt))
    return { matched, unused }
  }

  /**
   * The brief a job first launches with: its memory and Library index join it
   * then, plus a Hub job's facts across every space (U34, FP4). Never throws.
   */
  private async launchBrief(job: Job): Promise<string> {
    if (job.startedAt !== undefined) return job.brief
    let brief = job.brief
    if (isHubJob(job)) brief = withSection(brief, this.briefFacts())
    const spaceName = (id: string): string => this.deps.space(id)?.name ?? id
    const library = this.threadLibrary(job.familiar)
    try {
      const mem = await this.jobMemory(job)
      if (mem) return withMemory(brief, { ...mem, library, spaceName })
      return withSection(brief, libraryIndexSection(library, spaceName))
    } catch (err) {
      console.warn('[squad] reading memory for job failed:', { jobId: job.id, err })
      return withSection(brief, libraryIndexSection(library, spaceName))
    }
  }

  /** What the squad saw across every space since the last brief (U35). Never throws. */
  private briefFacts(): string[] {
    try {
      const now = this.now()
      const last = this.deps.store.latestBrief()?.at
      return briefFactsSection({
        asks: this.askViews(this.deps.squad().familiars),
        attention: this.deps.attention?.() ?? [],
        jobs: this.deps.store.listJobs(),
        since: last ?? now - BRIEF_LOOKBACK_MS,
        spaceName: (id) => this.deps.space(id)?.name ?? id,
        now
      })
    } catch (err) {
      console.warn("[squad] reading the brief's facts failed:", err)
      return []
    }
  }
}
