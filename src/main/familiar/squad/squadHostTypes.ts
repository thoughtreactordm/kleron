// familiar/squad/squadHostTypes.ts — the SquadHost's shapes, and the small core
// its parts share (`HostCore`). The host is split along four seams: pumping
// (`squadPump.ts`), asks and hand-offs (`squadHostAsks.ts`), PR polling
// (`squadReviews.ts`) and the allowance (`squadAllowance.ts`). `SquadHost.ts`
// composes them and re-exports everything here. Electron-free.

import { monotonicFactory } from 'ulid'
import type { AgentBrand } from '../../../shared/adapters/types'
import type { ReasoningEffort } from '../../../shared/modelCapabilities'
import type { ProviderUsageSnapshot } from '../../../shared/providerUsage'
import {
  parseFamiliarAgent,
  type CardHandoff,
  type Familiar,
  type FamiliarId,
  type Job,
  type JobPrState,
  type JobState,
  type JobVerifySource,
  type ParsedFamiliarAgent,
  type SquadAskRecord,
  type SquadColumnTrigger,
  type SquadDocEditOp,
  type SquadDocEditTarget,
  type SquadScheduleTrigger,
  type SquadSnapshot
} from '../../../shared/familiar/squad'
import type { FamiliarsSkip, SpaceEntry } from '../../../shared/spaces'
import type {
  DispatchReport,
  HubDispatchInput,
  HubDispatchOutcome,
  HubJobDispatchInput
} from '../../kleron-tools/hub'
import type { BriefAttention } from './crossSpaceBrief'
import type { LandResult } from './landJob'
import type { FamiliarLibraryService } from './FamiliarLibraryService'
import type { SquadAboutYou } from './aboutYou'
import type { SquadRoster } from './SquadRoster'
import type { DeleteTarget, PostTarget } from './squadAsks'
import type { JobPatch, SquadStore } from './SquadStore'

// Monotonic: jobs claimed in the same millisecond keep their order (`ORDER BY created_at, id`).
export const ulid = monotonicFactory()

/** The caps a start checks (§5). Defaults with no ceilings (R7). */
export interface SquadCaps {
  maxDomains: number
  maxConcurrent: number
  allowanceUsdPerWeek: number
  /** 0–1: no new job starts once a subscription window is this full. */
  quotaReserve: number
  maxTries: number
}

/** Squad-wide model and effort defaults (SH5, SH6, SH7). */
export interface SquadModelDefaults {
  /** `familiar.squad.defaultAgent` (e.g. `claude-sonnet`). */
  defaultAgent: string
  /** `familiar.squad.defaultEffort`, or null for provider default. */
  defaultEffort: ReasoningEffort | null
  /** `chat.defaultModel`, final fallback only when `defaultAgent` is empty. */
  chatDefaultModel: string
}

