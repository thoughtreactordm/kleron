// familiar/squad/SquadHost.ts — the squad's small core (spec-familiar-squad §4,
// §5, R16). A job is one Hub-dispatched chat in a space, in its own named
// worktree, running unattended. The host checks the caps before each start,
// watches running jobs to their outcome, and parks and resumes them.
//
// Apart from the old RunEngine, which it neither uses nor grows. Electron-free:
// the window, chat dbs and provider meters come in through `SquadHostDeps`.

import path from 'path'
import { monotonicFactory } from 'ulid'
import type { AgentBrand } from '../../../shared/adapters/types'
import type { ProviderUsageSnapshot } from '../../../shared/providerUsage'
import {
  API_BILLED_BRANDS,
  HANDOFF_MAX_DEPTH,
  HUB_JOB_SPACE,
  OPEN_JOB_STATES,
  TAKE_OVER_STATES,
  jobBranch,
  isHubJob,
  scheduleKey,
  type CardHandoff,
  type Familiar,
  type FamiliarId,
  type Job,
  type JobParkedBy,
  type JobPrState,
  type JobState,
  type SquadAsk,
  type SquadAskRecord,
  type SquadAskState,
  type SquadBrief,
  type SquadColumnTrigger,
  type SquadMemoryEntry,
  type SquadScheduleTrigger,
  type SquadSnapshot
} from '../../../shared/familiar/squad'
import type {
  SquadAskView,
  SquadFamiliarStatus,
  SquadSummary
} from '../../../shared/familiar/squadThread'
import { localDay, systemTimeZone } from '../../../shared/familiar/wallClock'
import { AGENT_PLANNING_STATUS, AGENT_TODO_STATUS } from '../../../shared/kanban'
import type { FamiliarsSkip, SpaceEntry } from '../../../shared/spaces'
import type {
  DispatchReport,
  HubDispatchInput,
  HubDispatchOutcome,
  HubJobDispatchInput
} from '../../kleron-tools/hub'
import {
  BRIEF_LOOKBACK_MS,
  briefFactsSection,
  isBriefSlot,
  type BriefAttention
} from './crossSpaceBrief'
import {
  MEMORY_UNUSED_JOBS,
  jobBrief,
  jobPrompt,
  withMemory,
  withSection,
  type JobMemory,
  type JobOrigin,
  type JobSubject
} from './jobBrief'
import type { LandResult } from './landJob'
import { ANY_SPACE, briefOrder, memoryInScope, type MemorySpace } from './memoryFile'
import type { MemoryWrite, SquadMemory } from './SquadMemory'
import { parseDeleteTarget, parsePostTarget, type DeleteTarget, type PostTarget } from './squadAsks'
import type { JobPatch, SquadStore } from './SquadStore'
import { askViews, familiarStatuses, squadSummary, subscriptionBrands } from './squadStatus'

// Monotonic: jobs claimed in the same millisecond keep their order (`ORDER BY created_at, id`).
const ulid = monotonicFactory()

/** The caps a start checks (§5). Defaults with no ceilings (R7). */
export interface SquadCaps {
  maxDomains: number
  maxConcurrent: number
  allowanceUsdPerWeek: number
  /** 0–1: no new job starts once a subscription window is this full. */
  quotaReserve: number
  maxTries: number
}

/** A board card as a job reads it. */
export interface SquadCard {
  id: string
  /** The workstream id, e.g. `WS9-4`: it names the branch (R17). */
  ref?: string
  /** The workstream tag, e.g. `WS9`: a card the job files joins it by default. */
  workstream?: string
  /** The workstream's integration branch: the job is cut from it and lands on it. */
  integrationBranch?: string
  /** The workstream's spec doc: where a planning job's plan goes. */
  workstreamSpec?: string
  /** The card's `specRef`: the spec section a planning job cuts into cards. */
  specRef?: string
  /** The card's labels: memory keys match them (U25). */
  labels?: string[]
  title: string
  body: string
}

/** A card a job files into Agent To Do for another domain (R32). No recipient: routing picks. */
export interface HandoffInput {
  title: string
  /** The context the receiving job needs. */
  body: string
  /** Defaults to the workstream of the card the job works. */
  workstream?: string
  labels?: string[]
}

/** A filed hand-off, or the ask it became past the depth (R33). */
export type HandoffOutcome = { filed: CardHandoff; card: SquadCard } | { asked: SquadAskRecord }

/** A job chat's state, read from its space's chat db and the window's status report. */
export interface JobChatState {
  report: DispatchReport
  /** What the chat has cost so far. */
  costUsd: number
  /** The latest agent message, for the checkpoint. */
  lastReply: string | null
}

