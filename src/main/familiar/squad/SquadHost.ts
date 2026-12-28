// The squad's core: starts jobs under the caps, watches them to their outcome, and parks and
// resumes them. Electron-free.
import { recordDiagnostic } from '../../diagnostics/record'
import { serializeError } from '@shared/diagnostics'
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
  type SquadBrief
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
import { ABOUT_YOU_FILENAME, applyMarkdownEdit } from './aboutYou'
import { BRIEF_LOOKBACK_MS, briefFactsSection, isBriefSlot } from './crossSpaceBrief'
import {
  aboutYouSection,
  jobBrief,
  libraryIndexSection,
  withSection,
  type JobSubject
} from './jobBrief'
import type { JobPatch } from './SquadStore'
import { SquadAllowance } from './squadAllowance'
import { SquadAskFlow } from './squadHostAsks'
import {
  VERIFY_DIGEST_MAX,
  jobProgress,
  truncate,
  ulid,
  type AskAction,
  type DocEditProposalInput,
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
  type DocEditProposalInput,
  type VerifyFailedOptions
} from './squadHostTypes'
export { jobRouteReason, resolveJobModel, type ResolvedJobModel } from './squadPump'
export { nextWeekStart, weekStart } from './squadAllowance'
export { PR_POLL_MS, findPrUrl } from './squadReviews'