/** Optional model/effort recommendation from Smart Model Routing (WS52-4 hook). */
export interface SquadRoutedModel {
  agent?: string
  effort?: ReasoningEffort | null
  reason?: string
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
  /** The card's labels: memory keys match them (U25). */
  labels?: string[]
  /** Preferred kickoff agent id on the card (SH5). */
  agent?: string
  /** Preferred reasoning effort on the card (SH5, SH7). */
  effort?: ReasoningEffort | null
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

/** A single failing check reported in GitHub's `statusCheckRollup` (SH11). */
export interface PrFailedCheck {
  name: string
  conclusion: string
  detailsUrl?: string
}

/** Rich PR status returned by `readPrState()` (`gh pr view --json state,headRefOid,statusCheckRollup`, SH11). */
export interface PrStateInfo {
  state: JobPrState
  headSha?: string
  /** True when at least one check is still queued/in-progress/pending. */
  pending?: boolean
  /** Completed failing checks (`FAILURE`, `TIMED_OUT`, `ACTION_REQUIRED`, etc.). */
  failedChecks?: PrFailedCheck[]
}

/** Options passed to `SquadHost.verifyFailed()` (SH10, SH11). */
export interface VerifyFailedOptions {
  source?: JobVerifySource
  sha?: string
}

export interface SquadHostDeps {
  store: SquadStore
  squad(): SquadSnapshot
  caps(): SquadCaps
  /** Squad default agent/effort & app default model fallback (SH5). */
  defaults?(): SquadModelDefaults
  /**
   * Optional Smart Model Routing hook (WS52-4): invoked between Level 1
   * (Card/Job) and Level 3 (Familiar Default) when no card/job agent is set.
   */
  routeModel?(job: Job, familiar: Familiar): Promise<SquadRoutedModel | null>
  space(spaceId: string): SpaceEntry | null
  /**
   * Why Familiars' automatic runs skip the space (switched off, no git), or
   * null. A schedule slot's job that never ran is dropped there, not stuck.
   */
  familiarsSkip?(spaceId: string): Promise<FamiliarsSkip | null>
  card(spaceId: string, cardId: string): Promise<SquadCard | null>
  /** Whether the space has `.kleron/checks.json` verify checks (SH2). */
  verifies?(spaceId: string): boolean
  /** Create a card in the space's Agent To Do. Without it, a job can't file hand-offs. */
  fileCard?(spaceId: string, input: HandoffInput): Promise<SquadCard>
  /** Best-effort capture of a job's branch or PR URL back onto its bound Kanban card (V10). */
  updateCard?(
    spaceId: string,
    cardId: string,
    patch: { branch?: string; prUrl?: string }
  ): Promise<void>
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
  /** Shared owner preferences `~/.kleron/familiars/you.md` (FP5). */
  aboutYou?: SquadAboutYou
  /** Body-only playbook reader/editor backed by `SquadRoster` (FP5). */
  playbooks?: Pick<SquadRoster, 'readPlaybookBody' | 'editPlaybook'>
  /** The Familiar Library (FP4). Feeds the compact `## Your Library` index in briefs & threads. */
  library?: Pick<FamiliarLibraryService, 'listIndex'>
  /**
   * Where an in-review job's PR stands on GitHub (R27, SH11); null when GitHub can't
   * say. Accepts either a plain `JobPrState` or rich `PrStateInfo` with CI checks.
   * Without it, a PR stays in review until you end the job yourself.
   */
  prState?(job: Job): Promise<JobPrState | PrStateInfo | null>
  /**
   * Fetch a concise, capped GitHub Actions CI failure digest for `job`'s PR (SH11).
   * Optional: falls back to a formatted summary of `failedChecks` when absent.
   */
  prCiDigest?(job: Job, failedChecks: readonly PrFailedCheck[]): Promise<string>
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

/** A proposed edit to a Familiar's playbook body or `you.md` (`kleron_squad_propose_edit`, FP5). */
export interface DocEditProposalInput {
  target: SquadDocEditTarget
  op: SquadDocEditOp
  summary: string
  section?: string
  find?: string
  content: string
}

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
  /** Explicit agent override for this job (SH5). */
  agent?: string
  /** Explicit effort override for this job (SH5, SH7). */
  effort?: ReasoningEffort | null
}

/**
 * What the host's parts share: its deps, its clock, and the job writes every
 * part makes. `SquadHost` builds it; the parts never import the host itself.
 */
export interface HostCore {
  readonly deps: SquadHostDeps
  now(): number
  /** Write a job, then tell `onChange`, and `onJobState` when its state moved. */
  update(id: string, patch: JobPatch): Job | null
  /** End a job as stuck, its stuck ask in Needs you first (U17). */
  stick(job: Job, waitReason: string, note: string, patch?: JobPatch): void
  /** Bounce a job back after local checks or GitHub Actions CI fail (SH10, SH11). */
  verifyFailed(id: string, digest: string, opts?: VerifyFailedOptions): void
  /** Read running jobs, then start what the caps allow. */
  pump(): Promise<void>
  /** A Familiar's display name, or its id. */
  nameOf(id: FamiliarId): string
  /** The job by id, or a throw that names it. */
  jobOf(id: string): Job
}

/** How often running jobs are read and waiting ones retried. */
export const SQUAD_PUMP_MS = 15_000

/** How long a running job's chat may stay unreadable before the job parks as lost. */
export const LOST_AFTER_MS = 2 * 60_000

/** The checkpoint keeps this much of the latest reply. */
export const CHECKPOINT_MAX = 2_000

/** Check-failure digests keep up to this many characters (uncut ~40-line digests, SH10). */
export const VERIFY_DIGEST_MAX = 6_000

export const truncate = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}…` : text

/** Cost and checkpoint from the chat's latest state. */
export function jobProgress(job: Job, chat: JobChatState, now: number): JobPatch {
  const patch: JobPatch = {}
  const cost = job.costBaseUsd + chat.costUsd
  if (cost !== job.costUsd) patch.costUsd = cost
  const summary = chat.lastReply ? truncate(chat.lastReply.trim(), CHECKPOINT_MAX) : null
  if (summary && summary !== job.checkpoint?.summary) {
    patch.checkpoint = { summary, at: now }
  }
  return patch
}

export { parseFamiliarAgent, type ParsedFamiliarAgent }