export interface SquadHostDeps {
  store: SquadStore
  squad(): SquadSnapshot
  caps(): SquadCaps
  space(spaceId: string): SpaceEntry | null
  /**
   * Why Familiars' automatic runs skip the space (switched off, no git), or
   * null. A schedule slot's job that never ran is dropped there, not stuck.
   */
  familiarsSkip?(spaceId: string): Promise<FamiliarsSkip | null>
  card(spaceId: string, cardId: string): SquadCard | null
  /** Create a card in the space's Agent To Do. Without it, a job can't file hand-offs. */
  fileCard?(spaceId: string, input: HandoffInput): SquadCard
  /** Hub dispatch (`HubChatsBackend.dispatch`). */
  dispatch(input: HubDispatchInput): Promise<HubDispatchOutcome>
  /**
   * Start a Hub job's chat in the Hub (`HubChatsBackend.dispatchHub`). Without
   * it, a Hub job can't start.
   */
  dispatchHub?(input: HubJobDispatchInput): Promise<HubDispatchOutcome>
  /** The live spaces' chats waiting on a prompt: the brief's Needs you lists them. */
  attention?(): BriefAttention[]
  /** Null when no live space holds the chat. */
  readChat(chatId: string): JobChatState | null
  /** Stop the chat's running turn. */
  stopChat(chatId: string): void
  /**
   * End the chat's agent session, so its next message starts one fresh: out of
   * the unattended mode and the squad's gate (Take over, U14).
   */
  endChat?(chatId: string): void
  /** Hand a job's worktree to you: its squad hooks come out (Take over, U14). */
  releaseWorktree?(worktree: string): Promise<void>
  /**
   * Fast-forward a finished job's base to its branch (`landJob.ts`). Without
   * it, a job with a base ends in review for you to merge.
   */
  land?(job: Job & { base: string; worktree: string }): Promise<LandResult>
  /** Subscription meters (`providerUsage`) for the quota reserve. */
  usage?: { get(brand: AgentBrand): Promise<ProviderUsageSnapshot | null> }
  /** What a click on an ask runs (§6.2). Without it, Send and Delete fail with why. */
  act?: SquadAskActions
  /** The squad's memory (§9). Without it, remember and recall say memory is off. */
  memory?: SquadMemory
  /**
   * Where an in-review job's PR stands on GitHub (R27); null when GitHub can't
   * say. Without it, a PR stays in review until you end the job yourself.
   */
  prState?(job: Job): Promise<JobPrState | null>
  now?: () => number
  /** Called after any job or pause changes. */
  onChange?: () => void
  /**
   * Called when a job moves to another state, with the one it left and the job
   * as it was: card jobs move their card (R27), and the thread gets a line.
   */
  onJobState?: (job: Job, from: JobState, before: Job) => void
  /** Called when a job's ask lands in Needs you: the Familiar's thread gets a line (R25). */
  onAsk?: (rec: SquadAskRecord, job: Job) => void
}

/** The host actions behind an ask's buttons, run in the job's space. */
export interface SquadAskActions {
  /** Send: post `draft` to `target` as you. */
  post(job: Job, target: PostTarget, draft: string): Promise<void>
  /** Delete: remove what the ask names. */
  remove(job: Job, target: DeleteTarget): Promise<void>
}

/** A job's hand-back, as `kleron_squad_ask` takes it (§6.2). */
export type JobAskInput =
  | { kind: 'post'; target: string; draft: string }
  | { kind: 'delete'; what: string; target: string }
  | { kind: 'spend'; why: string; usd?: number }
  | { kind: 'stuck'; note: string }
  /** A plan to approve, filed by `kleron_plan_propose` (K43), never by `kleron_squad_ask`. */
  | Omit<Extract<SquadAsk, { kind: 'plan' }>, 'jobId'>

/** A click on an ask: its action (Send, Delete, Allow once, or OK for a stuck note), or Dismiss. */
export type AskAction = 'do' | 'dismiss'

export interface StartJobInput {
  familiar: FamiliarId
  /** {@link HUB_JOB_SPACE} for a Hub job: only the brief's schedule slot runs there (U34). */
  spaceId: string
  /** A card job. Without it, `message` is the job, or else `schedule`. */
  cardId?: string
  /** The trigger column a card job was routed from (K18): Agent Planning plans it. Default Agent To Do. */
  column?: SquadColumnTrigger
  message?: string
  /** A schedule slot (WS37-18): the trigger that fired, and the slot it fired for. */
  schedule?: { trigger: SquadScheduleTrigger; slot: number }
}

/** How often running jobs are read and waiting ones retried. */
export const SQUAD_PUMP_MS = 15_000

/** How often each in-review job's PR is checked for your merge. */
export const PR_POLL_MS = 60_000

/** How long a running job's chat may stay unreadable before the job parks as lost. */
export const LOST_AFTER_MS = 2 * 60_000

/** The checkpoint keeps this much of the latest reply. */
const CHECKPOINT_MAX = 2_000

/** The unattended mode jobs run in (R13): no prompts mid-job; hooks hold the hard lines. */
const UNATTENDED = 'auto' as const

const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g

/** The last pull request link in `text`. */
export function findPrUrl(text: string): string | null {
  const all = text.match(PR_URL)
  return all ? all[all.length - 1] : null
}

/** Monday 00:00 local time of the week holding `now`: where the weekly allowance resets. */
export function weekStart(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d.getTime()
}

/** Monday 00:00 local time of the week after `now`'s: where this week's allowance resets. */
export function nextWeekStart(now: number): number {
  const d = new Date(weekStart(now))
  d.setDate(d.getDate() + 7)
  return d.getTime()
}

/** A Familiar's `agent` as a brand and model: `claude:sonnet`, or just `claude`. */
export function parseFamiliarAgent(agent: string | null): { brand?: string; model?: string } {
  const text = agent?.trim()
  if (!text) return {}
  const at = text.indexOf(':')
  if (at === -1) return { brand: text }
  return { brand: text.slice(0, at), model: text.slice(at + 1) || undefined }
}