const samePath = (a: string, b: string): boolean => path.resolve(a) === path.resolve(b)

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
        recordDiagnostic({
          level: 'warn',
          tag: 'squad',
          msg: 'following job {id} to {jobState} failed',
          data: { id: id, jobState: job.state, error: serializeError(err) }
        })
      }
    }
    return job
  }

  private stick(job: Job, waitReason: string, note: string, patch: JobPatch = {}): void {
    if (this.deps.store.openAsksFor(job.id, 'stuck').length === 0) {
      this.fileAsk(job.id, { kind: 'stuck', note }, 'host')
    }
    this.update(job.id, { ...patch, state: 'stuck', waitReason, endedAt: this.now() })
  }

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
   * `verifyTries` is kept while a GitHub Actions failure awaits a green run on a new SHA, so
   * CI-only failures stay bounded by `maxTries`.
   */
  verifyPassed(id: string): void {
    const job = this.deps.store.getJob(id)
    if (!job) return
    const patch: JobPatch = {}
    if (job.verifyFailure) patch.verifyFailure = null
    if (!job.lastCiFailedSha && job.verifyTries > 0) patch.verifyTries = 0
    if (Object.keys(patch).length > 0) this.update(id, patch)
  }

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
   * Stop (the job chat's header, or its composer's stop): the turn stops and the job ends stuck,
   * so its card isn't sent to review half done. The ways out are the stuck ones: a hint and retry,
   * Take over, or To Do.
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
        recordDiagnostic({
          level: 'warn',
          tag: 'squad',
          msg: 'could not stop a job chat',
          data: { error: serializeError(err) }
        })
      }
    }
    return this.deps.store.getJob(id)!
  }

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
      recordDiagnostic({
        level: 'warn',
        tag: 'squad',
        msg: 'could not end a job chat',
        data: { error: serializeError(err) }
      })
    }
    if (job.worktree) await this.deps.releaseWorktree?.(job.worktree)
    return out
  }

  /**
   * Begin pumping. A job still `running` was cut off by a crash: it parks like a quit, so it
   * resumes with the rest.
   */
  start(): void {
    this.pumper.start()
  }

  dispose(reason: 'quit' | 'off'): void {
    this.pumper.dispose(reason)
  }

  pump(): Promise<void> {
    return this.pumper.pump()
  }

  pollReviews(): Promise<void> {
    return this.reviews.poll()
  }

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
   * Drop a job that never started: its card left Agent To Do while it waited. A job that ever ran
   * is kept, so false.
   */
  withdrawJob(id: string): boolean {
    const job = this.deps.store.getJob(id)
    if (!job || job.startedAt !== undefined || job.state === 'running') return false
    this.deps.store.deleteJob(id)
    this.deps.onChange?.()
    return true
  }

  listParkedJobs(familiar?: FamiliarId): Job[] {
    const parked = this.deps.store.listJobs(['parked'])
    return familiar ? parked.filter((j) => j.familiar === familiar) : parked
  }

  cancelJob(id: string): boolean {
    const ok = this.cancelOne(id)
    if (ok) this.deps.onChange?.()
    return ok
  }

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
        recordDiagnostic({
          level: 'warn',
          tag: 'squad',
          msg: 'could not release worktree on cancel',
          data: { error: serializeError(err) }
        })
      })
    }
    if (updated && job.state !== updated.state) {
      try {
        this.deps.onJobState?.(updated, job.state, job)
      } catch (err) {
        recordDiagnostic({
          level: 'warn',
          tag: 'squad',
          msg: 'following cancelled job {id} failed',
          data: { id: id, error: serializeError(err) }
        })
      }
    }
    return true
  }

  pause(familiar?: FamiliarId): void {
    this.deps.store.setPaused(true, familiar, this.now())
    const why = familiar ? `${this.nameOf(familiar)} is paused` : 'The squad is paused'
    for (const job of this.deps.store.listJobs(['running'])) {
      if (!familiar || job.familiar === familiar) this.pumper.park(job, 'pause', why)
    }
    this.deps.onChange?.()
  }

  resume(familiar?: FamiliarId): void {
    this.deps.store.setPaused(false, familiar)
    this.deps.onChange?.()
    void this.pump()
  }

  statuses(familiars: readonly Familiar[]): SquadFamiliarStatus[] {
    return familiarStatuses({
      familiars,
      jobs: this.deps.store.listJobs(),
      asks: this.asks(),
      pauses: this.deps.store.pauses(),
      now: this.now()
    })
  }

  summary(familiars: readonly Familiar[]): Promise<SquadSummary> {
    return this.allowance.summary(familiars)
  }

  job(id: string): Job | null {
    return this.deps.store.getJob(id)
  }

  jobsOf(familiar: FamiliarId, limit = 20): Job[] {
    return this.deps.store
      .listJobs()
      .filter((j) => j.familiar === familiar)
      .reverse()
      .slice(0, limit)
  }

  jobFor(where: { chatId?: string; worktree?: string }): Job | null {
    const jobs = this.deps.store.listJobs().reverse()
    const { chatId, worktree } = where
    return (
      (chatId && jobs.find((j) => j.chatId === chatId)) ||
      (worktree && jobs.find((j) => j.worktree && samePath(j.worktree, worktree))) ||
      null
    )
  }

  latestBrief(): SquadBrief | null {
    return this.deps.store.latestBrief()
  }

  briefOf(jobId: string): SquadBrief | null {
    return this.deps.store.briefFor(jobId)
  }

  fileAsk(
    jobId: string,
    input: JobAskInput,
    raisedBy: SquadAskRecord['raisedBy'] = 'job'
  ): SquadAskRecord {
    return this.askFlow.fileAsk(jobId, input, raisedBy)
  }

  fileAsks(
    jobId: string,
    inputs: readonly JobAskInput[],
    raisedBy: SquadAskRecord['raisedBy'] = 'job'
  ): SquadAskRecord[] {
    return this.askFlow.fileAsks(jobId, inputs, raisedBy)
  }

  fileHandoff(jobId: string, input: HandoffInput): Promise<HandoffOutcome> {
    return this.askFlow.fileHandoff(jobId, input)
  }

  asks(states: readonly SquadAskState[] = ['open']): SquadAskRecord[] {
    return this.askFlow.asks(states)
  }

  askViews(familiars: readonly Familiar[]): SquadAskView[] {
    return this.askFlow.views(familiars)
  }

  actOnAsk(id: string, action: AskAction, draft?: string): Promise<SquadAskRecord> {
    return this.askFlow.act(id, action, draft)
  }

  actOnAsks(ids: readonly string[], action: AskAction): Promise<SquadAskBulkResult> {
    return this.askFlow.actMany(ids, action)
  }

  canSpend(worktree: string): boolean {
    const job = this.jobFor({ worktree })
    return !job || this.allowance.maySpend(job)
  }

  async proposeDocEdit(jobId: string, input: DocEditProposalInput): Promise<SquadAskRecord> {
    const job = this.jobOf(jobId)
    return this.proposeDocEditAs(job.familiar, input, job)
  }

  async threadProposeDocEdit(
    familiar: FamiliarId,
    input: DocEditProposalInput
  ): Promise<SquadAskRecord> {
    return this.proposeDocEditAs(familiar, input)
  }

  private async proposeDocEditAs(
    familiar: FamiliarId,
    input: DocEditProposalInput,
    job?: Job
  ): Promise<SquadAskRecord> {
    const summary = input.summary.replace(/\s+/g, ' ').trim()
    if (!summary) throw new Error('summary is required')
    const section =
      input.section
        ?.trim()
        .replace(/^#+\s*/, '')
        .trim() || undefined

    let current: string
    let targetLabel: string
    if (input.target === 'playbook') {
      if (!this.deps.playbooks) throw new Error("Kleron's playbook editor isn't open.")
      current = await this.deps.playbooks.readPlaybookBody(familiar)
      targetLabel = `${familiar}.md`
    } else {
      if (!this.deps.aboutYou) throw new Error("Kleron's About you file isn't open.")
      current = await this.deps.aboutYou.read()
      targetLabel = ABOUT_YOU_FILENAME
    }

    const { preview } = applyMarkdownEdit(
      current,
      {
        op: input.op,
        ...(section ? { section } : {}),
        ...(input.find !== undefined ? { find: input.find } : {}),
        content: input.content
      },
      { targetLabel, drift: false }
    )

    return this.askFlow.fileDocEditAsk(
      {
        kind: 'doc-edit',
        target: input.target,
        op: input.op,
        summary,
        ...(section ? { section } : {}),
        ...(input.op === 'replace' && input.find !== undefined ? { find: input.find } : {}),
        content: input.content,
        ...(preview.before !== undefined ? { before: preview.before } : {}),
        after: preview.after
      },
      familiar,
      job
    )
  }

  threadAboutYou(): string {
    return this.deps.aboutYou ? this.deps.aboutYou.readCached() : ''
  }

  threadLibrary(familiar: FamiliarId): FamiliarLibraryIndex {
    if (!this.deps.library) return { total: 0, items: [] }
    try {
      return this.deps.library.listIndex(familiar)
    } catch (err) {
      recordDiagnostic({
        level: 'warn',
        tag: 'squad',
        msg: 'reading library index failed',
        data: { familiar, err }
      })
      return { total: 0, items: [] }
    }
  }

  private async launchBrief(job: Job): Promise<string> {
    if (job.startedAt !== undefined) return job.brief
    let brief = job.brief
    if (isHubJob(job)) brief = withSection(brief, this.briefFacts())
    const spaceName = (id: string): string => this.deps.space(id)?.name ?? id
    const library = this.threadLibrary(job.familiar)
    if (this.deps.aboutYou) {
      try {
        const raw = await this.deps.aboutYou.read()
        brief = withSection(brief, aboutYouSection(raw))
      } catch (err) {
        recordDiagnostic({
          level: 'warn',
          tag: 'squad',
          msg: 'reading you.md for job failed',
          data: { jobId: job.id, err }
        })
      }
    }
    return withSection(brief, libraryIndexSection(library, spaceName))
  }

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
      recordDiagnostic({
        level: 'warn',
        tag: 'squad',
        msg: "reading the brief's facts failed",
        data: { error: serializeError(err) }
      })
      return []
    }
  }
}