const truncate = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}…` : text

/** Why a job can't start now: it waits queued, or parks when paused. `spend`: the allowance holds it. */
type Block = { reason: string; park?: JobParkedBy; spend?: boolean }

const samePath = (a: string, b: string): boolean => path.resolve(a) === path.resolve(b)

/** The space a job reads memory in: its own, or every space's for a Hub job, as a thread does. */
const memorySpaceOf = (job: Job): MemorySpace => (isHubJob(job) ? ANY_SPACE : job.spaceId)

export class SquadHost {
  private timer: ReturnType<typeof setInterval> | null = null
  private pumping: Promise<void> | null = null
  private again = false
  /** When each running job's chat was first found unreadable. */
  private readonly unseen = new Map<string, number>()
  /** When each in-review job's PR was last checked. */
  private readonly prChecked = new Map<string, number>()
  /** Finished jobs whose branch is landing on their base right now. */
  private readonly landing = new Set<string>()
  private reviewing: Promise<void> | null = null

  constructor(private readonly deps: SquadHostDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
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
      hint: text,
      waitReason: 'Retrying with your hint',
      endedAt: null
    })!
    void this.pump()
    return out
  }

  /**
   * Verify failed on the job's finished work (K42, K48): it queues again in the
   * same worktree with the digest as where it got to. The failures count as
   * tries, so past `maxTries` it is stuck instead (K49), with the same three
   * ways out (U17).
   */
  verifyFailed(id: string, digest: string): void {
    const job = this.deps.store.getJob(id)
    if (!job) throw new Error(`No squad job "${id}".`)
    if (job.state !== 'in-review' && job.state !== 'done') return
    const tries = job.tries + 1
    const checkpoint = {
      summary: truncate(
        `The work was finished, but the project's checks failed on it. Fix these, then finish again:\n\n${digest}`,
        CHECKPOINT_MAX
      ),
      at: this.now()
    }
    if (tries < this.deps.caps().maxTries) {
      this.update(id, {
        checkpoint,
        tries,
        state: 'queued',
        waitReason: 'Checks failed: retrying with the digest',
        endedAt: null
      })
      void this.pump()
      return
    }
    const times = tries === 1 ? 'once' : `${tries} times`
    // The digest's headline ("Checks failed: 2 of 3 …"); the whole digest is the checkpoint.
    const headline = digest.split('\n')[0]
    this.stick(job, 'Checks failed', `"${job.title}" failed its checks ${times}. ${headline}`, {
      checkpoint,
      tries
    })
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
      ...(chat ? this.progress(job, chat) : {}),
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
      ...(chat ? this.progress(job, chat) : {}),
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
    for (const job of this.deps.store.listJobs(['running'])) {
      this.update(job.id, {
        state: 'parked',
        parkedBy: 'quit',
        waitReason: 'Kleron stopped mid-job'
      })
    }
    if (!this.timer) this.timer = setInterval(() => void this.pump(), SQUAD_PUMP_MS)
    void this.dropSkippedSlots()
  }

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
      this.deps.store.setAskState(ask.id, 'done', this.now())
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

  /**
   * Queue a job for a Familiar. It starts on the next pump that the caps allow.
   * A schedule slot whose last job in the space hasn't ended folds into it, so
   * slots a pause held run once on resume, not once each.
   */
  startJob(input: StartJobInput): Job {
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
    let trigger: Job['trigger'] = 'message'
    if (input.cardId) {
      const card = this.deps.card(input.spaceId, input.cardId)
      if (!card) throw new Error(`No card "${input.cardId}" in that space.`)
      const origin = this.originOf(input.spaceId, input.cardId)
      const column = input.column ?? AGENT_TODO_STATUS
      subject = {
        kind: 'card',
        ref: card.ref,
        title: card.title,
        body: card.body,
        ...(column === AGENT_PLANNING_STATUS
          ? {
              planning: {
                taskId: card.id,
                ...(card.specRef ? { specRef: card.specRef } : {}),
                ...(card.workstream ? { workstream: card.workstream } : {}),
                ...(card.workstreamSpec ? { workstreamSpec: card.workstreamSpec } : {})
              }
            }
          : {}),
        ...(origin ? { origin } : {}),
        ...(card.integrationBranch ? { base: card.integrationBranch } : {})
      }
      title = card.title
      ref = card.ref
      base = card.integrationBranch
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
      worktree: null,
      chatId: null,
      state: 'queued',
      costUsd: 0,
      costBaseUsd: 0,
      paid: false,
      tries: 0,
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
    return this.queue({
      id: ulid(),
      familiar: familiar.id,
      spaceId: HUB_JOB_SPACE,
      trigger: fired,
      title: section,
      brief: jobBrief(familiar, { kind: 'brief', schedule: fired.schedule, section }),
      branch: '',
      worktree: null,
      chatId: null,
      state: 'queued',
      costUsd: 0,
      costBaseUsd: 0,
      paid: false,
      tries: 0,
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

  // ── Hand-offs (R32–R34) ───────────────────────────────────────────────────

  /**
   * The job that filed `cardId`, as the receiving brief tells it (R34). Its
   * checkpoint is read now, so a pickup gets where it has got to since filing.
   */
  private originOf(spaceId: string, cardId: string): JobOrigin | null {
    const h = this.deps.store.handoffForCard(spaceId, cardId)
    if (!h) return null
    const summary = this.deps.store.getJob(h.fromJobId)?.checkpoint?.summary ?? h.summary
    return {
      by: this.nameOf(h.familiar),
      from: h.from,
      depth: h.depth,
      ...(summary ? { summary } : {})
    }
  }

  /** How "Filed by Vivi · from …" names a job: its card's workstream id, else its title. */
  private fromLabel(job: Job): string {
    const ref = job.cardId ? this.deps.card(job.spaceId, job.cardId)?.ref : undefined
    return ref ?? `"${job.title}"`
  }

  /**
   * File cross-domain work from `jobId` into Agent To Do (R32). Routing sends
   * it on like any card. A job that itself came from a hand-off can't hand off
   * again: the card waits in Needs you for your OK instead (R33).
   */
  fileHandoff(jobId: string, input: HandoffInput): HandoffOutcome {
    const job = this.deps.store.getJob(jobId)
    if (!job) throw new Error(`No squad job "${jobId}".`)
    const title = input.title.trim()
    if (!title) throw new Error('A card needs a title.')
    const card: HandoffInput = {
      title,
      body: input.body.trim(),
      ...(input.labels?.length ? { labels: input.labels } : {})
    }
    const workstream =
      input.workstream?.trim() ||
      (job.cardId ? this.deps.card(job.spaceId, job.cardId)?.workstream : undefined)
    if (workstream) card.workstream = workstream

    const depth = this.depthFrom(job)
    if (depth > HANDOFF_MAX_DEPTH) {
      const rec: SquadAskRecord = {
        id: ulid(),
        ask: {
          kind: 'handoff',
          jobId,
          title,
          body: card.body,
          ...(workstream ? { workstream } : {}),
          from: this.fromLabel(job)
        },
        familiar: job.familiar,
        raisedBy: 'host',
        state: 'open',
        createdAt: this.now()
      }
      this.deps.store.insertAsk(rec)
      this.deps.onChange?.()
      this.raised(rec, job)
      return { asked: rec }
    }
    return this.file(job, card, depth)
  }

  /** The depth a card filed from `job` has: one past the hand-off its own card came from. */
  private depthFrom(job: Job): number {
    const origin = job.cardId ? this.deps.store.handoffForCard(job.spaceId, job.cardId) : null
    return (origin?.depth ?? 0) + 1
  }

  private file(job: Job, input: HandoffInput, depth: number): HandoffOutcome {
    if (!this.deps.fileCard) throw new Error("Kleron can't file cards from here.")
    // Where the job has got to, fresh: the receiving brief carries it (R34).
    const chat = job.chatId ? this.deps.readChat(job.chatId) : null
    const progress = chat ? this.progress(job, chat) : {}
    const current = Object.keys(progress).length ? (this.update(job.id, progress) ?? job) : job
    const card = this.deps.fileCard(job.spaceId, input)
    const summary = current.checkpoint?.summary
    const filed: CardHandoff = {
      id: ulid(),
      spaceId: job.spaceId,
      cardId: card.id,
      familiar: job.familiar,
      fromJobId: job.id,
      ...(job.cardId ? { fromCardId: job.cardId } : {}),
      from: this.fromLabel(job),
      ...(job.chatId ? { chatId: job.chatId } : {}),
      ...(summary ? { summary } : {}),
      depth,
      createdAt: this.now()
    }
    this.deps.store.insertHandoff(filed)
    this.deps.onChange?.()
    return { filed, card }
  }

  /** Pause the squad (no `familiar`) or one Familiar: running jobs park, nothing new starts (U18). */
  pause(familiar?: FamiliarId): void {
    this.deps.store.setPaused(true, familiar, this.now())
    const why = familiar ? `${this.nameOf(familiar)} is paused` : 'The squad is paused'
    for (const job of this.deps.store.listJobs(['running'])) {
      if (!familiar || job.familiar === familiar) this.park(job, 'pause', why)
    }
    this.deps.onChange?.()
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

  /**
   * The Hub's Squad box (U3, U18): the pause, this week's allowance, the
   * busiest subscription window and the next schedule. An unreadable meter
   * leaves the quota out, as it doesn't hold work either.
   */
  async summary(familiars: readonly Familiar[]): Promise<SquadSummary> {
    const now = this.now()
    const caps = this.deps.caps()
    const brandOf = (f: Familiar): string | null => this.brandFor(f)
    const usage = new Map<string, ProviderUsageSnapshot | null>()
    await Promise.all(
      subscriptionBrands(familiars, brandOf).map(async (brand) => {
        try {
          usage.set(brand, (await this.deps.usage?.get(brand as AgentBrand)) ?? null)
        } catch (err) {
          console.warn(`[squad] reading the ${brand} quota failed:`, err)
        }
      })
    )
    const since = weekStart(now)
    return squadSummary({
      familiars,
      jobs: this.deps.store.listJobs(),
      pauses: this.deps.store.pauses(),
      pausedSince: this.deps.store.pausedAt(),
      allowance: {
        spentUsd: this.deps.store.paidSpendSince(since),
        capUsd: caps.allowanceUsdPerWeek,
        resetsAt: nextWeekStart(now)
      },
      quotaReserve: caps.quotaReserve,
      brandOf,
      usage,
      timezone: systemTimeZone(),
      now,
      brief: this.deps.store.latestBrief()
    })
  }

  /** The open asks as Needs you lists them (R23, U2): the same ones `statuses` counts. */
  askViews(familiars: readonly Familiar[]): SquadAskView[] {
    return askViews({ familiars, jobs: this.deps.store.listJobs(), asks: this.asks() })
  }

  /** Undo `pause`. Jobs it parked resume on the next pump. */
  resume(familiar?: FamiliarId): void {
    this.deps.store.setPaused(false, familiar)
    this.deps.onChange?.()
    void this.pump()
  }

  // ── Asks (§6.2, R14) ──────────────────────────────────────────────────────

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

  /**
   * File a hand-back from `jobId`. It lands in Needs you, and the job carries on
   * (R13). Throws with what to fix when the ask can't be read.
   */
  fileAsk(
    jobId: string,
    input: JobAskInput,
    raisedBy: SquadAskRecord['raisedBy'] = 'job'
  ): SquadAskRecord {
    const job = this.deps.store.getJob(jobId)
    if (!job) throw new Error(`No squad job "${jobId}".`)
    const ask = this.askOf(jobId, input)
    const rec: SquadAskRecord = {
      id: ulid(),
      ask,
      familiar: job.familiar,
      raisedBy,
      state: 'open',
      createdAt: this.now()
    }
    this.deps.store.insertAsk(rec)
    this.deps.onChange?.()
    this.raised(rec, job)
    return rec
  }

  private raised(rec: SquadAskRecord, job: Job): void {
    try {
      this.deps.onAsk?.(rec, job)
    } catch (err) {
      console.warn(`[squad] reporting ask ${rec.id} failed:`, err)
    }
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

  private askOf(jobId: string, input: JobAskInput): SquadAsk {
    const need = (text: string | undefined, what: string): string => {
      const t = text?.trim()
      if (!t) throw new Error(`A ${input.kind} ask needs ${what}.`)
      return t
    }
    switch (input.kind) {
      case 'post':
        return {
          kind: 'post',
          jobId,
          target: need(input.target, 'a target'),
          draft: need(input.draft, 'the draft to post')
        }
      case 'delete': {
        const target = need(input.target, 'a target')
        const parsed = parseDeleteTarget(target)
        if ('error' in parsed) throw new Error(parsed.error)
        return { kind: 'delete', jobId, what: need(input.what, 'what would go'), target }
      }
      case 'spend':
        return {
          kind: 'spend',
          jobId,
          why: need(input.why, 'why'),
          ...(typeof input.usd === 'number' && input.usd >= 0 ? { usd: input.usd } : {})
        }
      case 'stuck':
        return { kind: 'stuck', jobId, note: need(input.note, 'a note') }
      case 'plan':
        // Checked by kleron_plan_propose before it wrote the section.
        return { ...input, jobId }
    }
  }

  // ── Memory (§9, U24–U26, U28) ─────────────────────────────────────────────

  private openMemory(): SquadMemory {
    if (!this.deps.memory) throw new Error("The squad's memory isn't open.")
    return this.deps.memory
  }

  private jobOf(jobId: string): Job {
    const job = this.deps.store.getJob(jobId)
    if (!job) throw new Error(`No squad job "${jobId}".`)
    return job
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
    const rec: SquadAskRecord = {
      id: ulid(),
      ask: { kind: 'memory', op: change.op, entry: change.entry },
      familiar,
      raisedBy: 'job',
      state: 'open',
      createdAt: this.now()
    }
    this.deps.store.insertAsk(rec)
    this.deps.onChange?.()
    if (job) this.raised(rec, job)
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
      .listSync()
      .filter((e) => memoryInScope(e.scope, familiar, ANY_SPACE))
      .sort(briefOrder)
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
    const card = job.cardId ? this.deps.card(job.spaceId, job.cardId) : null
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
   * The brief a job first launches with: its memory joins it then, and a Hub
   * job's facts across every space (U34). Never throws.
   */
  private async launchBrief(job: Job): Promise<string> {
    if (job.startedAt !== undefined) return job.brief
    let brief = job.brief
    if (isHubJob(job)) brief = withSection(brief, this.briefFacts())
    try {
      const mem = await this.jobMemory(job)
      return mem ? withMemory(brief, mem) : brief
    } catch (err) {
      console.warn(`[squad] reading memory for job ${job.id} failed:`, err)
      return brief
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

  /** Asks in `states`, oldest first: the open ones by default. */
  asks(states: readonly SquadAskState[] = ['open']): SquadAskRecord[] {
    return this.deps.store.listAsks(states)
  }

  /**
   * A click on an ask (§6.2). `do` runs its action from the host: Send posts
   * the draft, Delete deletes, Allow once lets that one job spend past the
   * allowance (U18), and a stuck note is just read. `dismiss` drops it. A failed
   * action keeps the ask open with the error on it, and throws. `draft` is a
   * post's text as you edited it, sent in place of the job's.
   */
  async actOnAsk(id: string, action: AskAction, draft?: string): Promise<SquadAskRecord> {
    const rec = this.deps.store.getAsk(id)
    if (!rec) throw new Error(`No squad ask "${id}".`)
    if (rec.state !== 'open') throw new Error(`That ask is already ${rec.state}.`)
    const close = (state: SquadAskState): SquadAskRecord => {
      const out = this.deps.store.setAskState(id, state, this.now()) ?? rec
      this.deps.onChange?.()
      return out
    }
    if (action === 'dismiss') return close('dismissed')
    try {
      const edited = draft?.trim()
      await this.runAsk(rec.ask.kind === 'post' && edited ? { ...rec.ask, draft: edited } : rec.ask)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.deps.store.setAskState(id, 'open', this.now(), message)
      this.deps.onChange?.()
      throw err
    }
    return close('done')
  }

  /**
   * Close an ask answered somewhere else: a plan approved or rejected on its
   * card (WS43-10). A no-op when it is gone or already closed.
   */
  closeAsk(id: string, state: 'done' | 'dismissed'): void {
    if (this.deps.store.getAsk(id)?.state !== 'open') return
    this.deps.store.setAskState(id, state, this.now())
    this.deps.onChange?.()
  }

  private async runAsk(ask: SquadAsk): Promise<void> {
    const job = 'jobId' in ask ? this.deps.store.getJob(ask.jobId) : null
    if ('jobId' in ask && !job) throw new Error('The job that asked is gone.')
    switch (ask.kind) {
      case 'post': {
        const target = parsePostTarget(ask.target)
        if (target.kind === 'by-hand') {
          throw new Error(
            `Kleron can't send to "${target.text}". Copy the draft, send it yourself, then dismiss this.`
          )
        }
        if (!this.deps.act) throw new Error("Kleron can't send from here.")
        await this.deps.act.post(job!, target, ask.draft)
        return
      }
      case 'delete': {
        const target = parseDeleteTarget(ask.target)
        if ('error' in target) throw new Error(target.error)
        if (!this.deps.act) throw new Error("Kleron can't delete from here.")
        await this.deps.act.remove(job!, target)
        return
      }
      case 'spend':
        this.update(job!.id, { spendAllowed: true })
        void this.pump()
        return
      case 'stuck':
        return
      case 'handoff':
        // Your OK files it past the depth (R33).
        this.file(
          job!,
          {
            title: ask.title,
            body: ask.body,
            ...(ask.workstream ? { workstream: ask.workstream } : {})
          },
          this.depthFrom(job!)
        )
        return
      case 'memory':
        // Your OK lands the "about you" write (§9, R3).
        if (!this.deps.memory) throw new Error("Kleron's squad memory isn't open.")
        await this.deps.memory.apply({ op: ask.op, entry: ask.entry })
        return
      case 'plan':
        // Answered on its approval card, which picks the cards and lanes (WS43-10).
        throw new Error('Approve or reject the plan on its card in Needs you.')
      case 'route':
        // Answered with the Familiar you pick (SquadRouting.answer), not a bare click.
        throw new Error('Pick the Familiar that should take it.')
      default:
        throw new Error(`A ${ask.kind} ask isn't answered from here yet.`)
    }
  }

  /** This week's allowance, when it is spent; null while some is left. */
  private allowanceSpent(): { spent: number; cap: number } | null {
    const cap = this.deps.caps().allowanceUsdPerWeek
    const spent = this.deps.store.paidSpendSince(weekStart(this.now()))
    return spent >= cap ? { spent, cap } : null
  }

  private spentReason(over: { spent: number; cap: number }): string {
    return `This week's $${over.cap} allowance is spent ($${over.spent.toFixed(2)})`
  }

  /**
   * Whether the job in `worktree` may make a paid call now: some allowance is
   * left, or you allowed it once. A session that isn't a job may.
   */
  canSpend(worktree: string): boolean {
    const job = this.jobFor({ worktree })
    return !job || !!job.spendAllowed || !this.allowanceSpent()
  }

  /** A job the allowance holds raises its own spend ask, once (U18). */
  private raiseSpendAsk(job: Job, reason: string): void {
    if (this.deps.store.hasAsk(job.id, 'spend', 'host')) return
    const runsOn = job.brand ?? this.brandForId(job.familiar)
    this.fileAsk(
      job.id,
      {
        kind: 'spend',
        why: `${reason}. "${job.title}" runs on ${runsOn ?? 'a brand'} that bills per use.`
      },
      'host'
    )
  }

  private brandForId(id: FamiliarId): string | null {
    const familiar = this.deps.squad().familiars.find((f) => f.id === id)
    return familiar ? this.brandFor(familiar) : null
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
        void this.pollReviews()
      } catch (err) {
        console.warn('[squad] pump failed:', err)
      } finally {
        this.pumping = null
      }
    })()
    return this.pumping
  }

  private nameOf(id: FamiliarId): string {
    return this.deps.squad().familiars.find((f) => f.id === id)?.name ?? id
  }

  /** Park a running job: stop its chat and keep where it got to. */
  private park(job: Job, by: JobParkedBy, why: string): void {
    const chat = job.chatId ? this.deps.readChat(job.chatId) : null
    if (job.chatId) {
      try {
        this.deps.stopChat(job.chatId)
      } catch (err) {
        console.warn('[squad] could not stop a job chat:', err)
      }
    }
    this.update(job.id, {
      state: 'parked',
      parkedBy: by,
      waitReason: why,
      ...(chat ? this.progress(job, chat) : {})
    })
  }

  /** Cost and checkpoint from the chat's latest state. */
  private progress(job: Job, chat: JobChatState): JobPatch {
    const patch: JobPatch = {}
    const cost = job.costBaseUsd + chat.costUsd
    if (cost !== job.costUsd) patch.costUsd = cost
    const summary = chat.lastReply ? truncate(chat.lastReply.trim(), CHECKPOINT_MAX) : null
    if (summary && summary !== job.checkpoint?.summary) {
      patch.checkpoint = { summary, at: this.now() }
    }
    return patch
  }

  private pollRunning(): void {
    for (const job of this.deps.store.listJobs(['running'])) {
      if (!job.chatId || this.landing.has(job.id)) continue
      const chat = this.deps.readChat(job.chatId)
      if (!chat) {
        // A chat a beat old, or in a space mid-switch, can be briefly unreadable.
        const since = this.unseen.get(job.id) ?? this.now()
        this.unseen.set(job.id, since)
        if (this.now() - since >= LOST_AFTER_MS) {
          this.unseen.delete(job.id)
          this.update(job.id, {
            state: 'parked',
            parkedBy: 'lost',
            waitReason: "Its chat can't be read: its space was closed"
          })
        }
        continue
      }
      this.unseen.delete(job.id)
      const progress = this.progress(job, chat)
      const { report } = chat
      if (report.status === 'running' || report.status === 'needs-you') {
        const waiting = report.status === 'needs-you' ? (report.detail ?? 'Needs you') : null
        if (waiting !== (job.waitReason ?? null)) progress.waitReason = waiting
        const current = Object.keys(progress).length ? this.update(job.id, progress) : job
        // A paid job that spends the allowance mid-job waits for you (§5, U18).
        const over = current?.paid && !current.spendAllowed ? this.allowanceSpent() : null
        if (current && over) {
          const reason = this.spentReason(over)
          this.park(current, 'allowance', reason)
          this.raiseSpendAsk(current, reason)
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
        this.update(job.id, {
          ...progress,
          state: prUrl ? 'in-review' : 'done',
          prUrl,
          prState: prUrl ? (job.prState ?? 'open') : null,
          waitReason: null,
          endedAt: this.now()
        })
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
        at: this.now()
      }
      if (tries < this.deps.caps().maxTries) {
        this.update(job.id, {
          ...progress,
          checkpoint,
          tries,
          state: 'queued',
          waitReason: `Retrying after a failed attempt: ${error}`
        })
      } else {
        const times = tries === 1 ? 'once' : `${tries} times`
        this.stick(job, error, `"${job.title}" failed ${times}. The last attempt: ${error}`, {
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
        at: this.now()
      })
    }
    this.update(job.id, { ...progress, state: 'done', waitReason: null, endedAt: this.now() })
  }

  /** The newest morning brief, or null before the first. */
  latestBrief(): SquadBrief | null {
    return this.deps.store.latestBrief()
  }

  /** A brief job's kept reply. */
  briefOf(jobId: string): SquadBrief | null {
    return this.deps.store.briefFor(jobId)
  }

  /**
   * Land a finished job on its base. Landed (or with nothing to land), it is
   * done; refused (a conflict, a change of yours in the way), it is stuck with
   * why, and a retry with a hint gives it the chance to fix that.
   */
  private async land(
    land: NonNullable<SquadHostDeps['land']>,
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
      this.stick(job, result.reason, `"${job.title}": ${result.note}`, progress)
      return
    }
    this.update(job.id, {
      ...progress,
      state: 'done',
      ...(result.moved ? { landedOn: job.base } : {}),
      waitReason: null,
      endedAt: this.now()
    })
  }

  /**
   * Check the in-review jobs' PRs, each at most every {@link PR_POLL_MS} (R27).
   * A merge ends the job done; a PR closed unmerged ends it too, and leaves its
   * card for you. Quiet when GitHub can't be read: the next pass asks again.
   */
  pollReviews(): Promise<void> {
    const read = this.deps.prState
    if (!read) return Promise.resolve()
    if (this.reviewing) return this.reviewing
    // Cleared in `.finally`, which always runs after the assignment: a pass with
    // nothing due finishes synchronously.
    this.reviewing = this.checkReviews(read).finally(() => {
      this.reviewing = null
    })
    return this.reviewing
  }

  private async checkReviews(read: NonNullable<SquadHostDeps['prState']>): Promise<void> {
    for (const job of this.deps.store.listJobs(['in-review'])) {
      const last = this.prChecked.get(job.id)
      if (last !== undefined && this.now() - last < PR_POLL_MS) continue
      this.prChecked.set(job.id, this.now())
      let state: JobPrState | null
      try {
        state = await read(job)
      } catch (err) {
        console.warn(`[squad] could not read the PR of job ${job.id}:`, err)
        continue
      }
      // It may have moved on while gh answered.
      const now = this.deps.store.getJob(job.id)
      if (!state || now?.state !== 'in-review') continue
      if (state === 'open') {
        if (now.prState !== 'open') this.update(job.id, { prState: 'open' })
        continue
      }
      this.prChecked.delete(job.id)
      this.update(job.id, {
        state: 'done',
        prState: state,
        waitReason: state === 'closed' ? 'Its pull request was closed without merging' : null
      })
    }
  }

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
      const block = await this.blockFor(job)
      if (block?.spend) this.raiseSpendAsk(job, block.reason)
      if (block) {
        const state = block.park ? 'parked' : job.state
        if (block.reason !== job.waitReason || state !== job.state) {
          this.update(job.id, {
            state,
            waitReason: block.reason,
            ...(block.park ? { parkedBy: block.park } : {})
          })
        }
        continue
      }
      // Nothing holds it now (a raise, a new week): the allowance's ask is answered.
      for (const ask of this.deps.store.openAsksFor(job.id, 'spend')) {
        if (ask.raisedBy === 'host') this.deps.store.setAskState(ask.id, 'done', this.now())
      }
      await this.launch(job)
    }
  }

  /** The first cap that holds `job`, or null when it may start (§5, R7, R26). */
  private async blockFor(job: Job): Promise<Block | null> {
    const squad = this.deps.squad()
    const familiar = squad.familiars.find((f) => f.id === job.familiar)
    if (!familiar) {
      return { reason: `${job.familiar} isn't in the squad: its file is missing or broken` }
    }
    if (!familiar.on) return { reason: `${familiar.name} is switched off` }

    const paused = this.deps.store.pauses()
    if (paused.squad) return { reason: 'The squad is paused', park: 'pause' }
    if (paused.familiars.has(familiar.id)) {
      return { reason: `${familiar.name} is paused`, park: 'pause' }
    }

    const caps = this.deps.caps()
    const on = squad.familiars.filter((f) => f.on)
    if (on.indexOf(familiar) >= caps.maxDomains) {
      return {
        reason: `Over the ${caps.maxDomains}-domain cap: switch a Familiar off first`
      }
    }

    const running = this.deps.store.listJobs(['running'])
    if (running.some((j) => j.familiar === familiar.id)) {
      return { reason: `${familiar.name} is already working a job` }
    }
    if (running.length >= caps.maxConcurrent) {
      return { reason: `${caps.maxConcurrent} jobs are already running (the cap)` }
    }

    const brand = this.brandFor(familiar)
    if (brand && API_BILLED_BRANDS.has(brand as AgentBrand)) {
      // Allow once lets this one job past it (U18).
      const over = job.spendAllowed ? null : this.allowanceSpent()
      if (over) return { reason: this.spentReason(over), spend: true }
    } else if (brand) {
      const quota = await this.quotaBlock(brand as AgentBrand, caps.quotaReserve)
      if (quota) return { reason: quota }
    }
    return null
  }

  /**
   * The brand a Familiar's next job runs on: the one its file names, else the
   * one its last job ran on. Unknown before its first job on the space default.
   */
  private brandFor(familiar: Familiar): string | null {
    const named = parseFamiliarAgent(familiar.agent).brand
    if (named) return named
    const last = this.deps.store
      .listJobs()
      .filter((j) => j.familiar === familiar.id && j.brand)
      .pop()
    return last?.brand ?? null
  }

  /** Wait while a subscription window is past the reserve. An unreadable meter doesn't hold work. */
  private async quotaBlock(brand: AgentBrand, reserve: number): Promise<string | null> {
    if (!this.deps.usage) return null
    let snapshot: ProviderUsageSnapshot | null
    try {
      snapshot = await this.deps.usage.get(brand)
    } catch (err) {
      console.warn('[squad] quota reading failed; starting without the reserve check', err)
      return null
    }
    const at = reserve * 100
    const now = this.now()
    const hot = snapshot?.windows.find(
      (w) => w.percentUsed >= at && (w.resetsAt === null || w.resetsAt > now)
    )
    return hot
      ? `Waiting for ${brand} quota: ${hot.label} is at ${Math.round(hot.percentUsed)}% ` +
          `(the reserve starts at ${Math.round(at)}%)`
      : null
  }

  private async launch(job: Job): Promise<void> {
    const familiar = this.deps.squad().familiars.find((f) => f.id === job.familiar)
    if (!familiar) return
    if (isHubJob(job)) return this.launchInHub(job, familiar)
    const entry = this.deps.space(job.spaceId)
    if (!entry) {
      const why = 'Its space is gone from the registry'
      this.stick(job, why, `"${job.title}" can't start: ${why.toLowerCase()}.`)
      return
    }
    // Queued before the space was switched off, or before skipping existed.
    if (await this.skippedSlot(job)) return this.dropSlotJob(job)
    try {
      const { brand, model } = parseFamiliarAgent(familiar.agent)
      const brief = await this.launchBrief(job)
      const outcome = await this.deps.dispatch({
        origin: { kind: 'squad-job', familiar: familiar.id, jobId: job.id },
        entry,
        prompt: jobPrompt({ ...job, brief }),
        title: `${familiar.name}: ${job.title}`,
        ...(brand ? { agent: brand } : {}),
        ...(model ? { model } : {}),
        permissionMode: UNATTENDED,
        worktree: {
          branch: job.branch,
          ...(job.worktree ? { path: job.worktree } : {}),
          ...(job.base ? { base: job.base } : {})
        }
      })
      this.launched(job, brief, outcome, brand)
    } catch (err) {
      // surfaced: the job's waitReason shows why it didn't start
      this.update(job.id, {
        waitReason: `Couldn't start: ${err instanceof Error ? err.message : String(err)}`
      })
    }
  }

  /** Start a Hub job's chat in the Hub (U34): no space to wake, no worktree to cut. */
  private async launchInHub(job: Job, familiar: Familiar): Promise<void> {
    try {
      if (!this.deps.dispatchHub) throw new Error("Kleron can't start a chat in the Hub from here")
      const { brand, model } = parseFamiliarAgent(familiar.agent)
      const brief = await this.launchBrief(job)
      const outcome = await this.deps.dispatchHub({
        origin: { kind: 'squad-job', familiar: familiar.id, jobId: job.id },
        prompt: jobPrompt({ ...job, brief }),
        title: `${familiar.name}: ${job.title}`,
        ...(brand ? { agent: brand } : {}),
        ...(model ? { model } : {}),
        permissionMode: UNATTENDED
      })
      this.launched(job, brief, outcome, brand)
    } catch (err) {
      // surfaced: the job's waitReason shows why it didn't start
      this.update(job.id, {
        waitReason: `Couldn't start: ${err instanceof Error ? err.message : String(err)}`
      })
    }
  }

  /** Record a dispatch: the job runs in its chat, or waits (or sticks) with why. */
  private launched(
    job: Job,
    brief: string,
    outcome: HubDispatchOutcome,
    brand: string | undefined
  ): void {
    if (!outcome.ok) {
      // A space another instance holds, or one that can't be reached, stays
      // that way: stuck for you, rather than starting the moment it frees up.
      if (outcome.lasting) {
        this.stick(job, outcome.error, `"${job.title}" can't start: ${outcome.error}`)
      } else {
        this.update(job.id, { waitReason: `Couldn't start: ${outcome.error}` })
      }
      return
    }
    const ranOn = outcome.brand ?? brand ?? null
    this.update(job.id, {
      state: 'running',
      ...(brief !== job.brief ? { brief } : {}),
      chatId: outcome.chatId,
      branch: outcome.prepared?.branch ?? job.branch,
      worktree: outcome.prepared?.path ?? job.worktree,
      brand: ranOn,
      paid: !!ranOn && API_BILLED_BRANDS.has(ranOn as AgentBrand),
      // A new chat's cost starts at zero: carry what the earlier ones spent.
      costBaseUsd: job.costUsd,
      startedAt: job.startedAt ?? this.now(),
      waitReason: null,
      parkedBy: null
    })
  }
}
