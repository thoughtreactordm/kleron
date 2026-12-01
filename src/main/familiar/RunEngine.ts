// familiar/RunEngine.ts — one Familiar goal, end to end (spec-familiar §5.6, §8,
// D14–D16, D19, D20, §13 Q1, §14.4). P1 has one trigger: a card assigned to
// Familiar under an active project access (`submitGoal`), plus `resume`.
//
// A run goes queued → running → done | waiting-approval | parked | failed |
// interrupted. An `ask` never blocks (D14): the gate denies the call and queues
// an approval, and approving it hands the run a one-shot grant (D13), live or
// through a `resume` run. Admission waits on the access and directive, the allowance (runs and paid
// spend per day, Familiar-wide concurrency, the subscription quota reserve)
// and the project's writer lease, and parks the run when another live Kleron
// instance holds the project. It never claims a project itself. It also picks
// each run's agent and effort (WS31-26, `runAgent.ts`) before the quota check,
// and what a Claude run bills (WS31-25): the subscription, or the Anthropic API
// key under the access's daily $ cap.
//
// Electron-free: everything with a side effect outside the store is a dep, so
// vitest drives the whole lifecycle with a fake executor and fake git.

import { API_BILLED_BRANDS } from '../../shared/familiar/squad'
import fs from 'fs'
import path from 'path'
import { ulid } from 'ulid'
import {
  canForkSession,
  canResumeSession,
  canSteerBetweenTools,
  canSteerLive
} from '../../shared/adapters'
import type { AgentBrand } from '../../shared/adapters/types'
import {
  EXECUTOR_IDS,
  EXECUTOR_SESSION_PREFIX,
  type ExecStatus,
  type ExecutionRequest
} from '../../shared/executors'
import type {
  KanbanBoardSnapshot,
  KanbanCard,
  KanbanPriority,
  TaskWorktreeBindInput,
  TaskWorktreeBinding,
  Workstream
} from '../../shared/kanban'
import type { ProviderUsageSnapshot } from '../../shared/providerUsage'
import { STREAM_TERMINAL_PREFIX, type StreamEvent } from '../../shared/streamEvents'
import {
  CHAIN_FAILURE_OUTPUT_MAX,
  CONTINUE_DIFF_MAX_CHARS,
  FAMILIAR_BRANCH_PREFIX,
  FAMILIAR_DEFAULT_AGENT_ID,
  FAMILIAR_VERIFIED_BRANDS,
  SIDEKICK_BRIEF_MAX,
  SIDEKICK_TITLE_MAX,
  REQUEST_JOB_TEXT_MAX,
  STEER_MAX_CHARS,
  SUPERVISE_CONTEXT_MAX_CHARS,
  SUPERVISE_MODES,
  claudeBillingOf,
  familiarConversationId,
  familiarWorktreeId,
  isFamiliarConversationId,
  isFamiliarWorktreeId,
  chainRunIds,
  coordinateOf,
  isSupervisorRun,
  HOST_EXECUTOR,
  requestCardId,
  runCardId,
  cardAttachments,
  uniqueAttachments,
  untrustedRequest,
  type AccessAllowance,
  type ActionClass,
  type Approval,
  type ApprovalStatus,
  type ApprovalVia,
  type Chain,
  type ChainCoordinate,
  type ChainCoordination,
  type ChainCoordinatorDecision,
  type ChainFailure,
  type ChainLanding,
  type ChainLandingFailure,
  type ChainPlan,
  type ChainPlanCard,
  type ChainPlanQuery,
  type ChainStatus,
  type ChainStep,
  type CheckResult,
  type ContinueInChatPlan,
  type FamiliarCard,
  type FamiliarAttachment,
  type FamiliarCardUpdate,
  type FamiliarEffort,
  type FamiliarNote,
  type FamiliarNotice,
  type FamiliarProposal,
  type FamiliarTopic,
  type McpTrustLevel,
  type InboxItem,
  type KleronToolProfile,
  type BoardTrigger,
  type Directive,
  type LedgerEntry,
  type ProjectAccess,
  type RecoveryRecord,
  type RequestCardFields,
  type RequestContextPin,
  type RequestFiling,
  type RequestOrigin,
  type RequestPin,
  type RequestSource,
  type Run,
  type RunScope,
  type SidekickGoal,
  type RunActivityEvent,
  type RunBilling,
  type RunControlAction,
  type RunJob,
  type RunOverrides,
  type RunPullRequest,
  type RunRoute,
  type ChatRequestResult,
  type RunState,
  type RunSteerEvent,
  type RunSteerResult,
  type StepChecks,
  type SuperviseInput,
  type SuperviseMode,
  type SuperviseScope,
  type SupervisorAction,
  type TierOverrides,
  type UpkeepFinding,
  type WorkstreamOwnership,
  type WorkstreamOwnershipInput
} from '../../shared/familiar/types'
import type { ExecutorRegistry } from '../services/executors/ExecutorRegistry'
import { resolveLocalAgent } from '../services/executors/LocalAgentExecutor'
import { TURN_JOURNAL_SKIP } from '../services/TurnJournal'
import {
  FamiliarRequestError,
  approvalForRequest,
  queueApproval,
  type FamiliarRequestInput
} from './approvals'
import type { AuditEntry, AuditResult } from './audit'
import type { RequestNote } from './connectors/types'
import type { FamiliarSettings } from './FamiliarHost'
import type { GhAuthResult } from './github'
import { PolicyGate, payloadHash } from './policy/gate'
import { kleronTool, stableJson } from './policy/classify'
import {
  CHAIN_LAND_RUN_TIERS,
  CHAIN_STEP_RUN_TIERS,
  COORDINATOR_LAND_RUN_TIERS,
  COORDINATOR_RUN_TIERS,
  PM_RUN_TIERS,
  SUPERVISOR_RUN_TIERS,
  UPKEEP_RUN_TIERS,
  tierFor,
  trustableMcpServer
} from '../../shared/familiar/tiers'
import type { PolicyCall, PolicyDecision, PolicyGrant } from './policy/types'
import {
  chainDependents,
  chainPlan,
  chainSelect,
  humanOnlyCards,
  type ChainSelectInput
} from './chainSelect'
import { compareChecks } from './chainChecks'
import {
  COORDINATOR_HANDOFFS,
  buildCoordinatorPrompt,
  decisionOutcome,
  withChainNote,
  type CoordinatorPromptInput
} from './chainCoordinator'
import { landBody, landSummary, landTitle, type LandPrInput } from './chainLand'
import {
  CHAIN_LOG_MAX,
  approvedTurn,
  buildLandPrompt,
  buildRunPrompt,
  buildSidekickRunPrompt,
  buildSupervisorPrompt,
  buildSupervisorReplyPrompt,
  filingNote,
  ownerInstructionTurn,
  ownerInstructionsSection,
  requestThread,
  runOverridesSection,
  type ChainPromptContext
} from './prompt'
import {
  checkAgent,
  resolveRunAgent,
  type PickedAgent,
  type RouteChoice,
  type RunAgent
} from './runAgent'
import {
  nextRouteModel,
  refuseRouteCandidate,
  routedRunAgent,
  runRouteHints,
  type FamiliarRouteRequest,
  type FamiliarRouteResult,
  type RoutedAgent
} from './runRoute'
import type { RouteHints } from '../../shared/delegate/route'
import { VERIFY_COMMAND_ALLOWLIST } from '../../shared/delegate/commandAllowlist'
import { familiarToolGate } from './runGate'
import { runStateAt, runWords, type ChainCardSource } from './cards'
import { briefDocument } from './brief'
import { collectFromToolResult, type AttachmentHooks, type ReportedAttachment } from './attachments'
import { scopeProfile, scopeStatus, scopeTiers, scopeTrustedMcp, type FamiliarStore } from './store'
import { describeProposal, describeRequestJob } from '../../shared/familiar/proposals'
import {
  describeSlot,
  isTimeZone,
  systemTimeZone,
  wallClockLine,
  wallDateTimeToInstant
} from '../../shared/familiar/wallClock'
import {
  PIN_LABEL_MAX,
  REQUEST_PINS_MAX,
  checkRequestJob,
  cleanContextPins,
  directiveOf,
  pauseAccesses,
  resumeAccesses,
  reviseScope
} from './access'
import { filingCandidates, requestRefilable, ruleMatch, ruleReason } from './filing'
import { fileByJev } from './directiveQuestions'
import type { DecisionRequest, DecisionResult } from '../../shared/decision/types'
import {
  classifyProposal,
  isCurrent,
  proposalRevision,
  proposalSides,
  targetScope,
  type ProposalChange
} from './proposals'
import {
  RUN_LIST_MAX,
  chainLine,
  oneLine,
  runDetail,
  runGoal,
  runLine,
  steerCardWords,
  supervisorSnapshot
} from './supervisor'
import type {
  ChatHandoffInput,
  ChatHandoffPin,
  ChatScheduleInput,
  ChatScheduleResult,
  FamiliarReport,
  FamiliarToolBridge,
  SidekickStartInput,
  SupervisorChainInput,
  SupervisorRunsQuery,
  SupervisorScheduleInput,
  SupervisorWhen
} from './toolBridge'

// ── Deps ─────────────────────────────────────────────────────────────────────

/** What a worktree holds right now, against the commit its branch was cut from. */
export interface WorktreeState {
  branch: string | null
  commits: string[]
  dirtyFiles: string[]
}

/** The worktree has uncommitted changes and isn't on the run's branch. */
export class DirtyWorktreeError extends Error {
  constructor(readonly files: string[]) {
    super(`The Familiar worktree has uncommitted changes (${files.slice(0, 5).join(', ')})`)
  }
}

/** Git, always against the access's project (see `worktree.ts`). */
export interface FamiliarGit {
  /** Create the project's Familiar worktree if it's missing; returns its path. */
  ensureWorktree(projectRoot: string): Promise<string>
  /** The main checkout's HEAD commit. */
  head(projectRoot: string): Promise<string>
  /** The branch the main checkout has checked out; null on a detached HEAD. */
  checkedOutBranch(projectRoot: string): Promise<string | null>
  /** The project's default branch tip (`origin/HEAD`, else `main` / `master`), else HEAD. */
  defaultHead(projectRoot: string): Promise<string>
  /** Detach a clean worktree at `commit`, for an upkeep run. Throws `DirtyWorktreeError`. */
  detach(worktree: string, commit: string): Promise<void>
  /** Check `branch` out in the worktree, cutting it from `base` when new. Throws `DirtyWorktreeError`. */
  checkout(worktree: string, branch: string, base: string): Promise<void>
  inspect(worktree: string, base: string | undefined): Promise<WorktreeState>
  /** Drop the branch's work: reset the worktree off it and delete it. */
  discard(projectRoot: string, worktree: string, branch: string): Promise<void>
  /**
   * Drop the worktree's uncommitted changes, keeping `branch` and its commits.
   * Throws when the worktree isn't on `branch`.
   */
  resetChanges(worktree: string, branch: string): Promise<void>
  /**
   * Detach a clean worktree from `branch` so you can check the branch out
   * elsewhere. A dirty worktree keeps it, for the inbox's Resume.
   */
  release(worktree: string, branch: string): Promise<void>
  branchExists(projectRoot: string, branch: string): Promise<boolean>
  /** `git diff <base>` in the worktree: the branch's commits plus its uncommitted edits. */
  patch(worktree: string, base: string): Promise<string>
  /** A local branch's tip commit; null when there's no such branch. */
  branchTip(projectRoot: string, branch: string): Promise<string | null>
  /** Create `branch` at `sha` without checking it out. Throws when it exists. */
  cutBranch(projectRoot: string, branch: string, sha: string): Promise<void>
  /** Commits on `to` that `from` lacks (`git log from..to`), newest first. */
  commitsBetween(projectRoot: string, from: string, to: string): Promise<string[]>
  /** `git log --oneline from..to`, newest first, at most `max` lines. */
  onelineLog(projectRoot: string, from: string, to: string, max: number): Promise<string[]>
  /**
   * `git merge --ff-only <branch>` into `target`, in a clean worktree that
   * ends detached; returns `target`'s new tip. Throws when it can't fast-forward.
   */
  fastForward(worktree: string, target: string, branch: string): Promise<string>
  /** Delete a local branch no worktree has out. A missing one is fine. */
  deleteBranch(projectRoot: string, branch: string): Promise<void>
  /** Whether `commit` is an ancestor of (or is) `ref`: `git merge-base --is-ancestor`. */
  isAncestor(projectRoot: string, commit: string, ref: string): Promise<boolean>
  /**
   * Merge `commit` into `branch` in a clean worktree that ends detached. On a
   * conflict the merge is aborted and the conflicted files come back.
   */
  mergeInto(worktree: string, branch: string, commit: string, message: string): Promise<MergeResult>
  /** Write `content` to `name` in the worktree's own git dir (never committed); returns its path. */
  writeGitFile(worktree: string, name: string, content: string): Promise<string>
}

/** A merge's outcome: the branch's new tip, or the files that conflicted. */
export type MergeResult = { ok: true; sha: string } | { ok: false; conflicts: string[] }

/** The card↔worktree binding (TaskWorktreeService), always with the bound project. */
export interface FamiliarBindings {
  /** The card's current binding, or null. */
  get(projectRoot: string, taskId: string): TaskWorktreeBinding | null
  list(projectRoot: string): TaskWorktreeBinding[]
  bind(projectRoot: string, input: TaskWorktreeBindInput): void
  unbind(projectRoot: string, taskId: string): void
  merged(projectRoot: string, branch: string): void
  discarded(projectRoot: string, branch: string): void
}

/** What an upkeep run's prompt is built from. */
export interface UpkeepPromptInput {
  run: Run & { job: RunJob }
  work: RunScope
  identity: { name: string; role: string }
  notes: FamiliarNote[]
  /** The Familiar worktree, detached at `base`. */
  worktree: string
  /** The default branch commit it's detached at. */
  base: string
}

/**
 * The upkeep side of a `schedule` run (WS31-20), so the engine stays
 * template-agnostic: the template's prompt, where findings go, and what to do
 * once a run has reported everything it found.
 */
export interface UpkeepHooks {
  /**
   * The agent template's prompt, or null when it has nothing to check. Throws
   * when the run's template is gone.
   */
  prompt(input: UpkeepPromptInput): Promise<string | null>
  /** File the findings a run reported (`kleron_familiar_findings`). */
  report(run: Run, work: RunScope, findings: UpkeepFinding[]): { filed: number; known: number }
  /** The run finished: findings it never reported are resolved. */
  complete(run: Run, work: RunScope, reportedKeys: string[]): void
  /** The template's router hints for a routed run (WS31-27); undefined uses the upkeep default. */
  routeHints?(templateId: string): RouteHints | undefined
}

/** `RecoveryRecord.executor` of an upkeep `collect` run, which the host runs itself. */
export { HOST_EXECUTOR }

/**
 * A request the host opens for a schedule or an event (spec-familiar-p3 P1,
 * §4.1, §4.4): a schedule's is filed to `directiveId` as explicit, like an @
 * pin; an event's (`accessId`) by rule, Jev or the default, capped as
 * untrusted (P7). With `update`, the host has already said its piece (the
 * brief, an upkeep scan's findings, a catalog diff), so no turn is queued and
 * your first reply starts one with the thread in its prompt. Without it,
 * `text` is a supervisor turn's ask, queued like a Tell.
 */
export interface OpenRequestInput {
  /** `ui` for Generate now on the brief, `event` for an event source's; the rest are a schedule's. */
  source: Extract<RequestSource, 'schedule' | 'ui' | 'event'>
  /** The ask in the host's words: the queued turn's prompt, or what the request is for. */
  text: string
  /** Unset: where an unscoped Tell goes, the personal access's default directive. */
  directiveId?: string
  /**
   * An event's project access: the request is filed under it by rule, Jev or
   * its default, only into directives no broader than the default.
   */
  accessId?: string
  /** A board event's trigger: filing reads it against `match.board` when no directive is given. */
  board?: BoardTrigger
  /** The first turn's Ask / Run choice; an event's opens in Ask (P8). */
  mode?: SuperviseMode
  /** Untrusted data the first turn reads fenced beside its ask (an event's payload, D19). */
  payload?: string
  pins?: RequestPin[]
  /** Context cards it was scheduled with (a request job's snapshot): shown on the card, listed to its turn. */
  context?: RequestContextPin[]
  origin: RequestOrigin
  /** The host's first update. */
  update?: Omit<FamiliarCardUpdate, 'at' | 'author'>
  /** Queue the first turn on `text` even with an `update` (a deferred request's start). */
  turn?: boolean
  /** The brief's request (P2): pinned in the feed until read. */
  digest?: { day: string }
  /** A stable id (`briefRequestId`): opening it again adds `update` to the same thread. */
  id?: string
}

export interface RunEngineDeps {
  store: FamiliarStore
  executors: Pick<ExecutorRegistry, 'resolve'>
  git: FamiliarGit
  bindings: FamiliarBindings
  readCard(projectRoot: string, taskId: string): KanbanCard | null
  /** The project's board and every card, read fresh; null when it has no board. */
  readBoard(projectRoot: string): KanbanBoardSnapshot | null
  /** The workstream `tag` in the project's registry, or null when it has none. */
  readWorkstream(projectRoot: string, tag: string): Workstream | null
  /** `ProjectClaimRegistry.isClaimedByOther`. */
  isClaimedByOther(projectRoot: string): boolean
  /**
   * Subscription quota readings; absent → no reserve check. `brands` lists the
   * brands with a meter (a usage fetcher); absent → every brand has one.
   */
  usage?: {
    get(brand: AgentBrand): Promise<ProviderUsageSnapshot | null>
    brands?(): AgentBrand[]
  }
  /** Whether Settings → Providers → Claude holds an Anthropic API key; absent → none. */
  anthropicKeySet?(): boolean
  /** The main-process broadcast tap (`windowBroadcast.onBroadcast`). */
  onBroadcast(listener: (channel: string, args: unknown[]) => void): () => void
  settings(): FamiliarSettings
  identity(): { name: string; role: string }
  notify(topic: FamiliarTopic): void
  /** Approvals, blocked runs and `auto + report` actions (D21); the host routes them. */
  alert?(notice: FamiliarNotice): void
  /** `audit.jsonl` (§5.3): one line per outward call. */
  audit?: { append(entry: Omit<AuditEntry, 'at'> & { at?: number }): void }
  /** `gh auth status` for the project (§13 Q3); absent → no preflight. */
  ghAuthStatus?(projectRoot: string): Promise<GhAuthResult>
  /** Upkeep templates; without them a `schedule` run fails. */
  upkeep?: UpkeepHooks
  /** Brands a run may use; defaults to FAMILIAR_VERIFIED_BRANDS. Tests widen it. */
  verifiedBrands?: readonly AgentBrand[]
  /**
   * The routing profile's pick for a routed run (WS31-27, `routeFamiliarRun`);
   * absent, a routed run falls back to its fixed agent.
   */
  route?(req: FamiliarRouteRequest): Promise<FamiliarRouteResult>
  /**
   * Run an access's check commands in a worktree (WS31-41, `chainChecks.runChecks`);
   * absent, chain steps pass unchecked.
   */
  runChecks?(
    cwd: string,
    commands: string[],
    options: { timeoutMs: number; signal: AbortSignal }
  ): Promise<CheckResult[]>
  /**
   * A pending approval settled, whatever decided it (the window, the chat
   * app, an expiry): the chat app edits its message (spec-familiar-connectors C12).
   */
  approvalDecided?(approval: Approval, via?: ApprovalVia): void
  /** You answered a request in the window, or it was withdrawn: the chat app notes it in its thread (C12). */
  requestNote?(requestId: string, note: RequestNote): void
  /** Move a card to a board column (CH10); absent, chain steps leave the board alone. */
  moveCard?(projectRoot: string, taskId: string, status: string): void
  /** Rewrite a card's body (a coordinator's Chain note, CH7); absent, a rescope can't apply. */
  updateCardBody?(projectRoot: string, taskId: string, body: string): void
  /** Set a card's priority (a supervisor's reprioritize, §4.8); absent, it can't apply. */
  updateCardPriority?(projectRoot: string, taskId: string, priority: KanbanPriority): void
  /**
   * The PR `branch` heads, open, merged or closed (`github.findPullRequest`);
   * throws when gh can't say. Absent, a chain never sees its PR open.
   */
  findPullRequest?(projectRoot: string, branch: string): Promise<RunPullRequest | null>
  /**
   * The personal access's folder (`userData/familiar/personal/`): a
   * supervisor turn on it runs there. Absent, only project accesses supervise.
   */
  personalRoot?: string
  /**
   * Where a worktree run's scratch folder goes (`<scratchRoot>/<runId>`),
   * shared with its resumes and swept once none can come back to it. Its
   * writes count as the worktree's, so check logs don't queue approvals.
   * Absent, a run has none. Everything in it belongs to the engine.
   */
  scratchRoot?: string
  /**
   * The folders the window works in, the active repo first, then the PM root:
   * a run whose request has no project in scope starts on the first one with
   * a project access (spec-familiar-sidekick OQ3). Absent or empty, such a start
   * needs a directiveId.
   */
  activeRepos?(): string[]
  /**
   * Card media and long answers (SK9, SK11, `attachments.ts`). Absent, a
   * screenshot or reported image is left off the card and a long answer stays clipped.
   */
  attachments?: AttachmentHooks
  /** A proposal changed an access or directive: re-sync upkeep sources and tell the renderer. */
  accessesChanged?(): void
  /** A deferred request was added, fired or cancelled: re-sync its scheduler source. */
  schedulesChanged?(): void
  /**
   * Jev (`DecisionService.decide`), which files a request no rule did (§4.4
   * step 4). Absent, such a request goes to the access's default.
   */
  decide?(req: DecisionRequest): Promise<DecisionResult>
  now?(): number
  /** Local day for the ledger, `YYYY-MM-DD`. */
  today?(): string
  mintId?(): string
}

// ── Constants and helpers ────────────────────────────────────────────────────

/** How a request was filed, as the supervisor prompt says it. */
const FILING_BY_WORDS: Readonly<Record<RequestFiling['by'], string>> = {
  explicit: 'by the owner',
  supervisor: 'by an earlier turn',
  rule: 'by its match rules',
  jev: 'by the Jev classifier',
  default: 'by default'
}

/** Krew D27: a subscription window at or past this share holds new runs. */
export const QUOTA_RESERVE_PERCENT = 80

/** Brands billed per call, which the access's daily $ cap covers (§13 Q1). */
const PAID_HTTP_BRANDS: ReadonlySet<AgentBrand> = API_BILLED_BRANDS

/** A Familiar run's session ids: `exec-local-agent:<runId>:<n>`. */
const SESSION_PREFIX = `${EXECUTOR_SESSION_PREFIX}${EXECUTOR_IDS.LOCAL_AGENT}:`

/** Classes whose allowed calls leave nothing a retry could duplicate. */
const RETRY_SAFE: ReadonlySet<ActionClass> = new Set<ActionClass>(['read', 'run-checks'])

/** Classes that reach outside the machine; every call in one is audited (§5.3). */
const OUTWARD: ReadonlySet<ActionClass> = new Set<ActionClass>([
  'push',
  'open-pr',
  'comment',
  'merge',
  'send',
  'spend-over',
  'money'
])

/** Classes that need a GitHub sign-in, so a run that may do one gets the gh preflight. */
const GITHUB_CLASSES = ['push', 'open-pr', 'merge'] as const

/** What a steered run's card says happens next, by where the instruction went. */
const STEER_NEXT: Record<RunSteerResult['delivery'] | 'interrupted' | 'between', string> = {
  live: 'It takes your instruction when its current turn ends.',
  between: 'It takes your instruction after its current tool call.',
  interrupted: 'It stopped its turn to take your instruction.',
  queued: 'It gets your instruction when its turn starts.',
  resumed: 'A resume run picks the work up with your instruction.'
}

/** Stopped runs the inbox can resume, and the ones it can discard. */
/** Why a queued run the owner paused waits. */
const HELD_REASON = 'Paused by you. Resume it to let it start.'
/** Longest approved input a grant line repeats verbatim (a Bash command fits; a Write's body doesn't). */
const GRANT_INPUT_MAX = 4000

/** Why a run the owner stopped stopped. */
const STOPPED_REASON = 'Stopped by your instruction'

/** A supervisor turn can't change its own kind of run. */
const SUPERVISOR_TARGET_REASON =
  'That run is a Tell Familiar… turn, not one a supervisor can change.'

/** A run's resume chain may take overrides while one of its runs is in these states. */
const OVERRIDABLE: ReadonlySet<RunState> = new Set<RunState>([
  'queued',
  'running',
  'waiting-approval',
  'parked',
  'interrupted'
])

/** The longest wall-clock limit an override may give one run. */
const OVERRIDE_TIMEOUT_MAX_MINUTES = 24 * 60

/** How far ahead a deferred request may start (P3). */
const DEFERRED_MAX_MS = 60 * 24 * 60 * 60_000

const RESUMABLE: ReadonlySet<RunState> = new Set<RunState>([
  'interrupted',
  'parked',
  'waiting-approval'
])
const DISCARDABLE: ReadonlySet<RunState> = new Set<RunState>([...RESUMABLE, 'failed'])
/** Runs you can take over in a chat (§13 Q6): any that isn't going or about to. */
const CONTINUABLE: ReadonlySet<RunState> = new Set<RunState>([...DISCARDABLE, 'done'])

/** Chains with a step to settle or a card to pick; the minute re-check advances them. */
const LIVE_CHAIN: ChainStatus[] = ['running', 'waiting']
/** Chains a resumed step run rejoins; a land run's resume rejoins a landing chain. */
const RESUMABLE_CHAIN: ChainStatus[] = [...LIVE_CHAIN, 'parked', 'landing']
/** Chains the minute re-check advances: the live ones and those landing. */
const ADVANCING_CHAIN: ChainStatus[] = [...LIVE_CHAIN, 'landing']

/** The remote a land run pushes the phase branch to. */
const LAND_REMOTE = 'origin'
const PAUSED_REASON = 'Paused. Resume the chain to go on.'

const CHAT_HOLDS_REASON =
  'A chat holds the Familiar worktree. Unassign that card from its chat to free it.'

const RESTART_REASON =
  'Kleron stopped while this run was going. Resume, discard or open it from the inbox.'
/** A chain step's retry after a restart on a clean tree (D20). */
const RESTART_CLEAN_OUTPUT =
  'Kleron restarted mid-step. The commits it made are still on the branch, and it left ' +
  'nothing uncommitted.'
/** A chain step's retry after you chose Discard changes and retry (D20). */
const RESTART_DISCARDED_OUTPUT =
  'Kleron restarted mid-step with uncommitted changes in the worktree. The owner discarded ' +
  'them, so start from the commits on the branch.'

/** A chain step Kleron stopped with uncommitted changes, as the retry that keeps them hears it. */
function restartDirtyOutput(files: string[]): string {
  return [
    'Kleron restarted mid-step. These files had uncommitted changes, which are still in the ' +
      'worktree. Review them, keep what is right, and commit:',
    ...files.map((f) => `- ${f}`)
  ].join('\n')
}
const CLAIM_REASON =
  'Another Kleron instance has this project open, so Familiar left it alone. ' +
  'Resume the run once that instance closes the project.'
/** WS31-25: an `api` project access with no key to bill. */
export const API_KEY_MISSING_REASON =
  'This project access bills Claude to API credits, and no key is set. ' +
  'Add an Anthropic API key in Settings → Providers → Claude, then resume the run.'

/** What admission decided for the run, as its recovery record keeps it. */
function admittedOf(
  a: ActiveRun
): Pick<RecoveryRecord, 'agentId' | 'effort' | 'billing' | 'route' | 'scratch'> {
  return {
    agentId: a.agentId,
    ...(a.effort && { effort: a.effort }),
    ...(a.billing && { billing: a.billing }),
    ...(a.route && { route: a.route }),
    // Not an admission choice, but every recovery write carries it the same way.
    ...(a.scratch && { scratch: a.scratch })
  }
}

/** A routed run's route as its `familiar:route` event records it. */
function routeEvent(route: RunRoute): Record<string, unknown> {
  return {
    type: 'familiar:route',
    profile: route.profile,
    ...(route.model && { model: route.model, tier: route.tier }),
    ...(route.confidence !== undefined && { confidence: route.confidence }),
    ...(route.escalatedFrom && { escalatedFrom: route.escalatedFrom }),
    ...(route.fellBack && { fellBack: clip(route.fellBack) }),
    reason: clip(route.reasons.join('; '))
  }
}

/** A run whose agent won't run (WS31-26): its brand isn't verified, or the id is unknown. */
function agentReason(reason: string): string {
  return (
    `${reason}. Pick another agent in the Project access form (Limits, or the job's override), ` +
    'then resume the run.'
  )
}

function ghReason(error: string): string {
  return (
    `GitHub sign-in failed (${error}), so this run could not push or open a PR. ` +
    'Run `gh auth login` in a terminal, then resume the run.'
  )
}

/** A card's branch in the Familiar worktree. */
export function familiarBranch(taskId: string): string {
  return `${FAMILIAR_BRANCH_PREFIX}${taskId.toLowerCase()}`
}

/** The worktree id a binding uses for a branch, as `listWorktrees` derives it. */
export const worktreeIdForBranch = familiarWorktreeId

const EVENT_TEXT_MAX = 400
/** A finished assistant message keeps its start (spec-familiar-summary §4.2). */
const ACTIVITY_TEXT_MAX = 200
/** A run's last message, kept whole: its summary, and a steer card's answer to the owner. */
const SAID_MAX = 2_000
/** A supervisor's answer kept whole: past `SAID_MAX` it becomes a markdown artifact (SK11). */
const ANSWER_MAX = 100_000
/** Links and images one report may carry. */
const REPORT_ATTACHMENTS_MAX = 10
/** Other days a brief read lists. */
const BRIEF_LIST_MAX = 14
/** A tool result kept on its row: room for a Kleron tool's JSON to reach its widget. */
const ACTIVITY_RESULT_MAX = 2_000
/** How deep a tool input is kept; anything below is one clipped JSON string. */
const ACTIVITY_INPUT_DEPTH = 3
/** Items kept per array in a tool input. */
const ACTIVITY_INPUT_ITEMS = 20

const TOOL_CALL_EVENTS: ReadonlySet<string> = new Set([
  'agent:tool-use',
  'agent:file-edit',
  'agent:shell-cmd'
])
/** Transcript, not activity: thinking streams as deltas on some brands, subagent steps per call. */
const ACTIVITY_SKIP: ReadonlySet<string> = new Set(['agent:thinking', 'agent:task-updated'])

function clip(text: string, max = EVENT_TEXT_MAX): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

const PIN_KINDS: ReadonlySet<RequestPin['kind']> = new Set(['run', 'chain', 'directive', 'access'])

/** The renderer's pin snapshot, bounded and with unknown kinds dropped. */
function cleanPins(pins: RequestPin[] | undefined): RequestPin[] {
  return (pins ?? [])
    .filter((p) => PIN_KINDS.has(p.kind) && typeof p.id === 'string' && typeof p.label === 'string')
    .slice(0, REQUEST_PINS_MAX)
    .map((p) => ({ kind: p.kind, id: p.id, label: oneLine(p.label, PIN_LABEL_MAX) }))
}

/** A chat agent's or the supervisor's file and card pins, as a request's context cards. */
function handoffContextPins(pins: ChatHandoffPin[]): RequestContextPin[] {
  return pins.slice(0, REQUEST_PINS_MAX).map((p) => ({
    type: p.kind === 'card' ? 'kanban-card' : 'file',
    title: p.kind === 'card' ? p.ref : path.basename(p.ref),
    ...(p.kind === 'file' && { path: p.ref }),
    ...(p.note?.trim() && { summary: p.note })
  }))
}

/**
 * A scheduled request's context cards for its turn: one line each, naming the
 * file to read, since the snapshot keeps no contents. Empty when it has none.
 */
function pinsContext(pins: RequestContextPin[]): string {
  return pins
    .map((p) => {
      const what = p.path
        ? `${p.path}${p.title !== path.basename(p.path) ? ` (${p.title})` : ''}`
        : p.title
      return `- ${p.type}: ${what}${p.summary ? ` — ${oneLine(p.summary, 200)}` : ''}`
    })
    .join('\n')
}

/** The owner's words on a request card: the first line as its headline, all of it as its body. */
function ownerUpdate(text: string, at: number): FamiliarCardUpdate {
  const headline = oneLine(text, 120)
  return { at, author: 'owner', headline, ...(headline !== text && { body: text }) }
}

/** A tool input with its strings clipped and its depth and arrays bounded. */
function clipInput(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return clip(value)
  if (!value || typeof value !== 'object') return value
  if (depth >= ACTIVITY_INPUT_DEPTH) return clip(JSON.stringify(value) ?? '')
  if (Array.isArray(value)) {
    return value.slice(0, ACTIVITY_INPUT_ITEMS).map((v) => clipInput(v, depth + 1))
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clipInput(v, depth + 1)]))
}

/**
 * A tool call as an `activity` row, shaped like chat's `ToolUsePart`. Its
 * `summary` is the parser's one-line `message`, which chat uses as is.
 */
export function toolCallActivity(event: StreamEvent): RunActivityEvent {
  const input = event.toolInput
  const row: RunActivityEvent = {
    kind: 'activity',
    toolName: event.toolName ?? 'unknown',
    summary: event.message || event.toolName || ''
  }
  if (event.callId) row.callId = event.callId
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    row.toolInput = clipInput(input) as Record<string, unknown>
  }
  return row
}

/** The call's row with its result, shaped like chat's `ToolResultPart`. */
export function withToolResult(row: RunActivityEvent, event: StreamEvent): RunActivityEvent {
  const content = event.content ?? event.message ?? ''
  return {
    ...row,
    result: clip(content, ACTIVITY_RESULT_MAX),
    ...(event.isError && { isError: true })
  }
}

/** The few fields of a StreamEvent worth keeping, with text clipped. */
export function compactEvent(event: StreamEvent): Record<string, unknown> {
  const out: Record<string, unknown> = { type: event.type }
  for (const key of ['toolName', 'callId', 'isError', 'exitCode', 'model'] as const) {
    if (event[key] !== undefined) out[key] = event[key]
  }
  for (const key of ['message', 'content'] as const) {
    const text = event[key]
    if (typeof text === 'string' && text) out[key] = clip(text)
  }
  if (event.toolInput !== undefined) out.toolInput = clip(JSON.stringify(event.toolInput) ?? '')
  return out
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

const samePath = (a: string, b: string): boolean => path.resolve(a) === path.resolve(b)

/** A failed step's checks as a park reason: "failed the checks: npm run lint (2 new)". */
function checksFailure(checks: StepChecks): string {
  const failed = checks.results.flatMap((r) => {
    if (r.timedOut) return [`${r.command} (timed out)`]
    const count = r.newFailures.length + (r.omitted ?? 0)
    return r.exitCode !== 0 && count > 0 ? [`${r.command} (${count} new)`] : []
  })
  return `failed the checks: ${failed.join(', ')}`
}

/** Why landing parked, as the chain's wait reason says it. */
function landingReason(chain: Chain, failure: ChainLandingFailure): string {
  const base = chain.base.branch
  if (failure.kind === 'conflict') {
    const files = failure.files ?? []
    const shown = files.slice(0, 3).join(', ')
    const more = files.length > 3 ? ` and ${files.length - 3} more` : ''
    return (
      `${base} won't merge into ${chain.phaseBranch}` +
      (files.length ? `: ${shown}${more} conflict` : '') +
      '. Resolve it on the phase branch, then Retry'
    )
  }
  if (failure.kind === 'checks') {
    return `The checks found new failures after merging ${base} into ${chain.phaseBranch}`
  }
  return failure.output.replace(/\.$/, '')
}

/** A resolution as "The land run was …" says it. */
const LEFT_WORDS: Partial<Record<NonNullable<RecoveryRecord['resolution']>, string>> = {
  discarded: 'discarded',
  continued: 'continued in chat',
  skipped: 'skipped'
}

/** A failed step's new check failures, by command, for its retry and the inbox. */
function checksOutput(checks: StepChecks): string {
  return checks.results
    .filter((r) => r.timedOut || r.newFailures.length || r.omitted)
    .map((r) =>
      [
        `$ ${r.command}${r.timedOut ? ' (timed out)' : ''}`,
        ...r.newFailures,
        ...(r.omitted ? [`… and ${r.omitted} more`] : [])
      ].join('\n')
    )
    .join('\n\n')
}

/** Why a step's run left its chain: you continued it in chat, unassigned or discarded it. */
function leftReason(rec: RecoveryRecord): string {
  if (rec.resolution === 'continued') return 'continued in chat'
  return rec.stage === 'unassigned' ? 'unassigned from the board' : 'discarded'
}

/** Trimmed, de-duplicated labels, or undefined when none are left. */
function cleanLabels(labels: string[] | undefined): string[] | undefined {
  const out = [...new Set((labels ?? []).map((l) => l.trim()).filter(Boolean))]
  return out.length ? out : undefined
}

/**
 * A run's own tier layer, whatever the access or directive overrides: upkeep is
 * report-only, a chain step never pushes or opens a PR, and a chain
 * coordinator writes only in the worktree, only to resolve a landing.
 */
export function runTiersFor(run: Pick<Run, 'job' | 'recovery'>): TierOverrides {
  const coordinate = coordinateOf(run)
  if (coordinate) {
    return coordinate.cause === 'landing' ? COORDINATOR_LAND_RUN_TIERS : COORDINATOR_RUN_TIERS
  }
  if (run.recovery?.supervise) return SUPERVISOR_RUN_TIERS
  if (run.job) return UPKEEP_RUN_TIERS
  if (run.recovery?.land) return CHAIN_LAND_RUN_TIERS
  if (run.recovery?.goal?.worktree === false) return PM_RUN_TIERS
  return run.recovery?.chain ? CHAIN_STEP_RUN_TIERS : {}
}

/**
 * A session that may write no files runs its delegates with no tools, and
 * their calls classify as `read` (spec-familiar-sidekick §4.5): a supervisor
 * turn, a PM-only run, or a directive that denies worktree writes.
 */
export function delegatesReadOnly(work: RunScope, run: Run): boolean {
  return tierFor('worktree-write', scopeTiers(work), runTiersFor(run)) === 'never'
}

/** The ids a run under `work` carries. */
function runIds(work: RunScope): Pick<Run, 'accessId' | 'directiveId'> {
  return { accessId: work.access.id, directiveId: work.directive.id }
}

/** A run that works a worktree: every one but a PM-only sidekick run. */
function usesWorktree(run: Pick<Run, 'recovery'>): boolean {
  return run.recovery?.goal?.worktree !== false
}

/**
 * A session's Kleron tool set (§14.4). A supervisor turn on a project access
 * gets that project's board and wiki; the personal access has no project.
 */
function toolProfileOf(a: ActiveRun): KleronToolProfile {
  if (a.coordinate) return 'coordinator'
  if (!a.supervisor) return 'familiar'
  return a.work.access.projectRoot ? 'supervisor' : 'personal-supervisor'
}

// ── Engine ───────────────────────────────────────────────────────────────────

interface ActiveRun {
  run: Run
  work: RunScope
  projectRoot: string
  /** The run's agent (`runAgent.ts`), decided at admission, and its brand and effort. */
  agentId: string
  brand: AgentBrand
  effort?: FamiliarEffort
  /** A Claude run's billing, decided at admission; unset for other brands. */
  billing?: RunBilling
  /** How the routing profile picked the agent, on a routed run (WS31-27). */
  route?: RunRoute
  abort: AbortController
  grants: Map<string, PolicyGrant>
  worktree?: string
  branch?: string
  base?: string
  /** The run's scratch folder (`RunEngineDeps.scratchRoot`), once it has a worktree. */
  scratch?: string
  /** An allowed call did more than read or run checks in this attempt. */
  wrote: boolean
  /** One did in any attempt: the run may no longer escalate. */
  wroteAny: boolean
  /** A granted `merge` passed the gate. */
  merged: boolean
  /** The current attempt's gate, so a grant approved mid-run reaches it. */
  policy?: PolicyGate
  /** Grants approved while the run was live; unused ones resume it. */
  lateGrants: Set<string>
  /** Allowed outward calls waiting for their tool result, by tool-use id. */
  audits: Map<string, Omit<AuditEntry, 'at' | 'result'>>
  /** Tool calls' activity rows waiting for their result, by tool-use id. */
  calls: Map<string, { seq: number; row: RunActivityEvent }>
  /** The assistant message being written, kept until the next event finishes it. */
  text: { at: number; body: string } | null
  /** The last finished assistant message, up to `SAID_MAX`. */
  said: string | null
  /** The same message up to `ANSWER_MAX`: a supervisor's long answer (SK11). */
  answer: string | null
  /** What its tool calls made, waiting for the run's next card update (SK9). */
  attachments: FamiliarAttachment[]
  /** Finding keys an upkeep run reported. */
  findingKeys: Set<string>
  /** The owner's instructions (`steer`), oldest first; every dispatch gets them ahead of its prompt. */
  steers: string[]
  /** Ones no session has had yet: they wait for the next dispatch, or a resume. */
  unsent: string[]
  /** Why the owner stopped it (`controlRun` stop), ahead of the executor's cancel reason. */
  stopReason?: string
  /**
   * Set on a supervisor turn: what it is pinned to, and every tool action it
   * took, for its steer card. Its `projectRoot` is only its cwd: it holds no lease.
   */
  supervisor?: { scope?: SuperviseScope; actions: SupervisorAction[] }
  /**
   * A request reply's turn that resumes the last turn's session (SK4), with
   * the prompt a fresh session gets when that one can't come back.
   */
  resume?: { sessionId: string; fallbackPrompt: string }
  /** Set on a chain coordinator turn (CH7): the exception it decides. */
  coordinate?: ChainCoordinate
}

/** What a chain parks on, or its coordinator decides about (§4.7): a failed step, or landing. */
type ChainException = { step: ChainStep } | { landing: ChainLandingFailure }

/** A goal run as a chain step: its chain, and the phase tip its branch is cut from. */
type GoalOptions = { chain?: { chainId: string }; base?: string }

/** A card for Familiar: its project, and the directive to work it under (the default when omitted). */
type GoalInput = { projectRoot: string; taskId: string; directiveId?: string }

type Hold = { kind: 'wait'; reason: string } | { kind: 'park'; reason: string; stage?: string }

type Billing = { kind: 'start'; billing?: RunBilling } | Hold

type Admission =
  | { kind: 'start'; agent: RunAgent; billing?: RunBilling; route?: RunRoute; notes?: string[] }
  | Hold

export class RunEngine implements FamiliarToolBridge {
  private readonly active = new Map<string, ActiveRun>()
  /** Writer lease per project root (D15): the run id, or a discard holding it. */
  private readonly leases = new Map<string, string>()
  private readonly running = new Set<Promise<void>>()
  /** Grants a resume run starts with, until it starts (the approvals layer feeds them). */
  private readonly startGrants = new Map<string, PolicyGrant[]>()
  /** Supervisor turns waiting on Jev to file their request (§4.4); admission skips them. */
  private readonly filings = new Map<string, { abort: AbortController; done: Promise<void> }>()
  private pumping: Promise<void> | null = null
  private pumpAgain = false
  /** The chain re-check in flight (`advanceChains`), and whether another was asked for. */
  private chaining: Promise<void> | null = null
  private chainAgain = false
  /** Why an ownership's next landing can't start, so the minute re-check warns once. */
  private readonly landingHolds = new Map<string, string>()
  /** The land run outcome each landing chain last looked for a PR on, so the re-check asks gh once. */
  private readonly landSeen = new Map<string, string>()
  /** Host checks in flight per chain (CH6); each holds its project's writer lease. */
  private readonly checking = new Map<string, Promise<void>>()
  private readonly checksAbort = new AbortController()
  private stopped = false
  /** Queued runs stay queued: "Finish current runs, then quit" (§5.9). */
  private draining = false

  constructor(private readonly deps: RunEngineDeps) {}

  private get store(): FamiliarStore {
    return this.deps.store
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private mint(): string {
    return this.deps.mintId?.() ?? ulid()
  }

  get activeRuns(): number {
    return this.active.size
  }

  // ── Triggers ───────────────────────────────────────────────────────────────

  /**
   * A card was assigned to Familiar: queue a `goal` run under the project's
   * project access. A card that already has a queued or running run gets that one back.
   * `chain` makes the run a step of that chain (spec-familiar-chains §4.3),
   * and `base` the commit its branch is cut from.
   */
  submitGoal(input: GoalInput, opts: GoalOptions = {}): Run {
    const access = this.accessFor(input.projectRoot)
    if (!access) {
      throw new Error(`No Familiar project access covers ${input.projectRoot}. Add one first.`)
    }
    const work = this.scopeOf(access, input.directiveId)
    const open = this.store
      .listRuns({ accessId: work.access.id, states: ['queued', 'running'] })
      .find((r) => r.goalRef === input.taskId)
    if (open) return open
    const recovery = {
      ...(opts.chain && { chain: opts.chain }),
      ...(opts.base && { base: opts.base })
    }
    const run = this.newRun(
      runIds(work),
      'goal',
      input.taskId,
      Object.keys(recovery).length ? recovery : null
    )
    this.store.insertRun(run)
    this.notify('runs')
    void this.pump()
    return run
  }

  /**
   * An upkeep job's agent template came due: queue a `schedule` run under the
   * directive. A job that already has a queued or running run gets that one back.
   * With `request`, the run nests under a request opened for it (P2): the
   * host's update says what it is checking, and the run reports beneath it.
   */
  submitUpkeep(input: {
    accessId: string
    directiveId?: string
    job: RunJob
    request?: Omit<OpenRequestInput, 'directiveId'> & Pick<Required<OpenRequestInput>, 'update'>
  }): Run {
    const access = this.store.getAccess(input.accessId)
    if (!access) throw new Error(`No Familiar project access ${input.accessId}.`)
    const work = this.scopeOf(access, input.directiveId)
    const open = this.store
      .listRuns({ accessId: work.access.id, states: ['queued', 'running'] })
      .find((r) => r.job?.jobId === input.job.jobId)
    if (open) return open
    const run = this.newRun(runIds(work), 'schedule', null, null, input.job)
    if (input.request) {
      run.requestId = this.openRequest({
        ...input.request,
        directiveId: work.directive.id
      }).requestId
    }
    this.store.insertRun(run)
    this.notify('runs')
    void this.pump()
    return run
  }

  /**
   * The board's "Assign to Familiar" (§13 Q5): bind the card to Familiar the
   * way a chat holds one, then queue its goal run. Needs an active project access for
   * the project, and refuses a card a chat holds.
   */
  assign(input: GoalInput, opts: GoalOptions = {}): Run {
    const { projectRoot, taskId } = input
    if (this.accessFor(projectRoot)?.status !== 'active') {
      throw new Error(`No active Familiar project access covers ${projectRoot}. Approve one first.`)
    }
    const held = this.deps.bindings.get(projectRoot, taskId)
    if (held && !isFamiliarConversationId(held.conversationId)) {
      throw new Error('A chat holds this card. Unassign it from that chat first.')
    }
    const run = this.submitGoal(input, opts)
    // A run that already started holds the card through its worktree binding.
    if (run.state === 'queued') {
      this.deps.bindings.bind(projectRoot, {
        taskId,
        worktreeId: held?.worktreeId ?? null,
        conversationId: familiarConversationId(run.id)
      })
    }
    return run
  }

  /**
   * Take a card back from Familiar: withdraw its queued runs and drop the
   * binding. Refuses while a run is working the card. Stopped runs stay in the
   * inbox, where Resume and Discard still apply.
   */
  unassign(input: { projectRoot: string; taskId: string }): void {
    const { projectRoot, taskId } = input
    const held = this.deps.bindings.get(projectRoot, taskId)
    if (held && !isFamiliarConversationId(held.conversationId)) {
      throw new Error('A chat holds this card, not Familiar.')
    }
    const runs = this.cardRuns(projectRoot, taskId, ['queued', 'running'])
    if (runs.some((r) => r.state === 'running' || this.active.has(r.id))) {
      throw new Error(
        `${this.displayName()} is working on this card. Unassign it once the run stops.`
      )
    }
    for (const run of runs) {
      this.store.updateRun(run.id, {
        state: 'interrupted',
        finishedAt: this.now(),
        recovery: {
          ...run.recovery,
          stage: 'unassigned',
          stopReason: 'Unassigned from the board before it started',
          resolution: 'discarded'
        }
      })
    }
    if (held) this.deps.bindings.unbind(projectRoot, taskId)
    if (runs.length) {
      this.notify('runs')
      this.notify('status')
    }
    for (const run of runs) this.chainRunSettled(run)
  }

  // ── Workstream ownership (spec-familiar-chains CH1) ──────────────────────────

  /**
   * Hand a workstream to Familiar under a project access (Assign). The access
   * must be active, the workstream must exist in its project, and no other
   * active ownership may hold it there. The scheduler starts the chain.
   */
  ownWorkstream(input: WorkstreamOwnershipInput): WorkstreamOwnership {
    const access = this.store.getAccess(input.accessId)
    if (!access) throw new Error(`No Familiar project access ${input.accessId}.`)
    const work = this.scopeOf(access, input.directiveId)
    if (work.access.kind !== 'project' || !work.access.projectRoot) {
      throw new Error('Only a project access can own a workstream.')
    }
    if (scopeStatus(work) !== 'active') {
      throw new Error(
        `Approve the project access "${work.access.name}" before it owns a workstream.`
      )
    }
    if (!work.access.checks.length && !input.withoutChecks) {
      throw new Error(
        `"${work.directive.name}" has no checks, so nothing would verify each step. ` +
          'Add checks to the project access, or confirm Run without checks.'
      )
    }
    const projectRoot = work.access.projectRoot
    const workstream = input.workstream?.trim()
    if (!workstream) throw new Error('Pick a workstream to assign.')
    if (!this.deps.readWorkstream(projectRoot, workstream)) {
      throw new Error(`There's no workstream ${workstream} in ${projectRoot}.`)
    }
    const holder = this.store
      .listOwnerships({ status: 'active' })
      .find((o) => o.workstream === workstream && samePath(o.projectRoot, projectRoot))
    if (holder) {
      const by =
        this.store.getScope(holder.accessId, holder.directiveId)?.directive.name ?? holder.accessId
      throw new Error(`${workstream} is already owned under "${by}". Release it there first.`)
    }
    if (input.capUsd !== undefined && !(Number.isFinite(input.capUsd) && input.capUsd > 0)) {
      throw new Error('The workstream cap must be a positive dollar amount.')
    }
    const labels = cleanLabels(input.filter?.labels)
    const excludeLabels = cleanLabels(input.filter?.excludeLabels)
    const ownership: WorkstreamOwnership = {
      id: this.mint(),
      accessId: work.access.id,
      ...(work.directive.id && { directiveId: work.directive.id }),
      projectRoot,
      workstream,
      ...((labels || excludeLabels) && {
        filter: { ...(labels && { labels }), ...(excludeLabels && { excludeLabels }) }
      }),
      ...(input.capUsd !== undefined && { capUsd: input.capUsd }),
      status: 'active',
      createdAt: this.now()
    }
    this.store.insertOwnership(ownership)
    this.notify('chains')
    void this.advanceChains()
    return ownership
  }

  /**
   * Release an ownership (Release). A chain waiting or parked stops now, as
   * does one whose step hasn't started; one mid-step stops at its next step
   * boundary. Releasing twice is a no-op.
   */
  releaseWorkstream(ownershipId: string): WorkstreamOwnership {
    const ownership = this.store.getOwnership(ownershipId)
    if (!ownership) throw new Error(`No Familiar workstream ownership ${ownershipId}.`)
    if (!this.store.releaseOwnership(ownershipId)) return ownership
    for (const chain of this.store.listChains({ ownershipId, statuses: LIVE_CHAIN })) {
      this.advanceChain(this.withdrawQueuedStep(chain))
    }
    this.notify('chains')
    return { ...ownership, status: 'released' }
  }

  /**
   * The cards an ownership's chain would work, from the board now (§4.2,
   * §4.8): Assign's preview before there is one, and the Chains section's
   * pending and human-only cards. A chain that hasn't landed plans on from
   * its steps, with the step it's on as if merged, so the cards waiting on it
   * count as after it. A landed or stopped one plans the next landing.
   */
  planChain(query: ChainPlanQuery): ChainPlan {
    let ownership: WorkstreamOwnership | null
    let latest: Chain | undefined
    if ('ownershipId' in query) {
      ownership = this.store.getOwnership(query.ownershipId)
      if (!ownership) throw new Error(`No Familiar workstream ownership ${query.ownershipId}.`)
      ;[latest] = this.store.listChains({ ownershipId: ownership.id, limit: 1 })
    } else {
      const root = this.store.getAccess(query.accessId)?.projectRoot
      ownership = root
        ? {
            id: '',
            accessId: query.accessId,
            projectRoot: root,
            workstream: query.workstream.trim(),
            filter: {
              labels: cleanLabels(query.filter?.labels),
              excludeLabels: cleanLabels(query.filter?.excludeLabels)
            },
            status: 'active',
            createdAt: this.now()
          }
        : null
    }
    const work = ownership && this.store.getScope(ownership.accessId, ownership.directiveId)
    if (!ownership || !work?.access.projectRoot) {
      throw new Error('Only a project access can own a workstream.')
    }
    const chain =
      latest && latest.status !== 'landed' && latest.status !== 'stopped'
        ? {
            ...latest,
            steps: latest.steps.map((s, i) =>
              i === latest.steps.length - 1 && (s.outcome === 'pending' || s.outcome === 'failed')
                ? { ...s, outcome: 'merged' as const }
                : s
            )
          }
        : null
    const input = this.selectInput(ownership, work, chain)
    if (!input) {
      return {
        order: [],
        blocked: [],
        humanOnly: [],
        waitReason: `${work.access.projectRoot} has no board to read cards from`
      }
    }
    const plan = chainPlan(input)
    const named = (c: KanbanCard): ChainPlanCard => ({
      taskId: c.taskId,
      ...(c.workstreamId && { ref: c.workstreamId }),
      title: c.title
    })
    return {
      order: plan.order.map(named),
      blocked: plan.blocked.map(named),
      humanOnly: plan.humanOnly.map(named),
      ...(plan.waitReason && { waitReason: plan.waitReason })
    }
  }

  // ── Chains (spec-familiar-chains CH2, CH3, CH12, §4.2, §4.3) ─────────────────

  /**
   * Pause a chain (Pause): the step it's on finishes, then it waits until you
   * resume it. A step still queued is withdrawn and picked again on Resume.
   */
  pauseChain(chainId: string): Chain {
    const chain = this.chainOrThrow(chainId)
    if (!LIVE_CHAIN.includes(chain.status)) {
      throw new Error(`This chain is ${chain.status}, so there's nothing to pause.`)
    }
    if (chain.pausedAt) return chain
    // Paused first, so the withdrawn step's re-check holds instead of queuing again.
    this.store.updateChain(chainId, { pausedAt: this.now() })
    this.advanceChain(this.withdrawQueuedStep(this.store.getChain(chainId)!))
    this.notify('chains')
    return this.store.getChain(chainId)!
  }

  /** Resume a paused chain (Resume): it picks its next card at once. */
  resumeChain(chainId: string): Chain {
    const chain = this.chainOrThrow(chainId)
    if (!chain.pausedAt || !LIVE_CHAIN.includes(chain.status)) {
      throw new Error(`This chain is ${chain.status}, not paused.`)
    }
    this.store.updateChain(chainId, { pausedAt: null })
    this.advanceChain(this.store.getChain(chainId)!)
    this.notify('chains')
    return this.store.getChain(chainId)!
  }

  /**
   * End a chain (Stop), keeping its phase branch. A step still
   * queued is withdrawn; one already running finishes and records its outcome.
   * The ownership stays: its next landing is the gate's call.
   */
  stopChain(chainId: string): Chain {
    const chain = this.chainOrThrow(chainId)
    if (chain.status === 'landed' || chain.status === 'stopped') {
      throw new Error(`This chain is already ${chain.status}.`)
    }
    this.store.updateChain(chainId, { status: 'stopped', waitReason: 'Stopped', pausedAt: null })
    this.withdrawQueuedStep(this.store.getChain(chainId)!)
    this.withdrawLandRun(chain)
    this.withdrawCoordinator(chain)
    this.notify('chains')
    this.notify('inbox')
    return this.store.getChain(chainId)!
  }

  /**
   * Re-check every owned workstream: settle and advance live chains, and start
   * the first chain where an ownership has none yet. Safe to call any time; calls
   * made while one is in flight run once more after it.
   */
  advanceChains(): Promise<void> {
    if (this.stopped) return Promise.resolve()
    if (this.chaining) {
      this.chainAgain = true
      return this.chaining
    }
    this.chaining = (async () => {
      do {
        this.chainAgain = false
        try {
          await this.advanceChainsOnce()
        } catch (err) {
          console.error('[familiar] the chain re-check failed:', err)
        }
      } while (this.chainAgain && !this.stopped)
    })().finally(() => {
      this.chaining = null
    })
    return this.chaining
  }

  private async advanceChainsOnce(): Promise<void> {
    for (const chain of this.store.listChains({ statuses: ADVANCING_CHAIN })) {
      if (this.stopped) return
      this.advanceChain(chain)
    }
    for (const ownership of this.store.listOwnerships({ status: 'active' })) {
      if (this.stopped) return
      const [latest] = this.store.listChains({ ownershipId: ownership.id, limit: 1 })
      if (!latest) await this.startLanding(ownership)
      else if (latest.status === 'landed') await this.nextLanding(ownership, latest)
    }
  }

  /**
   * Start an ownership's next landing when a card is ready (§4.1): a new chain
   * based on the branch the main checkout has out, at its HEAD, with the phase
   * branch cut there (CH4). A later landing stays on the base its last one
   * landed into, at that branch's tip (CH11).
   */
  private async startLanding(ownership: WorkstreamOwnership, after?: Chain): Promise<void> {
    const work = this.store.getScope(ownership.accessId, ownership.directiveId)
    if (!work || scopeStatus(work) !== 'active' || !work.access.projectRoot) return
    if (this.selectFor(ownership, work, null).kind !== 'next') return
    const root = work.access.projectRoot
    const [branch, sha] = after
      ? [after.base.branch, await this.deps.git.branchTip(root, after.base.branch)]
      : await Promise.all([this.deps.git.checkedOutBranch(root), this.deps.git.head(root)])
    if (this.stopped) return
    if (!branch || !sha) {
      return this.holdLanding(
        ownership,
        branch
          ? `${branch} is gone, so ${ownership.workstream} has no base branch.`
          : `${root} is on a detached HEAD, so ${ownership.workstream} has no base branch.`
      )
    }
    const phaseBranch = await this.phaseBranchFor(ownership, root)
    // Released, or started by another path, while git answered.
    if (this.stopped || this.store.getOwnership(ownership.id)?.status !== 'active') return
    if (this.store.listChains({ ownershipId: ownership.id, limit: 1 })[0]?.id !== after?.id) return
    try {
      await this.deps.git.cutBranch(root, phaseBranch, sha)
    } catch (err) {
      // surfaced: the landing is held with this as its reason
      return this.holdLanding(ownership, `Couldn't cut ${phaseBranch}: ${errorText(err)}`)
    }
    this.landingHolds.delete(ownership.id)
    const chain: Chain = {
      id: this.mint(),
      ownershipId: ownership.id,
      base: { branch, sha },
      phaseBranch,
      baseline: null,
      status: 'running',
      steps: [],
      coordinatorTurns: 0,
      createdAt: this.now()
    }
    this.store.insertChain(chain)
    this.notify('chains')
    this.advanceChain(chain)
  }

  /**
   * The next-landing gate (CH11): while cards are ready, the ownership's next
   * landing starts once the last one's landed tip is in its base branch, so
   * it builds on it. Until then the landed chain says what it waits for.
   */
  private async nextLanding(ownership: WorkstreamOwnership, landed: Chain): Promise<void> {
    const work = this.store.getScope(ownership.accessId, ownership.directiveId)
    if (!work || scopeStatus(work) !== 'active' || !work.access.projectRoot) return
    const ready = this.selectFor(ownership, work, null).kind === 'next'
    const tip = landed.landing?.tip ?? this.phaseTip(landed)
    const merged =
      ready &&
      (await this.deps.git
        .isAncestor(work.access.projectRoot, tip, landed.base.branch)
        .catch(() => false)) // git can't say: treated as not merged yet, so the chain keeps waiting
    if (this.stopped) return
    if (merged) return this.startLanding(ownership, landed)
    const reason = ready
      ? `Merge or pull ${landed.phaseBranch} into ${landed.base.branch} to continue`
      : null
    if ((landed.waitReason ?? null) === reason) return
    this.store.updateChain(landed.id, { waitReason: reason })
    this.notify('chains')
    this.notify('inbox')
  }

  /** Why an ownership's next landing can't start, warned once until it changes. */
  private holdLanding(ownership: WorkstreamOwnership, reason: string): void {
    if (this.landingHolds.get(ownership.id) !== reason) console.warn(`[familiar] ${reason}`)
    this.landingHolds.set(ownership.id, reason)
  }

  /**
   * `familiar/<workstream>-<n>`, numbered past every chain the workstream
   * had here and past any branch of that name left in the repo.
   */
  private async phaseBranchFor(ownership: WorkstreamOwnership, root: string): Promise<string> {
    const prefix = `familiar/${ownership.workstream.toLowerCase()}-`
    const taken = this.store
      .listOwnerships()
      .filter(
        (o) =>
          o.workstream === ownership.workstream && samePath(o.projectRoot, ownership.projectRoot)
      )
      .flatMap((o) => this.store.listChains({ ownershipId: o.id }))
      .map((c) => Number(c.phaseBranch.slice(prefix.length)))
      .filter((n) => Number.isInteger(n))
    let n = Math.max(0, ...taken) + 1
    while (await this.deps.git.branchExists(root, `${prefix}${n}`)) n++
    return `${prefix}${n}`
  }

  /** The phase branch's tip as the chain recorded it: its landing, its last merge, else the base. */
  private phaseTip(chain: Chain): string {
    return (
      chain.landing?.tip ?? chain.steps.findLast((s) => s.mergedSha)?.mergedSha ?? chain.base.sha
    )
  }

  /**
   * One scheduler step for a chain: record the outcome of a step whose run
   * ended, then, while the chain is live, pick the next card from the board as
   * it is now (live pickup) and queue it, or wait, or go to landing.
   */
  private advanceChain(chain: Chain): void {
    // Host work in flight advances the chain itself when it ends.
    if (this.stopped || this.checking.has(chain.id)) return
    // A coordinator turn decides what's next (§4.7); its end advances the chain again.
    const coordination = this.pendingCoordination(chain)
    if (coordination) {
      const run = this.store.getRun(coordination.runId)
      const live =
        !!run && (run.state === 'queued' || run.state === 'running' || this.active.has(run.id))
      return live ? undefined : this.settleCoordination(chain, coordination)
    }
    if (chain.status === 'landing') return this.advanceLanding(chain)
    const ownership = this.store.getOwnership(chain.ownershipId)
    const work = ownership && this.store.getScope(ownership.accessId, ownership.directiveId)
    const step = chain.steps.at(-1)
    let settled: ReturnType<RunEngine['settleStep']> | null = null
    if (step?.outcome === 'pending') {
      settled = this.settleStep(chain, step, work)
      if (settled.kind === 'in-flight') return
      chain = this.store.getChain(chain.id)!
    }
    if (!LIVE_CHAIN.includes(chain.status)) return
    if (!ownership || ownership.status !== 'active' || !work?.access.projectRoot) {
      this.store.updateChain(chain.id, { status: 'stopped', waitReason: 'Released' })
      this.notify('chains')
      return
    }
    if (settled?.kind === 'failed') return this.retryOrPark(chain, settled.retry)
    if (settled?.kind === 'restart-dirty') return this.parkOnRestart(chain)
    if (settled?.kind === 'wait') return this.holdChain(chain, settled.reason)
    if (chain.pausedAt) return this.holdChain(chain, PAUSED_REASON)
    if (scopeStatus(work) !== 'active')
      return this.holdChain(chain, 'The directive or its project access is not active')
    const decision = this.selectFor(ownership, work, chain)
    if (decision.kind === 'next') {
      // The baseline is taken on the base before the chain's first step (CH6).
      if (this.missingBaseline(chain, work).length) {
        const hold = this.startHostJob(
          chain,
          work.access.projectRoot,
          'run the checks',
          async () => {
            const worktree = await this.deps.git.ensureWorktree(work.access.projectRoot!)
            await this.takeBaseline(chain.id, work, worktree)
          }
        )
        return hold ? this.holdChain(chain, hold) : undefined
      }
      return this.queueStep(chain, work, decision.taskId)
    }
    if (decision.kind === 'wait') return this.holdChain(chain, decision.reason)
    if (decision.kind === 'idle') {
      return this.holdChain(chain, `No card in ${ownership.workstream} is left to work`)
    }
    this.store.updateChain(chain.id, { status: 'landing', waitReason: null })
    this.notify('chains')
    this.advanceLanding(this.store.getChain(chain.id)!)
  }

  // ── Landing (spec-familiar-chains CH5, CH10, CH11, §4.6) ─────────────────────

  /**
   * One landing step (§4.6): merge a moved base into the phase branch and
   * check the result, write the PR and queue the land run (`prepareLanding`),
   * then, once that run ends, look for its PR (`settleLanding`). Each stage is
   * host work or a run, which advances the chain again when it ends.
   */
  private advanceLanding(chain: Chain): void {
    const ownership = this.store.getOwnership(chain.ownershipId)
    const work = ownership && this.store.getScope(ownership.accessId, ownership.directiveId)
    const root = work?.access.projectRoot
    const landing = chain.landing
    const run = landing ? this.store.getRun(landing.runIds.at(-1) ?? '') : null
    const inFlight =
      !!run &&
      (run.state === 'queued' ||
        run.state === 'running' ||
        this.active.has(run.id) ||
        run.recovery?.resolution === 'resumed')
    if (inFlight || !work || !root) return
    if (!landing) {
      // Released before landing began: the chain stays unlanded, its branch kept.
      if (ownership?.status !== 'active') {
        this.store.updateChain(chain.id, { status: 'stopped', waitReason: 'Released' })
        this.notify('chains')
        return
      }
      const hold = this.startHostJob(chain, root, `land ${chain.phaseBranch}`, () =>
        this.prepareLanding(chain.id, work)
      )
      return hold ? this.holdChain(chain, hold) : undefined
    }
    if (!run) return this.queueLandRun(chain, work)
    const pending = this.store.listApprovals({ runId: run.id, status: 'pending' }).length
    if (run.state === 'waiting-approval' && pending) {
      return this.holdChain(
        chain,
        `Waiting for your approval to push ${chain.phaseBranch} and open its PR`
      )
    }
    const seen = `${run.id} ${run.state} ${run.recovery?.resolution ?? ''}`
    if (this.landSeen.get(chain.id) === seen) return
    const hold = this.startHostJob(chain, root, `look for the ${chain.phaseBranch} PR`, () =>
      this.settleLanding(chain.id, run.id, seen)
    )
    if (hold) this.holdChain(chain, hold)
  }

  /**
   * Landing's host work (§4.6 steps 1–2): when the base branch moved, merge
   * it into the phase branch in the worktree, aborting on a conflict. When the
   * phase tip isn't the commit the last step was checked on, run the checks
   * there, against a fresh baseline on the new base. Then write the PR with
   * no model and queue the land run. A conflict or a new failure parks.
   */
  private async prepareLanding(chainId: string, work: RunScope): Promise<void> {
    const git = this.deps.git
    const root = work.access.projectRoot!
    let chain = this.store.getChain(chainId)!
    const worktree = await git.ensureWorktree(root)
    await this.noteDrift(chain, root)
    const phase = await git.branchTip(root, chain.phaseBranch)
    if (!phase) throw new Error(`the phase branch ${chain.phaseBranch} is gone`)
    const baseSha = (await git.branchTip(root, chain.base.branch)) ?? chain.base.sha
    let tip = phase
    let merged = false
    if (!(await git.isAncestor(root, baseSha, phase))) {
      const result = await git.mergeInto(
        worktree,
        chain.phaseBranch,
        baseSha,
        `Merge ${chain.base.branch} into ${chain.phaseBranch}`
      )
      if (!result.ok) {
        const files = result.conflicts
        const output = files.length ? files.join('\n') : 'The merge stopped with no files listed.'
        return this.landingFailed(
          chainId,
          work,
          { baseSha, tip },
          {
            kind: 'conflict',
            output,
            files
          }
        )
      }
      tip = result.sha
      merged = true
    }

    let checks: StepChecks | undefined
    const verified = chain.steps.findLast((s) => s.outcome === 'merged')?.checks?.sha
    if (this.hasHostChecks(work) && tip !== verified) {
      // A fresh baseline on the base the phase branch now holds (CH6).
      if (chain.baseline?.sha !== baseSha || this.missingBaseline(chain, work).length) {
        await git.detach(worktree, baseSha)
        const results = await this.execChecks(worktree, work.access.checks)
        if (this.stopped) return
        for (const r of results) this.auditCheck(r, null, null)
        const baseline = { takenAt: this.now(), sha: baseSha, results }
        this.store.updateChain(chainId, { baseline })
        chain = this.store.getChain(chainId)!
      }
      await git.detach(worktree, tip)
      const results = await this.execChecks(worktree, work.access.checks)
      if (this.stopped) return
      const verdict = compareChecks(chain.baseline?.results ?? [], results)
      results.forEach((r, i) => this.auditCheck(r, null, verdict.results[i].newFailures.length))
      checks = { takenAt: this.now(), sha: tip, ...verdict }
      if (!checks.passed) {
        const output = checksOutput(checks)
        return this.landingFailed(
          chainId,
          work,
          { baseSha, tip, checks },
          {
            kind: 'checks',
            output
          }
        )
      }
    }

    // Stopped while the host worked: nothing is queued for it.
    if (this.store.getChain(chainId)?.status !== 'landing') return
    const landing = this.landingRecord(chain, work, { baseSha, tip, checks, merged })
    this.store.updateChain(chainId, { landing, waitReason: null })
    this.notify('chains')
    this.queueLandRun(this.store.getChain(chainId)!, work)
  }

  /** The landing's PR, written from the store, the board and the handoffs with no model. */
  private landingRecord(
    chain: Chain,
    work: RunScope,
    at: { baseSha: string; tip: string; checks?: StepChecks; merged?: boolean }
  ): ChainLanding {
    const root = work.access.projectRoot!
    const ownership = this.store.getOwnership(chain.ownershipId)
    const tag = ownership?.workstream ?? ''
    const cardOf = (id: string): KanbanCard | null => this.deps.readCard(root, id)
    const refOf = (id: string, c: KanbanCard | null): string =>
      c ? (c.workstreamId ?? `"${c.title}"`) : id
    const handoffs = this.store
      .listNotes(work.access.id, { chainId: chain.id })
      .filter((n) => n.handoff && n.chainId === chain.id)
    const merged = chain.steps.filter((s) => s.outcome === 'merged')
    const input: LandPrInput = {
      workstream: { tag, name: this.deps.readWorkstream(root, tag)?.name ?? tag },
      base: chain.base.branch,
      phaseBranch: chain.phaseBranch,
      merged: merged.map((s) => {
        const c = cardOf(s.taskId)
        const handoff = handoffs.findLast((n) => n.taskId === s.taskId)?.body
        return {
          ref: refOf(s.taskId, c),
          title: c?.title ?? s.taskId,
          sha: s.mergedSha ?? '',
          ...(handoff && { handoff })
        }
      }),
      skipped: chain.steps
        .filter((s) => s.outcome === 'skipped')
        .map((s) => {
          const c = cardOf(s.taskId)
          return { ref: refOf(s.taskId, c), title: c?.title ?? s.taskId, reason: s.reason ?? '' }
        }),
      humanOnly: (() => {
        const select = ownership && this.selectInput(ownership, work, chain)
        return (select ? humanOnlyCards(select) : []).map((c) => ({
          ref: refOf(c.taskId, c),
          title: c.title
        }))
      })(),
      commands: this.hasHostChecks(work) ? work.access.checks : [],
      ...((at.checks ?? merged.at(-1)?.checks) && { checks: at.checks ?? merged.at(-1)!.checks }),
      ...(at.merged && { baseMerge: { sha: at.tip } })
    }
    return {
      baseSha: at.baseSha,
      tip: at.tip,
      ...(at.checks && { checks: at.checks }),
      title: landTitle(input),
      body: landBody(input),
      summary: landSummary(input),
      runIds: []
    }
  }

  /**
   * Queue the land run (§4.6 step 3): a short goal run with no card, on the
   * phase branch, routed at the cheapest tier that fits. It asks to push and
   * to open the PR, one approval each (D13); nothing else in a chain goes out.
   */
  private queueLandRun(chain: Chain, work: RunScope): void {
    const landing = chain.landing!
    const run = this.newRun(runIds(work), 'goal', null, {
      chain: { chainId: chain.id },
      land: true,
      branch: chain.phaseBranch,
      base: landing.baseSha
    })
    this.store.insertRun(run)
    this.store.updateChain(chain.id, {
      landing: { ...landing, runIds: [...landing.runIds, run.id] },
      waitReason: null
    })
    this.notify('runs')
    this.notify('chains')
    void this.pump()
  }

  /**
   * A land run ended (§4.6 step 4): an open or merged PR on the phase branch
   * lands the chain. A run that finished, or that you discarded, without
   * one parks the chain; one that stopped short waits for you in the inbox.
   */
  private async settleLanding(chainId: string, runId: string, seen: string): Promise<void> {
    const chain = this.store.getChain(chainId)!
    const root = this.store.getOwnership(chain.ownershipId)?.projectRoot
    const pr =
      root && this.deps.findPullRequest
        ? await this.deps.findPullRequest(root, chain.phaseBranch)
        : null
    const current = this.store.getChain(chainId)
    const run = this.store.getRun(runId)
    if (this.stopped || current?.status !== 'landing' || !run) return
    this.landSeen.set(chainId, seen)
    if (pr && pr.state !== 'CLOSED') return this.markLanded(current, pr)
    const rec = run.recovery
    if (run.state === 'done' || rec?.resolution) {
      const how = rec?.resolution
        ? `The land run was ${LEFT_WORDS[rec.resolution] ?? rec.resolution}`
        : 'The land run finished without opening a PR'
      const said = rec?.resolution ? '' : (run.summary?.trim().split('\n')[0] ?? '')
      const work = this.store.getScope(run.accessId, run.directiveId)!
      return this.landingFailed(chainId, work, null, {
        kind: 'no-pr',
        output: said ? `${how}: ${said}` : `${how}.`
      })
    }
    const why = rec?.stopReason ? `: ${rec.stopReason}` : ''
    this.holdChain(
      current,
      `The land run ${run.state === 'waiting-approval' ? 'has no approval left to wait on' : `is ${run.state}`}` +
        `${why}. Resume or discard it in the inbox`
    )
  }

  /** The PR opened (§4.6 step 4): the chain is landed, and the next-landing gate takes over. */
  private markLanded(chain: Chain, pr: RunPullRequest): void {
    const landing = chain.landing!
    this.store.updateChain(chain.id, {
      status: 'landed',
      landedAt: this.now(),
      waitReason: null,
      landing: { ...landing, pr: { number: pr.number, url: pr.url } }
    })
    this.landSeen.delete(chain.id)
    this.notify('chains')
    this.notify('inbox')
    const workstream = this.store.getOwnership(chain.ownershipId)?.workstream
    this.alert({
      kind: 'report',
      title: `${this.displayName()} opened the ${workstream ? `${workstream} ` : ''}PR`,
      body: `#${pr.number} ${landing.title} is ready for your review.`,
      itemId: `episode:${chain.id}`
    })
    void this.advanceChains()
  }

  /**
   * Landing failed (a conflict, new check failures, no PR): kept on the
   * landing, then handed to the same hook as a step's spent retries, which
   * the coordinator (WS31-48) takes over.
   */
  private landingFailed(
    chainId: string,
    work: RunScope,
    at: { baseSha: string; tip: string; checks?: StepChecks } | null,
    failure: ChainLandingFailure
  ): void {
    const chain = this.store.getChain(chainId)!
    if (chain.status !== 'landing') return
    const clipped =
      failure.output.length > CHAIN_FAILURE_OUTPUT_MAX
        ? { ...failure, output: `${failure.output.slice(0, CHAIN_FAILURE_OUTPUT_MAX)}\n…` }
        : failure
    const landing = at ? this.landingRecord(chain, work, at) : chain.landing!
    this.store.updateChain(chainId, { landing: { ...landing, failure: clipped } })
    this.retriesExhausted(this.store.getChain(chainId)!, { landing: clipped })
  }

  /**
   * The inbox's Retry on a chain that parked while landing: land again from
   * the base merge, with a fresh PR body. Commit a conflict's resolution on the
   * phase branch first; its checks run again.
   */
  retryLanding(chainId: string): Chain {
    const chain = this.chainOrThrow(chainId)
    if (chain.status !== 'parked' || !chain.landing?.failure) {
      throw new Error(`This chain is ${chain.status}, not parked while landing.`)
    }
    this.store.updateChain(chainId, { status: 'landing', waitReason: null, landing: null })
    this.landSeen.delete(chainId)
    this.notify('chains')
    this.notify('inbox')
    this.advanceChain(this.store.getChain(chainId)!)
    return this.store.getChain(chainId)!
  }

  /** A landing (`episode`) inbox item with what only the board knows: the merged cards not yet Done. */
  describeLandingItem(item: Extract<InboxItem, { kind: 'episode' }>): InboxItem | null {
    const cards = item.chain.steps
      .filter((s) => s.outcome === 'merged')
      .flatMap((s) => {
        const c = this.deps.readCard(item.projectRoot, s.taskId)
        return c && c.status !== 'done'
          ? [{ taskId: s.taskId, ref: c.workstreamId ?? `"${c.title}"`, title: c.title }]
          : []
      })
    // A landed chain with every card Done and no gate to explain has nothing left to say.
    if (item.chain.status === 'landed' && !cards.length && !item.chain.waitReason) return null
    return {
      ...item,
      cards,
      actions: cards.length ? item.actions : item.actions.filter((a) => a !== 'mark-done')
    }
  }

  /**
   * What a pending step's latest run came to, recorded on the step. A done
   * run is verified and merged by the host (`verifyStep`), which advances the
   * chain itself when it ends.
   */
  private settleStep(
    chain: Chain,
    step: ChainStep,
    work: RunScope | null | undefined
  ):
    | { kind: 'in-flight' | 'next' }
    | { kind: 'wait'; reason: string }
    | { kind: 'failed'; retry: boolean }
    | { kind: 'restart-dirty' } {
    const runId = step.runIds.at(-1)
    const run = runId ? this.store.getRun(runId) : null
    if (run && (run.state === 'queued' || run.state === 'running' || this.active.has(run.id))) {
      return { kind: 'in-flight' }
    }
    const rec = run?.recovery
    if (rec?.resolution === 'resumed' && rec.resumedBy) {
      // `resume` attaches its run to the step; this covers one made before it could.
      if (!step.runIds.includes(rec.resumedBy)) {
        this.store.updateChainStep(chain.id, step.taskId, {
          runIds: [...step.runIds, rec.resumedBy]
        })
      }
      return { kind: 'in-flight' }
    }
    const ended = { endedAt: this.now() }
    const name = this.cardName(chain, step.taskId)
    if (run?.state === 'waiting-approval' && !rec?.resolution) {
      return { kind: 'wait', reason: `${name} waits for your approval` }
    }
    if (run?.state === 'done' && !rec?.resolution && rec?.blocked) {
      const blocked = { kind: 'blocked' as const, output: rec.blocked }
      this.recordFailure(chain.id, step.taskId, `ended blocked: ${clip(rec.blocked)}`, blocked)
      return { kind: 'failed', retry: true }
    }
    if (run?.state === 'done' && !rec?.resolution && work?.access.projectRoot && rec?.branch) {
      const root = work.access.projectRoot
      const hold = this.startHostJob(chain, root, `verify ${name}`, () =>
        this.verifyStep(chain.id, work, run)
      )
      return hold ? { kind: 'wait', reason: hold } : { kind: 'in-flight' }
    }
    if (rec?.resolution) {
      // You unassigned, discarded or took over the step's run: the chain leaves the card.
      this.store.updateChainStep(chain.id, step.taskId, {
        outcome: 'skipped',
        reason: leftReason(rec),
        ...ended
      })
      return { kind: 'next' }
    }
    if (run?.state === 'interrupted' && rec?.stopReason === RESTART_REASON) {
      // D20: a clean tree retries on its own; uncommitted work waits for you.
      const dirty = rec.dirtyFiles ?? []
      if (dirty.length) {
        const reason = `Kleron stopped while ${name} had uncommitted changes`
        this.recordFailure(chain.id, step.taskId, reason, {
          kind: 'restart',
          output: restartDirtyOutput(dirty)
        })
        return { kind: 'restart-dirty' }
      }
      this.recordFailure(chain.id, step.taskId, 'interrupted: Kleron restarted mid-step', {
        kind: 'restart',
        output: RESTART_CLEAN_OUTPUT
      })
      return { kind: 'failed', retry: true }
    }
    const reason = `${run ? run.state : 'lost its run'}: ${rec?.stopReason ?? 'no reason given'}`
    this.recordFailure(chain.id, step.taskId, reason, { kind: 'run', output: reason })
    // A parked run waits on something a fresh attempt can't change: a login, another instance.
    return { kind: 'failed', retry: !!run && run.state !== 'parked' }
  }

  /** Record a step's failure: the outcome, why, and the clipped evidence its retry gets. */
  private recordFailure(
    chainId: string,
    taskId: string,
    reason: string,
    failure: ChainFailure
  ): void {
    const output =
      failure.output.length > CHAIN_FAILURE_OUTPUT_MAX
        ? `${failure.output.slice(0, CHAIN_FAILURE_OUTPUT_MAX)}\n…`
        : failure.output
    this.store.updateChainStep(chainId, taskId, {
      outcome: 'failed',
      reason,
      failure: { kind: failure.kind, output },
      endedAt: this.now()
    })
  }

  /**
   * A step failed (§4.7): one fresh attempt on its branch while it has
   * retries left (`familiar.chain.retries`), told why the last one failed;
   * else the failure is the coordinator's to decide (`retriesExhausted`).
   */
  private retryOrPark(chain: Chain, retry: boolean): void {
    // Released mid-step: the scheduler stops the chain instead.
    if (this.store.getOwnership(chain.ownershipId)?.status !== 'active') {
      return this.notify('chains')
    }
    const step = chain.steps.at(-1)!
    const prior = this.store.getRun(step.runIds.at(-1) ?? '')
    const limit = Math.max(0, Math.floor(this.deps.settings()['familiar.chain.retries'] ?? 0))
    if (retry && prior && (step.retries ?? 0) < limit) {
      try {
        this.retryRun(chain, step, prior)
        return
      } catch (err) {
        console.warn('[familiar] could not retry the chain step:', err)
      }
    }
    this.retriesExhausted(chain, { step })
  }

  /**
   * The one place a failed step with no retry left, or a landing conflict or
   * failed recheck, goes (§4.7). A chain coordinator turn decides while the
   * chain has turns left (`familiar.chain.maxCoordinatorTurns`); otherwise
   * the chain parks for you.
   */
  private retriesExhausted(chain: Chain, cause: ChainException): void {
    if (!this.coordinate(chain, cause)) this.parkOn(chain, cause)
  }

  /**
   * Park the chain on its exception, with an inbox item and a `blocked`
   * notice (D21). `why` (the coordinator's reason, or that it made no
   * decision) follows the failure in the reason.
   */
  private parkOn(chain: Chain, cause: ChainException, why?: string): void {
    const workstream = this.store.getOwnership(chain.ownershipId)?.workstream
    const title = `${this.displayName()} parked ${workstream ? `the ${workstream} chain` : 'a chain'}`
    const and = why ? `. ${why}` : ''
    const push = this.chainPush(chain)
    if ('landing' in cause) {
      const reason = `${landingReason(chain, cause.landing)}${and}`
      this.parkChain(chain, reason)
      this.alert({ kind: 'blocked', title, body: reason, itemId: `episode:${chain.id}`, ...push })
      return
    }
    const { step } = cause
    const name = this.cardName(chain, step.taskId)
    this.parkChain(chain, `${name} ${step.reason ?? 'failed'}${and}`)
    // A parked run has already said why it's blocked.
    if (this.store.getRun(step.runIds.at(-1) ?? '')?.state === 'parked') return
    const tries = (step.retries ?? 0) + 1
    this.alert({
      kind: 'blocked',
      title,
      body: `${name} failed${tries > 1 ? ` ${tries} times` : ''}: ${step.reason ?? 'no reason given'}${and}`,
      itemId: `chain:${chain.id}`,
      ...push
    })
  }

  /**
   * Kleron stopped while a step had uncommitted changes (D20): park for you,
   * with no retry and no coordinator turn, since only you know whether the
   * half-done work is worth keeping.
   */
  private parkOnRestart(chain: Chain): void {
    const step = chain.steps.at(-1)!
    const reason = step.reason ?? `Kleron stopped while ${this.cardName(chain, step.taskId)} ran`
    this.parkChain(chain, reason)
    const workstream = this.store.getOwnership(chain.ownershipId)?.workstream
    this.alert({
      kind: 'blocked',
      title: `${this.displayName()} parked ${workstream ? `the ${workstream} chain` : 'a chain'}`,
      body: `${reason}. Retry it with them, or discard them and retry.`,
      itemId: `chain:${chain.id}`,
      ...this.chainPush(chain)
    })
  }

  /** A parked chain's push fields: the `parked` event, under its ownership's access. */
  private chainPush(chain: Chain): Pick<FamiliarNotice, 'push' | 'accessId'> {
    const accessId = this.store.getOwnership(chain.ownershipId)?.accessId
    return { push: 'parked', ...(accessId && { accessId }) }
  }

  // ── Chain coordinator (spec-familiar-chains CH7, §4.7) ───────────────────────

  /**
   * Queue a coordinator turn on a chain's exception, instead of parking: a
   * supervisor run with source `chain` on the directive's agent (S9), one per
   * exception, at most `familiar.chain.maxCoordinatorTurns` per chain. The
   * chain waits on it; its decision applies once the turn ends
   * (`settleCoordination`). False when it can't have one: no turns left, a
   * land run that opened no PR, or a parked run, which waits on something no
   * decision changes (a login, another instance).
   */
  private coordinate(chain: Chain, cause: ChainException): boolean {
    const max = Math.max(
      0,
      Math.floor(this.deps.settings()['familiar.chain.maxCoordinatorTurns'] ?? 0)
    )
    if (chain.coordinatorTurns >= max) return false
    if ('landing' in cause && cause.landing.kind === 'no-pr') return false
    if ('step' in cause && this.store.getRun(cause.step.runIds.at(-1) ?? '')?.state === 'parked') {
      return false
    }
    const ownership = this.store.getOwnership(chain.ownershipId)
    const work = ownership && this.store.getScope(ownership.accessId, ownership.directiveId)
    if (ownership?.status !== 'active' || !work?.access.projectRoot) return false
    const coordinate: ChainCoordinate =
      'step' in cause
        ? { chainId: chain.id, cause: 'step', taskId: cause.step.taskId }
        : { chainId: chain.id, cause: 'landing' }
    const failure = oneLine(
      'step' in cause
        ? `${this.cardName(chain, cause.step.taskId)} ${cause.step.reason ?? 'failed'}`
        : landingReason(chain, cause.landing),
      300
    )
    const run = this.newRun(runIds(work), 'steer', null, {
      supervise: {
        text: `Decide what the ${ownership.workstream} chain does next: ${failure}`,
        source: 'chain',
        coordinate
      }
    })
    this.store.insertRun(run)
    const { chainId: _chainId, ...on } = coordinate
    void _chainId
    const entry: ChainCoordination = { runId: run.id, ...on, failure, startedAt: this.now() }
    this.store.updateChain(chain.id, {
      // A landing chain keeps landing: the exception is its landing's.
      status: chain.status === 'landing' ? 'landing' : 'waiting',
      waitReason: `${failure}. ${this.displayName()}'s coordinator is deciding what's next`,
      coordinatorTurns: chain.coordinatorTurns + 1,
      coordination: [...(chain.coordination ?? []), entry]
    })
    this.store.appendRunEvent(
      run.id,
      { type: 'familiar:coordinate', chainId: chain.id, cause: coordinate.cause, failure },
      this.now()
    )
    this.notify('runs')
    this.notify('chains')
    void this.pump()
    return true
  }

  /** The coordinator turn a chain waits on: its latest one, until the host applied it. */
  private pendingCoordination(chain: Chain): ChainCoordination | null {
    const entry = chain.coordination?.at(-1)
    return entry && !entry.endedAt ? entry : null
  }

  /**
   * A chain's coordinator turn ended (or was cut off): apply its decision, or
   * park the chain on the exception when it made none. A chain stopped or
   * released meanwhile only closes the line. Every outcome leaves a line on
   * the chain view and the audit log.
   */
  private settleCoordination(chain: Chain, entry: ChainCoordination): void {
    const run = this.store.getRun(entry.runId)
    const ownership = this.store.getOwnership(chain.ownershipId)
    const cause = this.exceptionOf(chain, entry)
    const decision = entry.decision
    let outcome: string
    let result: AuditResult = 'ok'
    const close = (): void => {
      this.closeCoordination(chain.id, entry.runId, outcome)
      this.audit({
        action: 'chain-coordinate',
        tool: `familiar:chain_${decision?.tool ?? 'none'}`,
        payloadHash: payloadHash(stableJson(decision ?? null)),
        approvalId: null,
        runId: entry.runId,
        result,
        detail: outcome
      })
    }
    const live = chain.status === 'waiting' || chain.status === 'landing'
    if (!live || ownership?.status !== 'active' || !cause) {
      outcome = `Not applied: the chain is ${ownership?.status === 'active' ? chain.status : 'released'}`
      result = 'denied'
      close()
      if (live) this.advanceChain(this.store.getChain(chain.id)!)
      return
    }
    if (!decision) {
      const why = run?.state === 'done' ? undefined : run?.recovery?.stopReason
      outcome = `Made no decision${why ? ` (${oneLine(why, 120)})` : ''}, so the chain parked`
      result = 'denied'
      close()
      const said = `${this.displayName()}'s coordinator made no decision`
      this.parkOn(this.store.getChain(chain.id)!, cause, said)
      return
    }
    // Closed first: applying it advances the chain, which must not find it pending again.
    outcome = decisionOutcome(decision, entry.taskId ? this.cardName(chain, entry.taskId) : '')
    this.closeCoordination(chain.id, entry.runId, outcome)
    try {
      this.applyDecision(chain, cause, decision)
    } catch (err) {
      // surfaced: recorded as the coordination outcome and the chain parks on it
      outcome = `Couldn't ${decision.tool}: ${errorText(err)}`
      result = 'failed'
      close()
      this.parkOn(this.store.getChain(chain.id)!, cause, outcome)
      return
    }
    close()
  }

  /** Apply a coordinator's decision through the paths the inbox uses. Throws when it can't. */
  private applyDecision(
    chain: Chain,
    cause: ChainException,
    decision: ChainCoordinatorDecision
  ): void {
    if (decision.tool === 'park') {
      this.parkOn(chain, cause, `${this.displayName()}'s coordinator parked it: ${decision.reason}`)
      return
    }
    if (decision.tool === 'resolve') {
      // Land again from the base merge: the phase branch holds the fix, and the checks re-run.
      this.store.updateChain(chain.id, { status: 'landing', waitReason: null, landing: null })
      this.landSeen.delete(chain.id)
      this.notify('chains')
      this.notify('inbox')
      this.advanceChain(this.store.getChain(chain.id)!)
      return
    }
    if (!('step' in cause)) throw new Error(`a ${decision.tool} is for a failed card, not landing`)
    const { step } = cause
    const name = this.cardName(chain, step.taskId)
    const prior = this.store.getRun(step.runIds.at(-1) ?? '')
    if (!prior) throw new Error(`${name} has no run to go on from`)
    if (decision.tool === 'skip') {
      this.skipFailedStep(chain, step, prior, `skipped by the coordinator: ${decision.reason}`)
      return
    }
    if (decision.tool === 'rescope') {
      const root = this.store.getOwnership(chain.ownershipId)!.projectRoot
      const card = this.deps.readCard(root, step.taskId)
      if (!card || !this.deps.updateCardBody)
        throw new Error(`the board can't take a note on ${name}`)
      const day = new Date(this.now()).toISOString().slice(0, 10)
      this.deps.updateCardBody(root, step.taskId, withChainNote(card.body, decision.note, day))
      this.audit({
        action: 'pm-write',
        tool: 'familiar:chain_rescope',
        payloadHash: payloadHash(decision.note),
        approvalId: null,
        runId: chain.coordination?.at(-1)?.runId ?? null,
        result: 'ok',
        detail: `Chain note on ${name}`
      })
      this.retryRun(chain, step, prior, {
        guidance: 'The card now ends with a "Chain note" section that narrows it. Follow it.'
      })
      return
    }
    this.retryRun(chain, step, prior, { guidance: decision.guidance })
  }

  /** The exception a coordinator turn was called for, as the chain holds it now; null when it's gone. */
  private exceptionOf(chain: Chain, entry: ChainCoordination): ChainException | null {
    if (entry.cause === 'landing') {
      const failure = chain.landing?.failure
      return failure ? { landing: failure } : null
    }
    const step = chain.steps.at(-1)
    return step && step.taskId === entry.taskId && step.outcome === 'failed' ? { step } : null
  }

  private closeCoordination(chainId: string, runId: string, outcome: string): void {
    const chain = this.store.getChain(chainId)
    if (!chain?.coordination) return
    const coordination = chain.coordination.map((c) =>
      c.runId === runId ? { ...c, endedAt: this.now(), outcome } : c
    )
    this.store.updateChain(chainId, { coordination })
    this.notify('chains')
  }

  /**
   * Take back a stopped chain's coordinator turn: a queued one never starts
   * and its line closes; a live one is cancelled, and its decision isn't
   * applied once it ends.
   */
  private withdrawCoordinator(chain: Chain): void {
    const entry = this.pendingCoordination(chain)
    const run = entry && this.store.getRun(entry.runId)
    if (!entry || !run) return
    const live = this.active.get(run.id)
    if (live) {
      live.stopReason = 'Its chain was stopped'
      live.abort.abort()
      return
    }
    if (run.state === 'queued') {
      this.store.updateRun(run.id, {
        state: 'failed',
        finishedAt: this.now(),
        recovery: { ...run.recovery, stage: 'queued', stopReason: 'Its chain was stopped' }
      })
      this.notify('runs')
    }
    this.closeCoordination(chain.id, run.id, 'Not applied: the chain was stopped')
  }

  /**
   * A coordinator turn's decision (`kleron_familiar_chain_*`): checked against
   * the chain now, recorded on its line, and applied once the turn ends. One
   * per turn, on its own exception only.
   */
  async chainDecide(conversationId: string, input: ChainCoordinatorDecision): Promise<string> {
    let decision = input
    const a = this.activeFor(conversationId)
    const coordinate = a.coordinate
    if (!coordinate) throw new Error('Only a chain coordinator turn can decide for a chain.')
    const chain = this.store.getChain(coordinate.chainId)
    const entry = chain?.coordination?.find((c) => c.runId === a.run.id)
    if (!chain || !entry || entry.endedAt) throw new Error('This chain has nothing left to decide.')
    if (entry.decision) {
      throw new Error(
        `You already decided (${entry.decision.tool}). One decision per turn: finish now.`
      )
    }
    if (chain.status !== 'waiting' && chain.status !== 'landing') {
      throw new Error(`The chain is ${chain.status} now, so nothing applies. Finish now.`)
    }
    const cause = this.exceptionOf(chain, entry)
    if (!cause) throw new Error('The failure you were called for is gone. Finish now.')
    if (decision.tool === 'resolve') {
      if (!('landing' in cause) || cause.landing.kind === 'no-pr') {
        throw new Error('Resolve is for a landing conflict or failed recheck only.')
      }
      await this.checkResolved(a, chain, cause.landing)
    } else if (decision.tool !== 'park') {
      if (!('step' in cause)) {
        throw new Error(`Landing failed, not a card: resolve it on the phase branch, or park.`)
      }
      const { step } = cause
      const name = this.cardName(chain, step.taskId)
      if (decision.taskId !== step.taskId && decision.taskId !== name) {
        throw new Error(`Only ${name} (${step.taskId}) failed. Decide about that card.`)
      }
      decision = { ...decision, taskId: step.taskId }
      if (decision.tool === 'skip') {
        const dependents = this.dependentsOf(chain, step.taskId)
        if (dependents.length) {
          throw new Error(
            `${dependents.join(', ')} ${dependents.length === 1 ? 'depends' : 'depend'} on ` +
              `${name}, so the chain can't go on without it. Retry, rescope or park instead.`
          )
        }
      }
      if (decision.tool === 'rescope' && !this.deps.updateCardBody) {
        throw new Error("The board can't take a Chain note in this build. Retry or park instead.")
      }
    }
    const coordination = chain.coordination!.map((c) =>
      c.runId === a.run.id ? { ...c, decision } : c
    )
    this.store.updateChain(chain.id, { coordination })
    this.notify('chains')
    const summary = decisionOutcome(decision, this.cardName(chain, entry.taskId ?? ''))
    this.noteAction(a, { tool: `chain_${decision.tool}`, summary })
    return `Recorded: ${summary}. The host applies it when this turn ends. Finish now with one or two lines on why.`
  }

  /** Resolve's check: the worktree is clean, and the phase branch holds the base or a fix. */
  private async checkResolved(
    a: ActiveRun,
    chain: Chain,
    failure: ChainLandingFailure
  ): Promise<void> {
    const git = this.deps.git
    const landing = chain.landing!
    const root = a.work.access.projectRoot!
    const state = a.worktree ? await git.inspect(a.worktree, landing.baseSha) : null
    if (state?.dirtyFiles.length) {
      throw new Error(
        `The worktree has uncommitted changes (${state.dirtyFiles.slice(0, 5).join(', ')}). ` +
          'Finish the merge and commit, then call resolve again.'
      )
    }
    const tip = await git.branchTip(root, chain.phaseBranch)
    if (!tip) throw new Error(`The phase branch ${chain.phaseBranch} is gone. Park instead.`)
    if (failure.kind === 'conflict' && !(await git.isAncestor(root, landing.baseSha, tip))) {
      throw new Error(
        `${chain.phaseBranch} doesn't contain ${landing.baseSha.slice(0, 7)} yet. Merge it, ` +
          'resolve the conflicts and commit, then call resolve again.'
      )
    }
    if (failure.kind === 'checks' && tip === landing.tip) {
      throw new Error(
        `${chain.phaseBranch} is unchanged since the checks failed. Commit a fix, then call ` +
          'resolve again.'
      )
    }
  }

  /** A failed step's next attempt: a fresh `resume` session on its branch, with the failure. */
  private retryRun(
    chain: Chain,
    step: ChainStep,
    prior: Run,
    words: { note?: string; guidance?: string } = {}
  ): Run {
    const failure = step.failure ?? {
      kind: 'run',
      output: step.reason ?? 'No reason was recorded.'
    }
    const { note, guidance } = words
    const run = this.resume(prior.id, {
      retry: { ...failure, ...(note && { note }), ...(guidance && { guidance }) }
    })
    // The card it moved to Blocked is in progress again.
    const root = this.store.getOwnership(chain.ownershipId)?.projectRoot
    if (failure.kind === 'blocked' && root) this.moveCard(root, step.taskId, 'in-progress')
    return run
  }

  /**
   * The inbox's Retry on a parked chain: one more fresh attempt at the card
   * it parked on, with your note in the prompt. Retries left or not.
   */
  retryStep(chainId: string, note?: string): Run {
    const { chain, step, run } = this.parkedStep(chainId)
    const said = note?.trim()
    return this.retryRun(chain, step, run, said ? { note: said } : {})
  }

  /**
   * The inbox's Discard changes and retry on a chain Kleron's restart parked
   * with uncommitted changes (D20): reset them, keeping the branch's commits,
   * then retry as Retry does.
   */
  async discardAndRetryStep(chainId: string, note?: string): Promise<Run> {
    const { step, run } = this.parkedStep(chainId)
    const branch = run.recovery?.branch
    if (step.failure?.kind !== 'restart' || !run.recovery?.dirtyFiles?.length) {
      throw new Error('This card has no uncommitted changes from a restart. Retry it instead.')
    }
    if (!run.worktree || !branch) throw new Error("This card's run has no worktree to reset.")
    await this.deps.git.resetChanges(run.worktree, branch)
    this.store.updateRun(run.id, { recovery: { ...run.recovery, dirtyFiles: [] } })
    this.store.updateChainStep(chainId, step.taskId, {
      failure: { kind: 'restart', output: RESTART_DISCARDED_OUTPUT }
    })
    return this.retryStep(chainId, note)
  }

  /**
   * The inbox's Skip card on a parked chain: the chain goes on without the
   * card, which stays in its column with its branch, free for you or a chat.
   * Refused while a card left in the chain depends on it.
   */
  skipStep(chainId: string): Chain {
    const { chain, step, run } = this.parkedStep(chainId)
    return this.skipFailedStep(chain, step, run, 'skipped by you')
  }

  /**
   * Leave a failed step's card out of the chain (Skip card, or a coordinator's
   * skip) and go on. Refused while a card left in the chain depends on it.
   */
  private skipFailedStep(chain: Chain, step: ChainStep, run: Run, reason: string): Chain {
    const name = this.cardName(chain, step.taskId)
    const dependents = this.dependentsOf(chain, step.taskId)
    if (dependents.length) {
      throw new Error(
        `${dependents.join(', ')} ${dependents.length === 1 ? 'depends' : 'depend'} on ${name}, ` +
          "so the chain can't go on without it. Retry it, continue it in chat, or stop the chain."
      )
    }
    this.store.updateChainStep(chain.id, step.taskId, { outcome: 'skipped', reason })
    if (!run.recovery?.resolution) {
      this.store.updateRun(run.id, { recovery: { ...run.recovery, resolution: 'skipped' } })
    }
    for (const approval of this.store.listApprovals({ runId: run.id, status: 'pending' })) {
      this.settle(approval, 'expired')
    }
    const root = this.store.getOwnership(chain.ownershipId)?.projectRoot
    if (
      root &&
      isFamiliarConversationId(this.deps.bindings.get(root, step.taskId)?.conversationId)
    ) {
      try {
        this.deps.bindings.unbind(root, step.taskId)
      } catch (err) {
        console.warn('[familiar] could not unbind the skipped card:', err)
      }
    }
    this.store.updateChain(chain.id, { status: 'running', waitReason: null })
    this.notify('runs')
    this.notify('inbox')
    this.notify('chains')
    this.advanceChain(this.store.getChain(chain.id)!)
    return this.store.getChain(chain.id)!
  }

  /** A `chain` inbox item with what only the board knows: its card, and the cards waiting on it. */
  describeChainItem(item: Extract<InboxItem, { kind: 'chain' }>): InboxItem {
    const root = this.store.getOwnership(item.chain.ownershipId)?.projectRoot
    const card = root ? this.deps.readCard(root, item.step.taskId) : null
    return {
      ...item,
      card: card ? { ref: card.workstreamId ?? card.taskId, title: card.title } : null,
      dependents: this.dependentsOf(item.chain, item.step.taskId)
    }
  }

  /**
   * What a chain's feed card needs beyond its record (spec-familiar-chains
   * §4.8): its landing, how far through its cards it is, and how the board
   * and its handoff notes name each step. Null when its ownership is gone.
   */
  describeChainCard(chain: Chain): ChainCardSource | null {
    const ownership = this.store.getOwnership(chain.ownershipId)
    if (!ownership) return null
    const live = chain.status !== 'landed' && chain.status !== 'stopped'
    // The plan counts the step in flight as merged, so what it lists comes after it.
    let pending = 0
    const [latest] = this.store.listChains({ ownershipId: ownership.id, limit: 1 })
    if (live && latest?.id === chain.id) {
      try {
        pending = this.planChain({ ownershipId: ownership.id }).order.length
      } catch {
        // the plan may not resolve right now (a card moved or gone): the feed card shows none pending
        pending = 0
      }
    }
    const last = chain.steps.at(-1)
    const current =
      live && (last?.outcome === 'pending' || last?.outcome === 'failed') ? last : null
    const card = current && this.deps.readCard(ownership.projectRoot, current.taskId)
    const handoffs = this.store
      .listNotes(ownership.accessId, { chainId: chain.id })
      .filter((n) => n.handoff)
    return {
      accessId: ownership.accessId,
      feed: {
        chain,
        workstream: ownership.workstream,
        ...(ownership.capUsd && { capUsd: ownership.capUsd }),
        merged: chain.steps.filter((s) => s.outcome === 'merged').length,
        total: chain.steps.filter((s) => s.outcome !== 'skipped').length + pending,
        current: current && {
          taskId: current.taskId,
          ...(card?.workstreamId && { ref: card.workstreamId }),
          title: card?.title ?? current.taskId
        }
      },
      events: {
        cardName: (taskId) => this.cardName(chain, taskId),
        getRun: (id) => this.store.getRun(id),
        handoff: (taskId) => handoffs.findLast((n) => n.taskId === taskId)?.body ?? null
      }
    }
  }

  /** The failed step a parked chain waits on, and its latest run, for the inbox's actions. */
  private parkedStep(chainId: string): { chain: Chain; step: ChainStep; run: Run } {
    const chain = this.chainOrThrow(chainId)
    const step = chain.steps.at(-1)
    const run = step && this.store.getRun(step.runIds.at(-1) ?? '')
    if (chain.status !== 'parked' || step?.outcome !== 'failed' || !run) {
      throw new Error(`This chain is ${chain.status}, not parked on a failed card.`)
    }
    return { chain, step, run }
  }

  /** Cards left in the chain that depend on `taskId`, by ref. */
  private dependentsOf(chain: Chain, taskId: string): string[] {
    const ownership = this.store.getOwnership(chain.ownershipId)
    const work = ownership && this.store.getScope(ownership.accessId, ownership.directiveId)
    const input = ownership && work?.access.projectRoot && this.selectInput(ownership, work, chain)
    return input ? chainDependents(input, taskId) : []
  }

  /**
   * A step's run you discarded or continued in chat after its step failed:
   * the chain leaves the card (skipped, with why), and goes on if the failure
   * parked it. The scheduler treats the card as external from then on.
   */
  private leaveChain(run: Run): void {
    const chain = this.stepChain(run)
    const step = chain?.steps.findLast((s) => s.runIds.includes(run.id))
    const rec = this.store.getRun(run.id)?.recovery
    if (chain && step?.outcome === 'failed' && step.runIds.at(-1) === run.id && rec) {
      this.store.updateChainStep(chain.id, step.taskId, {
        outcome: 'skipped',
        reason: leftReason(rec)
      })
      if (chain.status === 'parked') {
        this.store.updateChain(chain.id, { status: 'running', waitReason: null })
      }
      this.notify('chains')
    }
    this.chainRunSettled(run)
  }

  // ── Host work: checks and the phase branch (spec-familiar-chains CH4, CH6) ──

  private hasHostChecks(work: RunScope): boolean {
    return !!this.deps.runChecks && work.access.checks.length > 0
  }

  /** The access's checks the chain's baseline has no result for. */
  private missingBaseline(chain: Chain, work: RunScope): string[] {
    if (!this.hasHostChecks(work)) return []
    return work.access.checks.filter((c) => !chain.baseline?.results.some((r) => r.command === c))
  }

  /**
   * Run host work for a chain off the scheduler's path: the checks baseline,
   * or a step's verify and merge. It holds the project's writer lease, so no
   * run moves the worktree under it, and advances the chain when it ends.
   * Returns why it can't start yet; `what` names the work in those reasons.
   */
  private startHostJob(
    chain: Chain,
    root: string,
    what: string,
    work: () => Promise<void>
  ): string | null {
    if (this.leases.has(root)) return `Waiting for the project writer lease to ${what}`
    if (this.chatHoldsWorktree(root)) return CHAT_HOLDS_REASON
    const lease = `chain:${chain.id}`
    this.leases.set(root, lease)
    let failed = false
    const job = work()
      .catch((err) => {
        // surfaced: the chain is held with this as its wait reason
        failed = true
        const current = this.store.getChain(chain.id)
        if (current && !this.stopped) this.holdChain(current, `Couldn't ${what}: ${errorText(err)}`)
      })
      .finally(() => {
        if (this.leases.get(root) === lease) this.leases.delete(root)
        this.checking.delete(chain.id)
        this.running.delete(job)
        if (this.stopped) return
        // A failure waits for the minute re-check rather than retrying at once.
        const current = this.store.getChain(chain.id)
        if (current && !failed) this.advanceChain(current)
        void this.pump()
      })
    this.checking.set(chain.id, job)
    this.running.add(job)
    return null
  }

  /** Take the baseline on the chain's base for any check it lacks (CH6). */
  private async takeBaseline(chainId: string, work: RunScope, worktree: string): Promise<void> {
    const chain = this.store.getChain(chainId)!
    const missing = this.missingBaseline(chain, work)
    if (!missing.length) return
    await this.deps.git.detach(worktree, chain.base.sha)
    const results = await this.execChecks(worktree, missing)
    if (this.stopped) return
    for (const r of results) this.auditCheck(r, null, null)
    const kept = (chain.baseline?.results ?? []).filter((r) =>
      work.access.checks.includes(r.command)
    )
    const baseline = { takenAt: this.now(), sha: chain.base.sha, results: [...kept, ...results] }
    this.store.updateChain(chainId, { baseline })
    this.notify('chains')
  }

  /**
   * Verify a step whose run ended done (§4.3). It must leave a clean worktree
   * and at least one commit past the phase tip, then pass the checks against
   * the baseline. On a pass the card branch is fast-forwarded into the phase
   * branch, the card moves to in-review, and its branch and binding go. On a
   * fail the step is failed with why (uncommitted changes stay for the
   * retry), and the chain parks.
   */
  private async verifyStep(chainId: string, work: RunScope, run: Run): Promise<void> {
    const git = this.deps.git
    const root = work.access.projectRoot!
    const taskId = run.goalRef!
    const branch = run.recovery!.branch!
    const chain = this.store.getChain(chainId)!
    const tip = run.recovery?.base ?? this.phaseTip(chain)
    const worktree = await git.ensureWorktree(root)
    await this.noteDrift(chain, root)

    // Never committed on the agent's behalf: what it left stays where it is.
    const left = await git.inspect(worktree, undefined)
    if (left.branch === branch && left.dirtyFiles.length) {
      const files = left.dirtyFiles.slice(0, 5).join(', ')
      return this.failStep(chainId, taskId, `left uncommitted changes (${files})`, {
        kind: 'uncommitted',
        output: left.dirtyFiles.join('\n')
      })
    }
    if (!(await git.branchExists(root, branch))) {
      const reason = `lost its branch ${branch}`
      return this.failStep(chainId, taskId, reason, { kind: 'branch', output: reason })
    }
    if (!(await git.commitsBetween(root, tip, branch)).length) {
      const reason = `made no commits on ${branch}`
      return this.failStep(chainId, taskId, reason, { kind: 'no-commits', output: reason })
    }
    if (!(await git.branchTip(root, chain.phaseBranch))) {
      throw new Error(`the phase branch ${chain.phaseBranch} is gone`)
    }
    const behind = await git.commitsBetween(root, branch, chain.phaseBranch)
    if (behind.length) {
      const reason = `can't fast-forward ${chain.phaseBranch}: it has ${behind.length} commit(s) ${branch} lacks`
      return this.failStep(chainId, taskId, reason, { kind: 'branch', output: reason })
    }

    if (this.hasHostChecks(work)) {
      await this.takeBaseline(chainId, work, worktree)
      if (this.stopped) return
      await git.checkout(worktree, branch, tip)
      let checks: StepChecks
      try {
        const sha = await git.head(worktree)
        const results = await this.execChecks(worktree, work.access.checks)
        if (this.stopped) return
        const baseline = this.store.getChain(chainId)!.baseline
        const verdict = compareChecks(baseline?.results ?? [], results)
        results.forEach((r, i) => this.auditCheck(r, run.id, verdict.results[i].newFailures.length))
        checks = { runId: run.id, takenAt: this.now(), sha, ...verdict }
        this.store.updateChainStep(chainId, taskId, { checks })
        this.notify('chains')
      } finally {
        await git
          .release(worktree, branch)
          .catch((err) => console.warn('[familiar] could not release the checked branch:', err))
      }
      if (!checks.passed) {
        const output = checksOutput(checks)
        return this.failStep(chainId, taskId, checksFailure(checks), { kind: 'checks', output })
      }
    }

    const mergedSha = await git.fastForward(worktree, chain.phaseBranch, branch)
    this.store.updateChainStep(chainId, taskId, {
      outcome: 'merged',
      mergedSha,
      endedAt: this.now()
    })
    this.notify('chains')
    await this.fallbackHandoff(chain, work, taskId, tip, mergedSha).catch((err) =>
      console.warn('[familiar] could not write the fallback handoff note:', err)
    )
    this.moveCard(root, taskId, 'in-review')
    await git
      .deleteBranch(root, branch)
      .catch((err) => console.warn('[familiar] could not delete the merged card branch:', err))
    try {
      this.deps.bindings.unbind(root, taskId)
    } catch (err) {
      console.warn('[familiar] could not unbind the merged card:', err)
    }
  }

  /**
   * Fail a verified step with why, then retry it or park its chain while it's
   * live. A branch that can't merge isn't retried: a fresh attempt on it can't fix that.
   */
  private failStep(chainId: string, taskId: string, reason: string, failure: ChainFailure): void {
    this.recordFailure(chainId, taskId, reason, failure)
    const chain = this.store.getChain(chainId)!
    if (LIVE_CHAIN.includes(chain.status)) this.retryOrPark(chain, failure.kind !== 'branch')
    else this.notify('chains')
  }

  /**
   * Record the base branch moving past the chain's base, for landing. Steps
   * don't react to it (spec-familiar-chains open question 2).
   */
  private async noteDrift(chain: Chain, root: string): Promise<void> {
    const tip = await this.deps.git.branchTip(root, chain.base.branch)
    const moved = tip && tip !== chain.base.sha ? tip : null
    if ((chain.drift?.sha ?? null) === moved) return
    this.store.updateChain(chain.id, { drift: moved ? { sha: moved, seenAt: this.now() } : null })
    this.notify('chains')
  }

  private moveCard(root: string, taskId: string, status: string): void {
    try {
      this.deps.moveCard?.(root, taskId, status)
    } catch (err) {
      console.warn(`[familiar] could not move card ${taskId} to ${status}:`, err)
    }
  }

  private execChecks(worktree: string, commands: string[]): Promise<CheckResult[]> {
    const minutes = Math.max(1, this.deps.settings()['familiar.chain.checkTimeoutMinutes'])
    return this.deps.runChecks!(worktree, commands, {
      timeoutMs: minutes * 60_000,
      signal: this.checksAbort.signal
    })
  }

  /** One audit line per check (`run-checks`): the command, exit, duration and new failures. */
  private auditCheck(r: CheckResult, runId: string | null, newFailures: number | null): void {
    const seconds = (r.durationMs / 1000).toFixed(1)
    const ended = r.timedOut ? `timed out after ${seconds} s` : `exit ${r.exitCode} in ${seconds} s`
    const found =
      newFailures === null
        ? `baseline, ${r.failures.length} failures`
        : `${newFailures} new failures`
    this.audit({
      action: 'run-checks',
      tool: HOST_EXECUTOR,
      payloadHash: payloadHash(r.command),
      approvalId: null,
      runId,
      result: !r.timedOut && (r.exitCode === 0 || newFailures === 0) ? 'ok' : 'failed',
      detail: `${r.command}: ${ended}, ${found}`
    })
  }

  /**
   * Queue a card's goal run as the chain's next step, through the normal
   * admission path, which cuts its branch from the phase tip (§4.3). The card
   * is bound like an assigned one and moves to in-progress (CH10).
   */
  private queueStep(chain: Chain, work: RunScope, taskId: string): void {
    let run: Run
    try {
      run = this.assign(
        { projectRoot: work.access.projectRoot!, taskId, directiveId: work.directive.id },
        { chain: { chainId: chain.id }, base: this.phaseTip(chain) }
      )
    } catch (err) {
      // surfaced: the chain is held with this as its wait reason
      return this.holdChain(chain, errorText(err))
    }
    if (run.recovery?.chain?.chainId !== chain.id) {
      return this.holdChain(chain, `${this.cardName(chain, taskId)} already has a run going`)
    }
    const step: ChainStep = { taskId, runIds: [run.id], outcome: 'pending', startedAt: this.now() }
    this.store.updateChain(chain.id, {
      steps: [...chain.steps, step],
      status: 'running',
      waitReason: null
    })
    this.notify('chains')
    this.moveCard(work.access.projectRoot!, taskId, 'in-progress')
  }

  /**
   * Take back a step whose only run hasn't started (Pause, Stop, Release): the
   * run is withdrawn and the step dropped, so the card can be picked again.
   */
  private withdrawQueuedStep(chain: Chain): Chain {
    const step = chain.steps.at(-1)
    if (step?.outcome !== 'pending' || step.runIds.length !== 1) return chain
    const run = this.store.getRun(step.runIds[0])
    const root = run && this.store.getAccess(run.accessId)?.projectRoot
    if (!run || !root || run.state !== 'queued' || this.active.has(run.id)) return chain
    this.store.updateChain(chain.id, { steps: chain.steps.slice(0, -1) })
    try {
      this.unassign({ projectRoot: root, taskId: step.taskId })
    } catch (err) {
      console.warn('[familiar] could not withdraw a queued chain step:', err)
    }
    return this.store.getChain(chain.id)!
  }

  /**
   * Take back a stopped chain's land run that hasn't started, or that waits on
   * you: it's withdrawn and its approvals expire, so nothing goes out for it.
   */
  private withdrawLandRun(chain: Chain): void {
    const run = this.store.getRun(chain.landing?.runIds.at(-1) ?? '')
    if (!run || run.state === 'running' || this.active.has(run.id) || run.recovery?.resolution) {
      return
    }
    for (const approval of this.store.listApprovals({ runId: run.id, status: 'pending' })) {
      this.settle(approval, 'expired')
    }
    if (run.state === 'queued' || RESUMABLE.has(run.state)) {
      this.store.updateRun(run.id, {
        ...(run.state === 'queued' && { state: 'interrupted' as const, finishedAt: this.now() }),
        recovery: {
          ...run.recovery,
          stopReason: run.recovery?.stopReason ?? 'Its chain was stopped',
          resolution: 'discarded'
        }
      })
      this.notify('runs')
    }
  }

  /** Ask `chainSelect` about the ownership's workstream, with the board read now. */
  private selectFor(
    ownership: WorkstreamOwnership,
    work: RunScope,
    chain: Chain | null
  ): ReturnType<typeof chainSelect> {
    const input = this.selectInput(ownership, work, chain)
    if (input) return chainSelect(input)
    return { kind: 'wait', reason: `${work.access.projectRoot} has no board to read cards from` }
  }

  /** What `chainSelect` reads: the board now, and the cards someone else holds. Null with no board. */
  private selectInput(
    ownership: WorkstreamOwnership,
    work: RunScope,
    chain: Chain | null
  ): ChainSelectInput | null {
    const root = work.access.projectRoot!
    const snapshot = this.deps.readBoard(root)
    if (!snapshot) return null
    // Cards a chat holds, or that a Familiar run outside this chain is working.
    const held = new Set<string>()
    for (const b of this.deps.bindings.list(root)) {
      if (!isFamiliarConversationId(b.conversationId)) held.add(b.taskId)
    }
    for (const r of this.store.listRuns({
      accessId: work.access.id,
      states: ['queued', 'running']
    })) {
      if (r.goalRef && r.recovery?.chain?.chainId !== chain?.id) held.add(r.goalRef)
    }
    return {
      workstream: ownership.workstream,
      filter: ownership.filter,
      cards: snapshot.cards,
      columns: snapshot.board.columns,
      steps: chain?.steps ?? [],
      held,
      humanLabels: work.access.humanLabels
    }
  }

  /**
   * Why a chain step may not start yet (§4.3, CH12): the ownership's cap on
   * paid spend per landing. The access's own limits are checked beside it.
   */
  private chainHold(run: Run): string | null {
    // The cap gates when a step starts; landing finishes what the steps did.
    if (run.recovery?.land) return null
    const chain = this.stepChain(run)
    const ownership = chain && this.store.getOwnership(chain.ownershipId)
    if (!chain || !ownership) return null
    if (ownership.capUsd && this.chainSpend(chain) >= ownership.capUsd) {
      return (
        `This workstream may spend up to $${ownership.capUsd.toFixed(2)} per landing (PR), ` +
        `and ${chain.phaseBranch} has spent it`
      )
    }
    return null
  }

  /** Paid spend across a chain's runs and coordinator turns: API-billed Claude and the HTTP brands. */
  private chainSpend(chain: Chain): number {
    let spent = 0
    const ids = [
      ...chain.steps.flatMap((s) => s.runIds),
      ...(chain.coordination ?? []).map((c) => c.runId)
    ]
    for (const id of ids) {
      const run = this.store.getRun(id)
      const brand = run?.recovery?.agentId && resolveLocalAgent(run.recovery.agentId).brand
      if (run && (run.recovery?.billing === 'api' || (brand && PAID_HTTP_BRANDS.has(brand)))) {
        spent += run.costUsd
      }
    }
    return spent
  }

  /** A chain step's run, or a coordinator turn, ended or left the chain's hands: advance its chain. */
  private chainRunSettled(run: Run): void {
    const coordinated = coordinateOf(run)?.chainId
    const chain = coordinated ? this.store.getChain(coordinated) : this.stepChain(run)
    if (chain) this.advanceChain(chain)
  }

  /** The chain a run is a step of. */
  private stepChain(run: Run): Chain | null {
    const chainId = run.recovery?.chain?.chainId
    return chainId ? this.store.getChain(chainId) : null
  }

  /** A resume run joins its step, which is pending again, and the chain runs on. A retry counts. */
  private attachResume(chain: Chain, prior: Run, run: Run, retry: boolean): void {
    const index = chain.steps.findLastIndex((s) => s.runIds.includes(prior.id))
    if (index < 0) return
    const steps = chain.steps.slice()
    const { endedAt: _ended, reason: _reason, failure: _failure, ...step } = steps[index]
    void _ended
    void _reason
    void _failure
    steps[index] = {
      ...step,
      runIds: [...step.runIds, run.id],
      outcome: 'pending',
      ...(retry && { retries: (step.retries ?? 0) + 1 })
    }
    const revive = chain.status === 'waiting' || chain.status === 'parked'
    this.store.updateChain(chain.id, {
      steps,
      ...(revive && { status: 'running', waitReason: null })
    })
    this.notify('chains')
  }

  /** A land run's resume (an approval, or yours) is the landing's latest run, and it lands on. */
  private attachLandRun(chain: Chain, run: Run): void {
    if (!chain.landing) return
    const { failure: _failure, ...landing } = chain.landing
    void _failure
    this.store.updateChain(chain.id, {
      status: 'landing',
      waitReason: null,
      landing: { ...landing, runIds: [...landing.runIds, run.id] }
    })
    this.landSeen.delete(chain.id)
    this.notify('chains')
  }

  /** Say why a chain waits. A landing chain keeps landing, so no step is picked meanwhile. */
  private holdChain(chain: Chain, reason: string): void {
    const status = chain.status === 'landing' ? 'landing' : 'waiting'
    if (chain.status === status && chain.waitReason === reason) return
    this.store.updateChain(chain.id, { status, waitReason: reason })
    this.notify('chains')
  }

  private parkChain(chain: Chain, reason: string): void {
    this.store.updateChain(chain.id, { status: 'parked', waitReason: reason })
    this.notify('chains')
    this.notify('inbox')
  }

  private chainOrThrow(chainId: string): Chain {
    const chain = this.store.getChain(chainId)
    if (!chain) throw new Error(`No Familiar chain ${chainId}.`)
    return chain
  }

  /** A step's card as a wait reason names it. */
  private cardName(chain: Chain, taskId: string): string {
    const root = this.store.getOwnership(chain.ownershipId)?.projectRoot
    const card = root ? this.deps.readCard(root, taskId) : null
    return card ? (card.workstreamId ?? `"${card.title}"`) : taskId
  }

  /**
   * Queue a `resume` run for a stopped run (the inbox's Resume, or an
   * approval). `grants` are one-shot grants it starts with. The stopped run
   * leaves the inbox, and its pending approvals move to the new run. `retry`
   * makes it a failed chain step's next attempt (CH7), whatever the run ended as.
   */
  resume(
    runId: string,
    opts: {
      grants?: PolicyGrant[]
      retry?: RecoveryRecord['previousAttempt']
      /** Owner instructions it starts with, after the ones the stopped run had. */
      steers?: string[]
      /** An approval resumed it on its own, not you: it counts toward the loop cap. */
      approval?: boolean
    } = {}
  ): Run {
    const prior = this.store.getRun(runId)
    if (!prior) throw new Error(`No Familiar run ${runId}.`)
    const stopped = opts.retry ? CONTINUABLE : RESUMABLE
    if (!stopped.has(prior.state) || prior.recovery?.resolution) {
      throw new Error(`Run ${runId} is ${prior.state} and can't be resumed.`)
    }
    if (prior.recovery?.executor === HOST_EXECUTOR) {
      throw new Error('An upkeep check runs again at its next slot; it has nothing to resume.')
    }
    if (isSupervisorRun(prior)) {
      // A request's turn goes on as the request's next turn (SK4); any other isn't resumed.
      if (!prior.requestId || coordinateOf(prior)) {
        throw new Error('A Tell Familiar… turn is not resumed. Tell Familiar again instead.')
      }
      return this.replyToRequest(
        prior.requestId,
        opts.steers?.join('\n\n') || 'Carry on where you stopped.'
      )
    }
    const steers = [...(prior.recovery?.steers ?? []), ...(opts.steers ?? [])]
    const carried: RecoveryRecord = {
      ...(prior.recovery?.branch && { branch: prior.recovery.branch }),
      ...(prior.recovery?.base && { base: prior.recovery.base }),
      // A resume runs on what the stopped run ran on (WS31-26).
      ...(prior.recovery?.agentId && { agentId: prior.recovery.agentId }),
      ...(prior.recovery?.effort && { effort: prior.recovery.effort }),
      // So are its logs: the resume reads what the stopped run wrote.
      ...(prior.recovery?.scratch && { scratch: prior.recovery.scratch }),
      ...(opts.retry && { previousAttempt: opts.retry }),
      ...(prior.recovery?.land && { land: true as const }),
      ...(prior.recovery?.goal && { goal: prior.recovery.goal }),
      ...(steers.length > 0 && { steers }),
      ...(opts.approval && { approvalResumes: (prior.recovery?.approvalResumes ?? 0) + 1 }),
      notes: [
        opts.retry
          ? `Retries run ${prior.id}, which failed (${opts.retry.kind})`
          : `Resumes run ${prior.id}`
      ]
    }
    // A chain step's resume is the same step: it joins the step's runs.
    const stepChain = this.stepChain(prior)
    const chain = stepChain && RESUMABLE_CHAIN.includes(stepChain.status) ? stepChain : null
    if (chain) carried.chain = { chainId: chain.id }
    const run = this.newRun(
      { accessId: prior.accessId, directiveId: prior.directiveId },
      'resume',
      prior.goalRef,
      carried,
      prior.job
    )
    // A run's overrides last as long as its resume chain (S10).
    if (prior.overrides) run.overrides = prior.overrides
    // A resume stays under the request its run was started for (§4.1).
    if (prior.requestId) run.requestId = prior.requestId
    this.store.insertRun(run)
    if (chain && carried.land) this.attachLandRun(chain, run)
    else if (chain) this.attachResume(chain, prior, run, !!opts.retry)
    this.store.updateRun(prior.id, {
      recovery: { ...prior.recovery, resolution: 'resumed', resumedBy: run.id }
    })
    this.store.moveApprovals(prior.id, run.id)
    // A run the loop cap parked kept what you approved for your Resume.
    const grants = opts.grants ?? prior.recovery?.heldGrants
    if (grants?.length) this.startGrants.set(run.id, grants)
    this.notify('runs')
    this.notify('inbox')
    void this.pump()
    return run
  }

  /**
   * Give a run an owner instruction (spec-familiar-summary §4.5, S12). A live
   * run gets it in its session as the next turn, at once with `interrupt`; a
   * queued run, or a live one between turns, gets it ahead of its prompt; a
   * stopped run is resumed with it. It is framed as the owner's, apart from
   * the untrusted fences, and grants nothing: outward actions still need an
   * approved one-shot grant (D13). `cardId` is the Tell Familiar… card it came from.
   */
  steer(
    runId: string,
    text: string,
    opts: { interrupt?: boolean; cardId?: string } = {}
  ): RunSteerResult {
    const message = text.trim()
    if (!message) throw new Error('The instruction is empty: say what the run should do.')
    if (message.length > STEER_MAX_CHARS) {
      throw new Error(`Keep the instruction under ${STEER_MAX_CHARS} characters.`)
    }
    const run = this.store.getRun(runId)
    if (!run) throw new Error(`No Familiar run ${runId}.`)
    const a = this.active.get(runId)
    let result: RunSteerResult
    let interrupted = false
    let between = false
    if (a) {
      if (!canSteerLive(a.brand)) {
        throw new Error(
          `A ${a.brand} run can't take an instruction while it runs. Stop it, then steer it ` +
            'to resume with the instruction.'
        )
      }
      a.steers.push(message)
      const executor = this.deps.executors.resolve(EXECUTOR_IDS.LOCAL_AGENT)
      const interrupt = !!opts.interrupt
      const live = executor.steer?.(runId, ownerInstructionTurn(message), { interrupt }) ?? false
      if (!live) a.unsent.push(message)
      interrupted = live && interrupt
      between = live && !interrupt && canSteerBetweenTools(a.brand)
      result = { runId, delivery: live ? 'live' : 'queued' }
    } else if (run.state === 'queued') {
      const steers = [...(run.recovery?.steers ?? []), message]
      this.store.updateRun(runId, { recovery: { ...run.recovery, steers } })
      result = { runId, delivery: 'queued' }
    } else if (RESUMABLE.has(run.state) && !run.recovery?.resolution) {
      result = { runId: this.resume(runId, { steers: [message] }).id, delivery: 'resumed' }
    } else {
      const why = run.recovery?.resolution ? `${run.recovery.resolution}` : run.state
      throw new Error(`Run ${runId} is ${why}, so it can't be steered. Start a new run instead.`)
    }

    const steered = result.runId === runId ? run : (this.store.getRun(result.runId) ?? run)
    const event: RunSteerEvent = {
      kind: 'steer',
      message: clip(message),
      interrupt: interrupted,
      ...(opts.cardId && { cardId: opts.cardId })
    }
    this.store.appendRunEvent(steered.id, event, this.now())
    this.audit({
      action: 'steer',
      tool: 'familiar:steer',
      payloadHash: payloadHash(message),
      approvalId: null,
      runId: steered.id,
      result: 'ok',
      detail: interrupted ? `${result.delivery}, interrupted` : result.delivery
    })
    const { changed } = this.store.upsertCard({
      id: runCardId(steered.id),
      kind: 'run',
      runId: steered.id,
      accessId: steered.accessId,
      createdAt: steered.createdAt,
      update: {
        at: this.now(),
        author: 'host',
        headline: 'You steered this run',
        body: clip(message),
        next: STEER_NEXT[interrupted ? 'interrupted' : between ? 'between' : result.delivery]
      }
    })
    if (changed) this.notify('cards')
    this.notify('runs')
    return result
  }

  // ── Supervisor turns (spec-familiar-summary §4.5, S8–S12) ──────────────────

  /**
   * Tell Familiar…: queue a supervisor turn on the owner's prompt. It runs on
   * the scoped directive's agent (the personal access's when unscoped) and
   * bills to its access's daily cap (S9). It gets no worktree and no writer
   * lease, is read-only on repos, and starts ahead of queued runs. It acts
   * through the `kleron_familiar_*` run tools, and its card says what it did.
   */
  supervise(input: SuperviseInput): Run {
    const text = input.text.trim()
    if (!text) throw new Error('Say what Familiar should do.')
    if (text.length > STEER_MAX_CHARS) {
      throw new Error(`Keep it under ${STEER_MAX_CHARS} characters.`)
    }
    const context = typeof input.context === 'string' ? input.context.trim() : ''
    if (context.length > SUPERVISE_CONTEXT_MAX_CHARS) {
      throw new Error(
        'The pinned context is too long: unpin a large file or paste, then send again.'
      )
    }
    const scope = input.scope
    const source = input.origin ?? 'tell'
    const contextPins = cleanContextPins(input.contextPins)
    const opened = this.openFiling(
      this.superviseScope(scope, input.directiveId),
      input,
      untrustedRequest({ source })
    )
    const { work, filing } = opened
    const run = this.newRun(runIds(work), 'steer', null, {
      supervise: {
        text,
        ...(scope && { scope }),
        ...(input.directiveId && { directiveId: input.directiveId }),
        ...(context && { context }),
        ...(input.mode && SUPERVISE_MODES.includes(input.mode) && { mode: input.mode })
      }
    })
    // The ask opens a request (SK2): its card is the thread, and its id the request's.
    run.requestId = requestCardId(run.id)
    this.store.insertRun(run)
    const { changed } = this.store.upsertCard({
      id: run.requestId,
      kind: 'request',
      runId: run.id,
      accessId: work.access.id,
      request: {
        source,
        filing,
        pins: cleanPins(input.pins),
        ...(contextPins.length > 0 && { context: contextPins }),
        ...(source === 'chat' &&
          typeof input.conversationId === 'string' &&
          input.conversationId && { conversationId: input.conversationId })
      },
      createdAt: run.createdAt,
      update: ownerUpdate(text, run.createdAt)
    })
    this.store.logFiling({
      requestId: run.requestId,
      from: null,
      to: filing.directiveId,
      by: filing.by,
      at: run.createdAt
    })
    if (opened.jev) this.fileWithJev(run, text, contextPins, opened.jev)
    if (changed) this.notify('cards')
    this.notify('runs')
    void this.pump()
    return run
  }

  /**
   * Open a request for a schedule (spec-familiar-p3 P1, §4.1): the path
   * `supervise` takes for a Tell, with the filing explicit (the job's own
   * directive, or an unscoped Tell's) and the host's `update` as its first message. Without an
   * update, its first supervisor turn is queued on `text`. Returns the request
   * id and that turn, if one was queued.
   */
  openRequest(input: OpenRequestInput): { requestId: string; run: Run | null } {
    const text = input.text.trim()
    if (!text) throw new Error('A request needs words: say what it is for.')
    if (text.length > STEER_MAX_CHARS) {
      throw new Error(`Keep it under ${STEER_MAX_CHARS} characters.`)
    }
    const existing = input.id ? this.store.getCard(input.id) : null
    const opened = this.openedFiling(input, existing)
    const { work, filing } = opened
    const { access, directive } = work
    const at = this.now()
    const words = input.update ?? { headline: oneLine(text, 120) }
    // A slot fired late, once, for the ones missed (§4.1): its headline says so.
    const headline = input.origin.schedule?.catchUp ? `Catch-up: ${words.headline}` : words.headline
    const contextPins = cleanContextPins(input.context)
    const context = [pinsContext(contextPins), input.payload?.trim()].filter(Boolean).join('\n\n')
    const run =
      input.update && !input.turn
        ? null
        : this.newRun(runIds(work), 'steer', null, {
            supervise: {
              text,
              directiveId: directive.id,
              ...(context && { context }),
              ...(input.mode && SUPERVISE_MODES.includes(input.mode) && { mode: input.mode })
            }
          })
    const requestId = input.id ?? requestCardId(run?.id ?? this.mint())
    if (run) {
      run.requestId = requestId
      this.store.insertRun(run)
    }
    this.store.upsertCard({
      id: requestId,
      kind: 'request',
      runId: run?.id ?? existing?.runId ?? null,
      accessId: access.id,
      request: {
        source: input.source,
        filing,
        pins: cleanPins(input.pins),
        ...(contextPins.length > 0 && { context: contextPins }),
        origin: input.origin,
        ...(input.digest && { digest: input.digest })
      },
      createdAt: existing?.createdAt ?? at,
      update: { at, author: 'host', ...words, headline }
    })
    if (!existing) {
      this.store.logFiling({ requestId, from: null, to: filing.directiveId, by: filing.by, at })
      if (opened.jev && run) this.fileWithJev(run, text, contextPins, opened.jev)
    }
    this.notify('cards')
    if (run) {
      this.notify('runs')
      void this.pump()
    }
    return { requestId, run }
  }

  /**
   * Where a host-opened request goes: a schedule's to its directive, as
   * explicit; an event's under its access by rule, Jev or the default, as an
   * untrusted request (P7). Opening a request again keeps where it is filed.
   */
  private openedFiling(
    input: OpenRequestInput,
    existing: FamiliarCard | null
  ): { work: RunScope; filing: RequestFiling; jev?: Directive[] } {
    const prior = existing?.request?.filing
    if (prior) {
      const directive = this.store.getDirective(prior.directiveId)
      const work = directive && this.store.getScope(directive.accessId, directive.id)
      if (work) return { work, filing: prior }
    }
    if (!input.accessId || input.directiveId) {
      const work = this.superviseScope(
        input.accessId ? { accessId: input.accessId } : undefined,
        input.directiveId
      )
      return { work, filing: { by: 'explicit', directiveId: work.directive.id } }
    }
    const scope = { accessId: input.accessId }
    const opened = this.openFiling(
      this.superviseScope(scope),
      {
        scope,
        origin: input.source,
        ...(input.origin.event && { event: input.origin.event.kind }),
        ...(input.board && { board: input.board })
      },
      untrustedRequest({ source: input.source })
    )
    // Jev holds a turn while it decides; a request with no turn keeps the default.
    if (opened.jev && input.update && !input.turn) {
      const { pending: _pending, ...filing } = opened.filing
      void _pending
      return { work: opened.work, filing }
    }
    return opened
  }

  /**
   * What a host-opened request's first turn reads as data beside its thread:
   * the brief's whole page on the brief's request, since the card shows only
   * its narrative. Nothing for other requests.
   */
  private openedContext(card: FamiliarCard): string | undefined {
    const day = card.request?.digest?.day
    const brief = day ? this.store.getBrief(day) : null
    if (!brief) return undefined
    return clip(briefDocument(brief), SUPERVISE_CONTEXT_MAX_CHARS)
  }

  // ── Filing (spec-familiar-sidekick SK7, §4.4) ──────────────────────────────

  /**
   * File a new request: an explicit directive (an @ pin, a run or chain scope)
   * stands; otherwise one match rule, else Jev (`jev`: the candidates to ask
   * over, while the default stands in), else the default. The supervisor turn
   * may file it again (`supervisorFile`). An untrusted request is only
   * auto-filed into directives no broader than the default.
   */
  private openFiling(
    resolved: RunScope,
    input: Pick<SuperviseInput, 'scope' | 'directiveId' | 'origin' | 'labels' | 'workstream'> & {
      /** An event request's kind, for `match.events`. */
      event?: string
      /** A board event's trigger, for `match.board`. */
      board?: BoardTrigger
    },
    untrusted: boolean
  ): { work: RunScope; filing: RequestFiling; jev?: Directive[] } {
    const scope = input.scope
    const explicit = !!input.directiveId || (!!scope && !('accessId' in scope))
    const access = resolved.access
    if (explicit) {
      return {
        work: resolved,
        filing: { by: 'explicit', directiveId: resolved.directive.id }
      }
    }
    const fallback = directiveOf(this.store, access.id)
    const candidates = filingCandidates(
      access,
      this.store.listDirectives(access.id),
      fallback,
      untrusted
    )
    const facts = {
      source: input.origin ?? 'tell',
      ...(input.labels?.length && { labels: input.labels }),
      ...(input.workstream && { workstream: input.workstream }),
      ...(input.event && { event: input.event }),
      ...(input.board && { board: input.board })
    }
    const rule = ruleMatch(candidates, facts)
    if (rule) {
      return {
        work: this.scopeOf(access, rule.id),
        filing: { by: 'rule', directiveId: rule.id, reason: ruleReason(rule.match, facts) }
      }
    }
    const work = this.scopeOf(access, fallback.id)
    if (candidates.length < 2) {
      return { work, filing: { by: 'default', directiveId: fallback.id } }
    }
    if (!this.deps.decide) {
      return {
        work,
        filing: { by: 'default', directiveId: fallback.id, reason: 'Jev is unavailable' }
      }
    }
    return {
      work,
      filing: { by: 'default', directiveId: fallback.id, pending: true },
      jev: candidates
    }
  }

  /**
   * Ask Jev to file the request `run` opened, holding the turn until it
   * answers or `familiar.filing.timeoutMs` passes. Its pick stands only while
   * nobody filed the request meanwhile; a miss leaves the default.
   */
  private fileWithJev(
    run: Run,
    text: string,
    pins: RequestContextPin[],
    candidates: Directive[]
  ): void {
    const cardId = run.requestId!
    const abort = new AbortController()
    const timeoutMs = Math.max(1000, this.deps.settings()['familiar.filing.timeoutMs'] ?? 8000)
    const timer = setTimeout(() => abort.abort(), timeoutMs)
    const done = fileByJev(this.deps.decide!, {
      text,
      pins: pins.map((p) => ({ type: p.type, title: p.title })),
      candidates,
      timeoutMs,
      signal: abort.signal
    })
      .then((picked) => {
        if (this.stopped) return
        const current = this.store.getCard(cardId)?.request?.filing
        if (!current?.pending) return
        this.fileRequest(
          cardId,
          'directiveId' in picked
            ? {
                by: 'jev',
                directiveId: picked.directiveId,
                confidence: picked.confidence,
                transport: picked.transport
              }
            : {
                by: 'default',
                directiveId: current.directiveId,
                reason: picked.reason,
                ...(picked.confidence !== undefined && { confidence: picked.confidence }),
                ...(picked.transport && { transport: picked.transport })
              }
        )
      })
      .catch((err) => {
        // logged: warned here; the run keeps its default routing
        console.warn('[familiar] filing failed:', err)
      })
      .finally(() => {
        clearTimeout(timer)
        this.filings.delete(run.id)
        void this.pump()
      })
    this.filings.set(run.id, { abort, done })
  }

  /**
   * Set a request's filing: its supervisor turns still queued move to the new
   * directive, and later replies run under it. Runs it started keep theirs.
   * A move is logged in `filing_log`, and Jev stops deciding.
   */
  private fileRequest(cardId: string, next: RequestFiling): RequestFiling {
    const prior = this.store.getCard(cardId)?.request?.filing
    if (!prior) throw new Error(`No Familiar request ${cardId}.`)
    this.store.setRequestFiling(cardId, next)
    for (const r of this.store.listRuns({ requestId: cardId, states: ['queued'] })) {
      if (!isSupervisorRun(r)) continue
      this.filings.get(r.id)?.abort.abort()
      if (r.directiveId !== next.directiveId) {
        this.store.updateRun(r.id, { directiveId: next.directiveId })
      }
    }
    if (prior.directiveId !== next.directiveId || prior.by !== next.by) {
      this.store.logFiling({
        requestId: cardId,
        from: prior.directiveId || null,
        to: next.directiveId,
        by: next.by,
        at: this.now()
      })
    }
    this.notify('cards')
    this.notify('runs')
    return next
  }

  /** The supervisor prompt's filing line for `run`'s request; null when it is yours or nothing else fits. */
  private supervisorFilingNote(run: Run): string | null {
    const request = run.requestId ? this.store.getCard(run.requestId)?.request : undefined
    const access = this.store.getAccess(run.accessId)
    if (!request || !access || request.filing.by === 'explicit') return null
    const untrusted = untrustedRequest(request)
    const fallback = directiveOf(this.store, access.id)
    const options = filingCandidates(
      access,
      this.store.listDirectives(access.id),
      fallback,
      untrusted
    )
    if (options.length < 2) return null
    const current = this.store.getDirective(request.filing.directiveId) ?? fallback
    return filingNote({
      current: current.name,
      by: FILING_BY_WORDS[request.filing.by],
      options,
      untrusted,
      ...(request.source === 'event' && { event: true })
    })
  }

  /**
   * Re-file a request under another live directive of its access (§4.4): your
   * choice, so it files as explicit and no rule, Jev or supervisor moves it
   * again. Refused once a run it started has begun.
   */
  refileRequest(cardId: string, directiveId: string): RequestFiling {
    const card = this.store.getCard(cardId)
    const prior = card?.kind === 'request' ? card.request?.filing : undefined
    if (!card || !prior) throw new Error(`No Familiar request ${cardId}.`)
    if (!requestRefilable(this.store.listRuns({ requestId: cardId }))) {
      throw new Error(
        'A run this request started has already begun, so it stays where it is. Tell Familiar again to file it elsewhere.'
      )
    }
    const directive = this.store.getDirective(directiveId)
    if (!directive || directive.accessId !== card.accessId) {
      throw new Error("That directive isn't under this request's project. Pick one of its own.")
    }
    if (directive.status !== 'live') {
      throw new Error(`"${directive.name}" isn't live. Approve or resume it first.`)
    }
    if (prior.by === 'explicit' && prior.directiveId === directiveId) return prior
    return this.fileRequest(cardId, { by: 'explicit', directiveId, reason: 'Re-filed by you' })
  }

  /**
   * A supervisor turn files its request (§4.4 step 2): over any rule, Jev or
   * default filing, never over yours. An untrusted request only goes to a
   * directive no broader than the default.
   */
  supervisorFile(conversationId: string, input: { directiveId: string; reason?: string }): string {
    const a = this.supervisorFor(conversationId)
    const cardId = a.run.requestId
    const request = cardId ? this.store.getCard(cardId)?.request : undefined
    const access = request && this.store.getAccess(a.run.accessId)
    if (!cardId || !request || !access) throw new Error('This turn has no request to file.')
    if (request.filing.by === 'explicit') {
      throw new Error('The owner filed this request themselves. Leave it where it is.')
    }
    const directive = this.store.getDirective(input.directiveId)
    if (!directive || directive.accessId !== access.id) {
      throw new Error(
        `No directive ${input.directiveId} under this request's project. Use a directive id from the snapshot.`
      )
    }
    const fallback = directiveOf(this.store, access.id)
    const allowed = filingCandidates(
      access,
      this.store.listDirectives(access.id),
      fallback,
      untrustedRequest(request)
    )
    if (!allowed.some((d) => d.id === directive.id)) {
      throw new Error(
        directive.status !== 'live'
          ? `"${directive.name}" isn't live, so it can't take requests.`
          : `${request.source === 'event' ? 'An event opened this request' : 'A chat agent handed this request over'}, so it can only go to a directive no broader than "${fallback.name}".`
      )
    }
    const reason = input.reason?.trim()
    this.fileRequest(cardId, {
      by: 'supervisor',
      directiveId: directive.id,
      ...(reason && { reason: oneLine(reason, 160) })
    })
    return this.noteAction(a, {
      tool: 'file',
      summary: `Filed it under the ${directive.name} directive.`
    })
  }

  /**
   * Start a one-off run for the turn's request (`kleron_familiar_start`,
   * spec-familiar-sidekick §4.5): a `goal` run with no card, nested under the
   * request. It works under `directiveId`, else the request's own directive;
   * a turn with no project in scope starts it on the active repo (OQ3). The
   * call itself is `start-run` (auto + report); the target directive's tier is
   * checked here too, so a directive that asks first refuses it.
   */
  supervisorStart(conversationId: string, input: SidekickStartInput): string {
    const a = this.supervisorFor(conversationId)
    const title = oneLine(input.title, SIDEKICK_TITLE_MAX)
    const brief = input.brief.trim()
    if (!title || !brief) throw new Error('Give the run a title and a brief.')
    if (brief.length > SIDEKICK_BRIEF_MAX) {
      throw new Error(`Keep the brief under ${SIDEKICK_BRIEF_MAX} characters.`)
    }
    const work = this.startScope(a, input.directiveId?.trim() || undefined)
    if (work.access.kind !== 'project' || !work.access.projectRoot) {
      throw new Error(
        'Only a project directive runs work. Pass the directiveId of a project directive.'
      )
    }
    if (scopeStatus(work) !== 'active') {
      throw new Error(
        `The "${work.directive.name}" directive isn't active, so it can't start a run.`
      )
    }
    const tier = tierFor('start-run', scopeTiers(work))
    if (tier === 'ask' || tier === 'never') {
      throw new Error(
        `The "${work.directive.name}" directive ${tier === 'ask' ? 'asks the owner before' : 'never allows'} ` +
          'starting a run, so none was started. Say so in your closing message.'
      )
    }
    const run = this.queueSidekick(
      runIds(work),
      { title, brief, worktree: input.worktree !== false },
      a.run.requestId
    )
    return this.noteAction(a, {
      tool: 'start',
      runId: run.id,
      summary:
        `Started run ${run.id} under the ${work.directive.name} directive` +
        `${input.worktree === false ? ', with no worktree' : ''}: ${title}.`
    })
  }

  /** Queue a sidekick run (`supervisorStart`, a requeue of one) under `requestId`. */
  private queueSidekick(
    scope: Pick<Run, 'accessId' | 'directiveId'>,
    goal: SidekickGoal,
    requestId: string | undefined
  ): Run {
    const run = this.newRun(scope, 'goal', null, { goal })
    if (requestId) run.requestId = requestId
    this.store.insertRun(run)
    this.notify('runs')
    if (requestId) this.notify('cards')
    void this.pump()
    return run
  }

  /**
   * The directive a turn's run starts under: `directiveId`'s, in the turn's
   * scope; else the request's directive, as filed now; else, with no project in
   * scope, the active repo's access (OQ3). A chat agent's hand-off only
   * starts runs under directives no broader than its access's default, as
   * filing allows (§4.4).
   */
  private startScope(a: ActiveRun, directiveId: string | undefined): RunScope {
    const cardId = a.run.requestId
    const request = cardId ? this.store.getCard(cardId)?.request : undefined
    const id = directiveId ?? request?.filing.directiveId ?? a.work.directive.id
    const directive = id ? this.store.getDirective(id) : null
    const access = directive ? this.store.getAccess(directive.accessId) : null
    if (directive && access && (directiveId || access.kind === 'project')) {
      const scoped = a.supervisor?.scope && this.scopeAccess(a.supervisor.scope)
      if (scoped && scoped !== access.id) {
        throw new Error(
          `Directive ${directive.id} is outside what the owner pinned this to. Leave it alone.`
        )
      }
      const untrusted = request ? untrustedRequest(request) : false
      if (untrusted && directive.id !== request?.filing.directiveId) {
        const allowed = filingCandidates(
          access,
          this.store.listDirectives(access.id),
          directiveOf(this.store, access.id),
          true
        )
        if (!allowed.some((d) => d.id === directive.id)) {
          throw new Error(
            `A chat agent handed this request over, so it can't start a run under "${directive.name}".`
          )
        }
      }
      return this.scopeOf(access, directive.id)
    }
    if (directiveId) {
      throw new Error(`No Familiar directive ${directiveId}. Use a directive id from the snapshot.`)
    }
    // No project in scope (OQ3): the active repo, under its access's default directive.
    const active =
      (this.deps.activeRepos?.() ?? []).map((root) => this.accessFor(root)).find(Boolean) ?? null
    if (!active) {
      throw new Error(
        'No project is in scope, and the repo open in Kleron has no Familiar project access. Pass the ' +
          'directiveId of a project directive from the snapshot.'
      )
    }
    return this.scopeOf(active)
  }

  /**
   * Reply on a request card (SK4): the reply joins its thread as yours, and
   * the request's next supervisor turn acts on it. That turn resumes the last
   * turn's CLI session, so it has the context of the thread so far; a session
   * that can't come back gets the thread in its prompt instead. One turn at a
   * time: while one is still answering, the reply waits for it.
   */
  replyToRequest(
    cardId: string,
    text: string,
    /** `connector` when it came from the chat app (C9), which already shows it. */
    via?: ApprovalVia
  ): Run {
    const run = this.replyRun(cardId, text)
    // From the window, the request's chat thread says so; from the chat app it would echo.
    if (!via) this.deps.requestNote?.(cardId, { kind: 'replied', text: text.trim() })
    return run
  }

  private replyRun(cardId: string, text: string): Run {
    const message = text.trim()
    if (!message) throw new Error('The reply is empty: say what Familiar should do next.')
    if (message.length > STEER_MAX_CHARS) {
      throw new Error(`Keep it under ${STEER_MAX_CHARS} characters.`)
    }
    const card = this.store.getCard(cardId)
    if (card?.kind !== 'request') throw new Error(`No Familiar request ${cardId}.`)
    const last = this.store.listRuns({ requestId: cardId }).find(isSupervisorRun)
    const told = last?.recovery?.supervise
    // A request the host opened (P1) has no turn until you reply: this starts it.
    if (!last && card.request?.origin) return this.firstReply(card, message)
    if (!last || !told) {
      throw new Error('This request has no turn to continue. Tell Familiar again instead.')
    }
    if (last.state === 'queued' || last.state === 'running' || last.state === 'waiting-approval') {
      throw new Error(`${this.displayName()} is still on your last message. Reply once it answers.`)
    }
    // A request re-filed since its last turn answers under where it is filed now.
    const filed = card.request?.filing.directiveId || last.directiveId
    const work = this.store.getScope(last.accessId, filed)
    if (!work) throw new Error("This request's directive is gone. Tell Familiar again instead.")
    const cliSessionId = last.recovery?.cliSessionId
    const run = this.newRun(runIds(work), 'steer', null, {
      supervise: {
        text: message,
        ...(told.scope && { scope: told.scope }),
        ...(told.directiveId && { directiveId: told.directiveId }),
        // The brief's page stays with a host-opened request, for a session that can't resume.
        ...(card.request?.origin && told.context && { context: told.context }),
        follows: { runId: last.id, ...(cliSessionId && { cliSessionId }) }
      }
    })
    run.requestId = cardId
    this.store.insertRun(run)
    this.store.upsertCard({
      id: cardId,
      kind: 'request',
      runId: run.id,
      accessId: work.access.id,
      createdAt: card.createdAt,
      update: ownerUpdate(message, run.createdAt)
    })
    this.notify('cards')
    this.notify('runs')
    void this.pump()
    return run
  }

  /**
   * The first turn on a request the host opened: your reply is its ask, the
   * host's updates before it are its thread, and the brief's page (on the
   * brief's request) rides along as data. It runs where the request is filed.
   */
  private firstReply(card: FamiliarCard, message: string): Run {
    const directiveId = card.request!.filing.directiveId
    const directive = this.store.getDirective(directiveId)
    const work = directive && this.store.getScope(directive.accessId, directive.id)
    if (!work) throw new Error("This request's directive is gone. Tell Familiar again instead.")
    const context = this.openedContext(card)
    const run = this.newRun(runIds(work), 'steer', null, {
      supervise: { text: message, directiveId, ...(context && { context }) }
    })
    run.requestId = card.id
    this.store.insertRun(run)
    this.store.upsertCard({
      id: card.id,
      kind: 'request',
      runId: run.id,
      accessId: work.access.id,
      createdAt: card.createdAt,
      update: ownerUpdate(message, run.createdAt)
    })
    this.notify('cards')
    this.notify('runs')
    void this.pump()
    return run
  }

  // ── Chat bridge (spec-familiar-sidekick §4.8) ──────────────────────────────

  /**
   * `kleron_familiar_handoff`: a chat agent opens a request under the chat
   * project's access. The text is the agent's, not the owner's, so the
   * request is untrusted (§4.4): its turn reads the text as data, and a named
   * directive must be one an untrusted request may be filed under.
   */
  chatHandoff(conversationId: string, input: ChatHandoffInput): { requestId: string } {
    const { access, directiveId } = this.handoffTarget(conversationId, input)
    const pins = (input.pins ?? []).slice(0, REQUEST_PINS_MAX)
    const context = pins
      .map((p) => `- ${p.kind}: ${p.ref}${p.note?.trim() ? ` (${oneLine(p.note, 200)})` : ''}`)
      .join('\n')
    const run = this.supervise({
      text: input.text,
      scope: { accessId: access.id },
      ...(directiveId && { directiveId }),
      origin: 'chat',
      conversationId,
      ...(context && { context }),
      contextPins: handoffContextPins(pins)
    })
    return { requestId: run.requestId! }
  }

  /** The access a chat's hand-off goes under, and the directive it named, checked for a chat. */
  private handoffTarget(
    conversationId: string,
    input: Pick<ChatHandoffInput, 'directive' | 'projectRoot'>
  ): { access: ProjectAccess; directiveId: string | undefined } {
    if (isFamiliarConversationId(conversationId)) {
      throw new Error('Hand-offs come from chats. A Familiar run reports on its own card.')
    }
    const access = input.projectRoot ? this.accessFor(input.projectRoot) : null
    if (!access) {
      throw new Error(
        `This chat's project has no ${this.displayName()} project access. Tell the owner to add one ` +
          `under ${this.displayName()} → Directives, then hand it off again.`
      )
    }
    let directiveId: string | undefined
    const wanted = input.directive?.trim().toLowerCase()
    if (wanted) {
      const directives = this.store.listDirectives(access.id)
      const named = directives.find(
        (d) => d.id.toLowerCase() === wanted || d.name.toLowerCase() === wanted
      )
      const allowed = filingCandidates(access, directives, directiveOf(this.store, access.id), true)
      if (!named || !allowed.some((d) => d.id === named.id)) {
        const names = allowed.map((d) => `"${d.name}"`).join(', ')
        throw new Error(
          `${named ? `A chat can't hand work to "${named.name}".` : `No work "${input.directive}".`} ` +
            `Pick one of ${names}, or leave directive out.`
        )
      }
      directiveId = named.id
    }
    return { access, directiveId }
  }

  /**
   * A hand-off with a `when` (spec-familiar-p3 P4, §4.2 "From chat"): a chat
   * agent can't spend unasked, so `once` and `recurring` both file a proposal
   * card under the directive, and nothing is scheduled until your Approve. A
   * `once` approved opens its request then, as this chat's hand-off.
   */
  chatSchedule(conversationId: string, input: ChatScheduleInput): ChatScheduleResult {
    const { access, directiveId } = this.handoffTarget(conversationId, input)
    const { when } = input
    const text = input.text.trim()
    if (!text) throw new Error('Say what the scheduled request asks.')
    if (text.length > REQUEST_JOB_TEXT_MAX) {
      throw new Error(`Keep a scheduled request under ${REQUEST_JOB_TEXT_MAX} characters.`)
    }
    const work = this.scopeOf(access, directiveId)
    const pins = handoffContextPins((input.pins ?? []).slice(0, REQUEST_PINS_MAX))
    const zone = when.zone?.trim() || work.directive.schedule?.timezone || systemTimeZone()
    if (!isTimeZone(zone)) throw new Error(`"${zone}" isn't a time zone Kleron knows.`)
    let proposal: FamiliarProposal
    if (when.kind === 'once') {
      const at = wallDateTimeToInstant(when.at, zone)
      if (at === null) {
        throw new Error(`Give "at" as a local date and time, YYYY-MM-DDTHH:MM, in ${zone}.`)
      }
      this.checkDeferredAt(at, `${when.at} in ${zone}`)
      proposal = {
        target: { kind: 'directive', id: work.directive.id },
        before: {},
        after: { deferred: { text, at, zone, pins, conversationId } },
        effect: 'loosen',
        status: 'pending'
      }
    } else {
      proposal = this.requestJobProposal(work, text, pins, when, zone)
    }
    const card = this.fileProposal(
      work,
      proposal,
      'host',
      `A chat agent asked for this, so it waits for your Approve. ${
        when.kind === 'once'
          ? 'Approve opens the request at that time'
          : 'Every fire opens a request'
      } under ${work.directive.name} and charges its budget.`,
      null
    )
    return {
      proposalId: card.id,
      schedule: describeProposal(proposal.before, proposal.after),
      directive: work.directive.name
    }
  }

  /** `kleron_familiar_result`: a request this chat handed off, as it stands now. */
  chatResult(conversationId: string, requestId: string): ChatRequestResult {
    const id = requestId.startsWith('request:') ? requestId : requestCardId(requestId)
    const card = this.store.getCard(id)
    if (card?.kind !== 'request' || card.request?.conversationId !== conversationId) {
      throw new Error(
        `No hand-off ${requestId} from this chat. Use the requestId the hand-off returned.`
      )
    }
    const runs = this.store.listRuns({ requestId: id })
    const started = runs.filter((r) => !isSupervisorRun(r))
    const has = (...states: RunState[]): boolean => runs.some((r) => states.includes(r.state))
    const state: ChatRequestResult['state'] = has('queued', 'running')
      ? 'working'
      : has('waiting-approval')
        ? 'waiting-approval'
        : has('parked')
          ? 'parked'
          : ((runs.find(isSupervisorRun)?.state as ChatRequestResult['state'] | undefined) ??
            'done')
    const said = card.updates.findLast((u) => u.author !== 'owner')
    const root = this.store.getAccess(card.accessId ?? '')?.projectRoot ?? null
    const runCards = started.flatMap((r) => this.store.getCard(runCardId(r.id)) ?? [])
    return {
      requestId: id,
      state,
      headline: said?.headline ?? 'Not answered yet',
      ...(said?.body && { body: said.body }),
      runs: started.map((r) => {
        const latest = this.store.getCard(runCardId(r.id))?.updates.at(-1)
        return {
          runId: r.id,
          title: this.goalTitle(r, root),
          state: r.state,
          ...(latest && { headline: latest.headline })
        }
      }),
      attachments: uniqueAttachments([card, ...runCards].flatMap((c) => cardAttachments(c)))
    }
  }

  /**
   * The scope a supervisor turn runs and bills under: the scoped run's or
   * access's, else the personal access. Without one, the only active
   * project access stands in; with several, the owner has to pick. A run or
   * chain scope keeps its own directive; otherwise `directiveId` picks one,
   * and the access's default stands in until filing lands.
   */
  private superviseScope(scope: SuperviseScope | undefined, directiveId?: string): RunScope {
    if (scope && 'runId' in scope) {
      const run = this.store.getRun(scope.runId)
      if (!run) throw new Error(`No Familiar run ${scope.runId}.`)
      if (isSupervisorRun(run)) throw new Error(SUPERVISOR_TARGET_REASON)
      const work = this.store.getScope(run.accessId, run.directiveId)
      if (!work) throw new Error(`Run ${run.id}'s directive is gone.`)
      return work
    }
    if (scope && 'chainId' in scope) {
      const ownership = this.store.getOwnership(this.chainOrThrow(scope.chainId).ownershipId)
      const work = ownership && this.store.getScope(ownership.accessId, ownership.directiveId)
      if (!work) throw new Error(`Chain ${scope.chainId}'s directive is gone.`)
      return work
    }
    if (scope) {
      const access = this.store.getAccess(scope.accessId)
      if (!access) throw new Error(`No Familiar project access ${scope.accessId}.`)
      return this.scopeOf(access, directiveId)
    }
    if (directiveId) {
      const access = this.store.getAccess(this.store.getDirective(directiveId)?.accessId ?? '')
      if (!access) throw new Error(`No Familiar directive ${directiveId}.`)
      return this.scopeOf(access, directiveId)
    }
    const personal = this.store.listAccesses({ kind: 'personal' })[0]
    if (personal) return this.scopeOf(personal)
    const active = this.store.listAccesses({ kind: 'project', status: 'active' })
    if (active.length === 1) return this.scopeOf(active[0])
    throw new Error(
      active.length
        ? 'Several project accesses could take this. Pin it to one with @directive, @access or @run.'
        : 'No active project access can take this. Approve one first.'
    )
  }

  /** Where a supervisor turn runs: its access's main checkout (read-only), or the personal folder. */
  private supervisorRoot(work: RunScope): string | null {
    return work.access.projectRoot ?? this.deps.personalRoot ?? null
  }

  /**
   * Change a run's lifecycle (`kleron_familiar_run_control`), through the
   * paths the inbox and board use. `pause` holds a queued run in the queue and
   * `resume` lets it go, or resumes a stopped run; `stop` cancels a live run
   * (it ends interrupted, so it can resume) or withdraws a queued one;
   * `requeue` resumes a stopped run or queues a fresh run of a finished one's
   * card or job; `prioritize` moves a queued run to the front.
   */
  controlRun(runId: string, action: RunControlAction): { runId: string; summary: string } {
    const run = this.store.getRun(runId)
    if (!run) throw new Error(`No Familiar run ${runId}.`)
    if (isSupervisorRun(run)) throw new Error(SUPERVISOR_TARGET_REASON)
    const rec = run.recovery ?? {}
    const live = this.active.get(runId)
    const stopped = RESUMABLE.has(run.state) && !rec.resolution
    const done = (summary: string, id = runId): { runId: string; summary: string } => {
      this.notify('runs')
      void this.pump()
      return { runId: id, summary }
    }
    // Back in the queue's usual order: unpaused, unprioritized, then `patch`.
    const requeued = (patch: Partial<RecoveryRecord>): void => {
      const { held: _h, priority: _p, stopReason, ...kept } = rec
      void _h
      void _p
      const waited = stopReason && stopReason !== HELD_REASON ? { stopReason } : {}
      this.store.updateRun(runId, { recovery: { ...kept, ...waited, ...patch } })
    }
    switch (action) {
      case 'pause':
        if (live || run.state !== 'queued') {
          throw new Error(
            `Run ${runId} is ${run.state}: only a queued run can be paused. Stop it instead; ` +
              'a stopped run can resume later.'
          )
        }
        if (rec.held) return { runId, summary: 'It was already paused.' }
        this.store.updateRun(runId, {
          recovery: { ...rec, held: true, stopReason: HELD_REASON }
        })
        return done('Paused it: it stays queued until resumed.')
      case 'resume':
        if (run.state === 'queued' && !live) {
          if (!rec.held) return { runId, summary: 'It was already queued.' }
          requeued({})
          return done('Let it start again.')
        }
        if (stopped) {
          const next = this.resume(runId)
          return done(`Resumed it as run ${next.id}.`, next.id)
        }
        throw new Error(`Run ${runId} is ${rec.resolution ?? run.state}, so it can't be resumed.`)
      case 'stop':
        if (live) {
          live.stopReason = STOPPED_REASON
          live.abort.abort()
          return done('Stopped it. It can resume later.')
        }
        if (run.state === 'queued') {
          const { held: _h, priority: _p, stopReason: _s, ...kept } = rec
          void _h
          void _p
          void _s
          this.store.updateRun(runId, {
            state: 'interrupted',
            finishedAt: this.now(),
            recovery: { ...kept, stage: 'queued', stopReason: STOPPED_REASON }
          })
          this.notify('inbox')
          this.notify('status')
          this.chainRunSettled(run)
          return done('Stopped it before it started. It can resume later.')
        }
        throw new Error(`Run ${runId} is ${run.state} already: there is nothing to stop.`)
      case 'requeue':
        if (run.state === 'queued' && !live) {
          requeued({})
          return done('Put it back in line, in its usual order.')
        }
        if (stopped) {
          const next = this.resume(runId)
          return done(`Requeued it as run ${next.id}.`, next.id)
        }
        return this.rerun(run)
      case 'prioritize':
        if (live || run.state !== 'queued') {
          throw new Error(`Run ${runId} is ${run.state}: only a queued run can go first.`)
        }
        requeued({ priority: this.now() })
        return done('Moved it to the front of the queue.')
    }
  }

  /** A fresh run of a finished run's card or upkeep job (`requeue`). */
  private rerun(run: Run): { runId: string; summary: string } {
    if (run.state !== 'done' && run.state !== 'failed') {
      throw new Error(
        `Run ${run.id} is ${run.recovery?.resolution ?? run.state}: requeue it later.`
      )
    }
    if (run.recovery?.chain) {
      throw new Error('A chain step runs again through its chain: use Retry on the chain card.')
    }
    let next: Run
    if (run.job) {
      next = this.submitUpkeep({
        accessId: run.accessId,
        directiveId: run.directiveId,
        job: run.job
      })
    } else if (run.recovery?.goal) {
      next = this.queueSidekick(
        { accessId: run.accessId, directiveId: run.directiveId },
        run.recovery.goal,
        run.requestId
      )
    } else {
      const root = this.store.getAccess(run.accessId)?.projectRoot
      if (!root || !run.goalRef) throw new Error(`Run ${run.id} has no card or job to run again.`)
      next = this.submitGoal({
        projectRoot: root,
        taskId: run.goalRef,
        directiveId: run.directiveId
      })
    }
    return { runId: next.id, summary: `Queued run ${next.id} to do it again.` }
  }

  /**
   * Set a run's overrides (S10): instructions its prompt reads ahead of the
   * directive's, a daily $ cap in place of the access's, a wall-clock limit or
   * an agent. They merge with what it has, take effect from its next start,
   * and pass to its resume runs only, so they end with its resume chain.
   */
  setRunOverrides(
    runId: string,
    patch: Partial<Omit<RunOverrides, 'setByCardId'>>,
    cardId: string
  ): RunOverrides {
    const run = this.store.getRun(runId)
    if (!run) throw new Error(`No Familiar run ${runId}.`)
    if (isSupervisorRun(run)) throw new Error(SUPERVISOR_TARGET_REASON)
    if (!OVERRIDABLE.has(run.state) || run.recovery?.resolution) {
      throw new Error(
        `Run ${runId} is ${run.recovery?.resolution ?? run.state}, and overrides end with a run. ` +
          'Requeue it first.'
      )
    }
    const clean: Partial<RunOverrides> = {}
    if (patch.instructions !== undefined) {
      const text = patch.instructions.trim()
      if (text.length > STEER_MAX_CHARS) {
        throw new Error(`Keep the instructions under ${STEER_MAX_CHARS} characters.`)
      }
      clean.instructions = text
    }
    if (patch.capUsd !== undefined) {
      if (!Number.isFinite(patch.capUsd) || patch.capUsd <= 0) {
        throw new Error('A run cap is a dollar amount above 0.')
      }
      clean.capUsd = patch.capUsd
    }
    if (patch.timeoutMinutes !== undefined) {
      const minutes = Math.round(patch.timeoutMinutes)
      if (!(minutes >= 1 && minutes <= OVERRIDE_TIMEOUT_MAX_MINUTES)) {
        throw new Error(`A run's time limit is 1 to ${OVERRIDE_TIMEOUT_MAX_MINUTES} minutes.`)
      }
      clean.timeoutMinutes = minutes
    }
    if (patch.agentId !== undefined) {
      const checked = checkAgent({ id: patch.agentId }, this.verified)
      if (!checked.ok) throw new Error(`Can't switch it to ${patch.agentId}: ${checked.reason}.`)
      clean.agentId = checked.agent.id
    }
    const fields = Object.keys(clean)
    if (!fields.length)
      throw new Error('Say what to change: instructions, a cap, a time limit or an agent.')
    const merged: RunOverrides = { ...run.overrides, ...clean, setByCardId: cardId }
    // An empty instruction clears the one before.
    if (!merged.instructions) delete merged.instructions
    this.store.updateRun(runId, { overrides: merged })
    this.store.appendRunEvent(runId, { type: 'familiar:override', fields, cardId }, this.now())
    this.audit({
      action: 'run-override',
      tool: 'familiar:override',
      payloadHash: payloadHash(stableJson(clean)),
      approvalId: null,
      runId,
      result: 'ok',
      detail: fields.join(', ')
    })
    this.notify('runs')
    return merged
  }

  /**
   * Throw away a stopped run's branch: reset the worktree off it, delete it,
   * unbind its card and expire its pending approvals.
   */
  async discard(runId: string): Promise<void> {
    const run = this.store.getRun(runId)
    if (!run) throw new Error(`No Familiar run ${runId}.`)
    if (!DISCARDABLE.has(run.state) || run.recovery?.resolution) {
      throw new Error(`Run ${runId} is ${run.state} and can't be discarded.`)
    }
    const root = this.store.getAccess(run.accessId)?.projectRoot ?? null
    if (root && this.leases.has(root)) {
      throw new Error('A Familiar run is using the worktree right now. Try again when it finishes.')
    }
    if (root) this.leases.set(root, `discard:${runId}`)
    try {
      const branch = run.recovery?.branch
      // A land run's branch is the phase branch, which holds the whole landing: keep it.
      if (root && branch && run.worktree && !run.recovery?.land) {
        await this.deps.git.discard(root, run.worktree, branch)
        this.deps.bindings.discarded(root, branch)
      }
      for (const approval of this.store.listApprovals({ runId, status: 'pending' })) {
        if (this.store.decideApproval(approval.id, 'expired', this.now())) {
          this.reflectDecision(approval.id)
        }
      }
      this.store.updateRun(runId, { recovery: { ...run.recovery, resolution: 'discarded' } })
    } finally {
      if (root) this.leases.delete(root)
    }
    this.notify('runs')
    this.notify('inbox')
    this.notify('status')
    this.leaveChain(run)
    void this.pump()
  }

  /**
   * Hand a stopped run to a new chat (§13 Q6). The chat takes the card and the
   * Familiar worktree on the run's branch, and holds the writer lease until you
   * unassign it. The renderer creates the conversation; `conversationId` is it.
   * Pending approvals expire, so none can resume Familiar behind your chat.
   */
  async continueInChat(
    runId: string,
    input: { conversationId: string; openProject: string | null }
  ): Promise<ContinueInChatPlan> {
    const run = this.store.getRun(runId)
    if (!run) throw new Error(`No Familiar run ${runId}.`)
    if (!CONTINUABLE.has(run.state)) {
      throw new Error(`Run ${runId} is ${run.state}. Continue it in chat once it stops.`)
    }
    if (run.recovery?.resolution === 'discarded') throw new Error('This run was discarded.')
    if (run.recovery?.resolution === 'resumed') {
      throw new Error('A resume run took this one over. Continue that run instead.')
    }
    const root = this.store.getAccess(run.accessId)?.projectRoot ?? null
    if (!root) throw new Error("This run's project access has no project.")
    // A chat lives in its project's chat.db, next to the card binding.
    if (input.openProject !== root) {
      throw new Error(`Open ${root} first: a run continues in a chat of its own project.`)
    }
    const taskId = run.goalRef
    const branch = run.recovery?.branch
    if (!taskId || !branch)
      throw new Error('This run never cut a branch, so there is nothing to continue.')
    const held = this.deps.bindings.get(root, taskId)
    if (held?.conversationId && !isFamiliarConversationId(held.conversationId)) {
      throw new Error('A chat already holds this card. Open that chat instead.')
    }
    if (this.leases.has(root)) {
      throw new Error('A Familiar run is using the worktree right now. Try again when it finishes.')
    }
    if (!(await this.deps.git.branchExists(root, branch))) {
      throw new Error(
        `Branch ${branch} no longer exists: it was discarded, or deleted after its PR merged.`
      )
    }

    this.leases.set(root, `continue:${runId}`)
    let cwd: string
    let diff: string
    try {
      cwd = await this.deps.git.ensureWorktree(root)
      const base = run.recovery?.base ?? (await this.deps.git.head(root))
      try {
        await this.deps.git.checkout(cwd, branch, base)
      } catch (err) {
        if (err instanceof DirtyWorktreeError) {
          throw new Error(`${err.message}, left by another run. Resume or discard that run first.`)
        }
        throw err
      }
      diff = await this.deps.git.patch(cwd, base).catch(() => '') // diff is context only: empty when git can't make one
      this.deps.bindings.bind(root, {
        taskId,
        worktreeId: worktreeIdForBranch(branch),
        conversationId: input.conversationId
      })
    } finally {
      this.leases.delete(root)
    }

    const expired: string[] = []
    for (const approval of this.store.listApprovals({ runId, status: 'pending' })) {
      this.settle(approval, 'expired')
      expired.push(approval.summary)
    }
    const recovery = run.recovery ?? {}
    this.store.updateRun(runId, {
      recovery: { ...recovery, resolution: 'continued', continuedIn: input.conversationId }
    })

    const agentId = recovery.agentId ?? FAMILIAR_DEFAULT_AGENT_ID
    const brand = resolveLocalAgent(agentId).brand
    const clipped = diff.length > CONTINUE_DIFF_MAX_CHARS
    this.notify('runs')
    this.notify('inbox')
    this.notify('status')
    this.leaveChain(run)
    return {
      projectRoot: root,
      taskId,
      cwd,
      branch,
      worktreeId: worktreeIdForBranch(branch),
      agentId,
      brand,
      fork:
        canForkSession(brand) && recovery.cliSessionId
          ? { sessionId: recovery.cliSessionId }
          : null,
      seed: {
        summary: run.summary,
        state: run.state,
        stopReason: recovery.stopReason ?? null,
        notes: recovery.notes ?? [],
        commits: recovery.commits ?? [],
        dirtyFiles: recovery.dirtyFiles ?? [],
        diff: clipped ? diff.slice(0, CONTINUE_DIFF_MAX_CHARS) : diff,
        diffClipped: clipped,
        expiredApprovals: expired
      }
    }
  }

  /** A chat you continued a run in holds the shared worktree until you unassign it. */
  private chatHoldsWorktree(root: string): boolean {
    return this.deps.bindings
      .list(root)
      .some(
        (b) =>
          isFamiliarWorktreeId(b.worktreeId) &&
          !!b.conversationId &&
          !isFamiliarConversationId(b.conversationId)
      )
  }

  // ── Approvals (D13, D14) ─────────────────────────────────────────────────

  /**
   * Approve a pending approval and hand its one-shot grant to the run: a live
   * run's gate takes it at once and its session is told, a queued run starts
   * with it, and a stopped run gets a `resume` run holding it once nothing
   * else it asked for waits on you. The grant's id is the approval's, so the
   * audit line of the call it passes names the approval.
   */
  approve(approvalId: string, via?: ApprovalVia): Approval {
    const approval = this.pendingApproval(approvalId)
    const run = this.store.getRun(approval.runId)
    const live = this.active.get(approval.runId)
    const resumable = !!run && RESUMABLE.has(run.state) && !run.recovery?.resolution
    if (!live && run?.state !== 'queued' && !resumable) {
      this.settle(approval, 'expired')
      throw new Error(
        `Run ${approval.runId} has already ended, so approval #${approvalId} expired. ` +
          'Assign the card to Familiar again to retry.'
      )
    }
    this.settle(approval, 'approved', via)
    const grant: PolicyGrant = { ...approval.grant, id: approval.id }
    if (live) {
      live.grants.set(grant.id, grant)
      live.policy?.addGrant(grant)
      live.lateGrants.add(grant.id)
      // Told now, the session uses it in this run instead of a resume after it.
      if (canSteerLive(live.brand)) {
        this.deps.executors
          .resolve(EXECUTOR_IDS.LOCAL_AGENT)
          .steer?.(approval.runId, approvedTurn([this.describeGrant(grant)]))
      }
    } else if (run!.state === 'queued') {
      this.startGrants.set(run!.id, [...(this.startGrants.get(run!.id) ?? []), grant])
    } else {
      this.resumeWhenDecided(run!.id, grant)
    }
    return this.store.getApproval(approvalId)!
  }

  /**
   * Deny a pending approval. The run stays as it is: carrying on, or
   * `waiting-approval`, unless a stopped run waited only on this with others
   * approved; then it resumes with those.
   */
  deny(approvalId: string, via?: ApprovalVia): Approval {
    const approval = this.pendingApproval(approvalId)
    this.settle(approval, 'denied', via)
    this.resumeWhenDecided(approval.runId)
    return this.store.getApproval(approvalId)!
  }

  /**
   * Resume a stopped run once nothing it asked for is pending, with every grant
   * approved since it stopped, so approving several asks one by one makes one
   * resume. Without a stop time only `approved`, the grant just given, can be
   * known unused.
   */
  private resumeWhenDecided(runId: string, approved?: PolicyGrant): void {
    const run = this.store.getRun(runId)
    if (!run || this.active.has(runId) || !RESUMABLE.has(run.state) || run.recovery?.resolution) {
      return
    }
    if (this.store.listApprovals({ runId, status: 'pending' }).length) return
    const stoppedAt = run.finishedAt
    const grants =
      stoppedAt == null
        ? approved
          ? [approved]
          : []
        : this.store
            .listApprovals({ runId, status: 'approved' })
            .filter((a) => (a.decidedAt ?? 0) >= stoppedAt)
            .map((a): PolicyGrant => ({ ...a.grant, id: a.id }))
    if (grants.length) this.resumeOnApproval(run, grants)
  }

  /**
   * Resume a run that approvals let go, unless approvals have already
   * resumed it `familiar.maxApprovalResumes` times in a row. Then it parks
   * for you, holding the grants, so a run that asks again on every resume
   * (a check command it rewrites each time) can't go round on its own.
   */
  private resumeOnApproval(run: Run, grants: PolicyGrant[]): void {
    const max = Math.max(1, Math.floor(this.deps.settings()['familiar.maxApprovalResumes'] ?? 3))
    const count = run.recovery?.approvalResumes ?? 0
    if (count < max) {
      this.resume(run.id, { grants, approval: true })
      return
    }
    const reason =
      `Approvals resumed it ${count} times in a row and it asked again each time, ` +
      'so it stopped instead of going round. See what it keeps asking for, then ' +
      'resume it (it keeps what you approved) or discard it'
    this.park(
      { ...run, recovery: { ...run.recovery, heldGrants: grants } },
      reason,
      'approval-loop'
    )
  }

  /** Expire approvals older than `familiar.approvalExpiryHours`. Returns how many. */
  expireApprovals(): number {
    if (this.stopped) return 0
    const cutoff = this.now() - this.expiryMs()
    const runs = new Set<string>()
    let n = 0
    for (const approval of this.store.listApprovals({ status: 'pending' })) {
      if (approval.createdAt > cutoff) continue
      this.settle(approval, 'expired')
      runs.add(approval.runId)
      n++
    }
    // One that expired may have been all a stopped run still waited on.
    for (const runId of runs) this.resumeWhenDecided(runId)
    return n
  }

  private expiryMs(): number {
    return Math.max(1, this.deps.settings()['familiar.approvalExpiryHours']) * 3_600_000
  }

  /** A pending approval, or why it can't be decided (expiring a stale one on the way). */
  private pendingApproval(approvalId: string): Approval {
    const approval = this.store.getApproval(approvalId)
    if (!approval) throw new Error(`No Familiar approval #${approvalId}.`)
    if (approval.status !== 'pending') {
      throw new Error(`Approval #${approvalId} is already ${approval.status}.`)
    }
    if (approval.createdAt <= this.now() - this.expiryMs()) {
      this.settle(approval, 'expired')
      throw new Error(`Approval #${approvalId} expired before it was decided.`)
    }
    return approval
  }

  private settle(
    approval: Approval,
    status: Exclude<ApprovalStatus, 'pending'>,
    via?: ApprovalVia
  ): void {
    if (!this.store.decideApproval(approval.id, status, this.now())) return
    this.store.appendRunEvent(
      approval.runId,
      { type: 'familiar:approval', approvalId: approval.id, decision: status, ...(via && { via }) },
      this.now()
    )
    this.reflectDecision(approval.id, via)
    this.notify('inbox')
    this.notify('status')
  }

  /** Tell the chat app an approval was decided, so its message shows it (C12). */
  private reflectDecision(approvalId: string, via?: ApprovalVia): void {
    const decided = this.deps.approvalDecided && this.store.getApproval(approvalId)
    if (decided) this.deps.approvalDecided!(decided, via)
  }

  /** A newly queued approval: tell the owner (D21). */
  private announceApproval(approval: Approval): void {
    this.notify('inbox')
    this.notify('status')
    this.alert({
      kind: 'approval',
      title: `${this.displayName()} needs your approval`,
      body: approval.summary,
      itemId: `approval:${approval.id}`,
      push: 'approval',
      ...this.runAccess(approval.runId)
    })
  }

  // ── Restart (§8, D20) ──────────────────────────────────────────────────────

  /**
   * Startup: every run still `running` was cut off by a quit or crash. Mark it
   * `interrupted` with what its worktree holds now. The inbox offers Resume,
   * Discard and Open; nothing resumes on its own.
   */
  async recover(): Promise<void> {
    const cutOff = this.store.listRuns({ states: ['running'] })
    for (const run of cutOff) {
      const rec = run.recovery ?? {}
      if (rec.executor === HOST_EXECUTOR) {
        // An upkeep check the host ran: nothing to resume, the next slot runs it again.
        this.store.updateRun(run.id, {
          state: 'failed',
          finishedAt: this.now(),
          recovery: { ...rec, stage: 'interrupted', stopReason: 'Kleron stopped during the check' }
        })
        continue
      }
      if (rec.supervise) {
        // A Tell Familiar… turn isn't resumed: the owner asks again.
        this.store.updateRun(run.id, {
          state: 'failed',
          finishedAt: this.now(),
          recovery: { ...rec, stage: 'interrupted', stopReason: 'Kleron stopped during the turn' }
        })
        continue
      }
      const state = run.worktree
        ? await this.deps.git.inspect(run.worktree, rec.base).catch(() => null) // the worktree may be gone after the restart: recorded without git facts
        : null
      if (this.stopped) return
      this.store.updateRun(run.id, {
        state: 'interrupted',
        finishedAt: this.now(),
        recovery: {
          ...rec,
          stage: 'interrupted',
          ...(state && { commits: state.commits, dirtyFiles: state.dirtyFiles }),
          stopReason: RESTART_REASON
        }
      })
    }
    if (cutOff.length) {
      this.notify('runs')
      this.notify('inbox')
      this.notify('status')
    }
  }

  // ── Admission ──────────────────────────────────────────────────────────────

  /** Start every queued run that may start, oldest first. Safe to call any time. */
  pump(): Promise<void> {
    if (this.stopped) return Promise.resolve()
    if (this.pumping) {
      this.pumpAgain = true
      return this.pumping
    }
    this.pumping = (async () => {
      do {
        this.pumpAgain = false
        await this.pumpOnce()
      } while (this.pumpAgain && !this.stopped)
    })().finally(() => {
      this.pumping = null
      // Asked for after the loop's last check, as host work freed the lease: run it now.
      if (this.pumpAgain && !this.stopped) void this.pump()
    })
    return this.pumping
  }

  private async pumpOnce(): Promise<void> {
    if (this.draining) return
    // Oldest first, after supervisor turns (the owner is waiting) and runs the owner put first.
    const queued = this.store
      .listRuns({ states: ['queued'] })
      .reverse()
      .sort(
        (a, b) =>
          Number(isSupervisorRun(b)) - Number(isSupervisorRun(a)) ||
          (b.recovery?.priority ?? 0) - (a.recovery?.priority ?? 0)
      )
    for (const run of queued) {
      if (this.stopped || this.draining) return
      if (run.recovery?.held) {
        this.noteWaiting(run, HELD_REASON)
        continue
      }
      // Jev is still filing its request; it starts once it knows its directive.
      if (this.filings.has(run.id)) continue
      // A supervisor turn takes no run slot: it is short, and holds no lease.
      if (!isSupervisorRun(run) && this.workerSlotsFull()) {
        this.noteWaiting(run, 'Waiting for a free run slot')
        continue
      }
      const work = this.store.getScope(run.accessId, run.directiveId)
      if (!work) continue
      const verdict = await this.admit(work, run)
      if (this.stopped) return
      // Unassigned while admission awaited.
      if (this.store.getRun(run.id)?.state !== 'queued') continue
      if (verdict.kind === 'wait') this.noteWaiting(run, verdict.reason)
      else if (verdict.kind === 'park') this.park(run, verdict.reason, verdict.stage)
      else this.launch(run, work, verdict)
    }
  }

  /** Every run slot (`familiar.maxConcurrentRuns`) is taken by a run other than a supervisor turn. */
  private workerSlotsFull(): boolean {
    let workers = 0
    for (const a of this.active.values()) if (!a.supervisor) workers++
    return workers >= Math.max(1, this.deps.settings()['familiar.maxConcurrentRuns'])
  }

  /** The run's agent: an override's (S10) first, else `resolveRunAgent`'s pick. */
  private pickAgent(work: RunScope, run: Run, card: KanbanCard | null): PickedAgent {
    const forced = run.overrides?.agentId
    if (forced) {
      const checked = checkAgent({ id: forced }, this.verified)
      return checked.ok ? checked : { ok: false, reason: `The run's override: ${checked.reason}` }
    }
    return resolveRunAgent({ run, work, card, verified: this.verified })
  }

  /**
   * A supervisor turn's admission (S9): the directive's agent, billed to its cap,
   * and none of a worker's checks. It takes no lease and touches no project,
   * so the claim check and the gh preflight don't apply; a paused access still
   * hears its owner.
   */
  private async admitSupervisor(work: RunScope, run: Run): Promise<Admission> {
    if (scopeStatus(work) === 'draft') {
      return {
        kind: 'park',
        reason: 'Approve the project access first: a Tell Familiar… turn bills to it'
      }
    }
    if (!this.supervisorRoot(work)) {
      return { kind: 'park', reason: 'The personal access has no folder in this build' }
    }
    // A landing coordinator works in the Familiar worktree, like any writer.
    if (coordinateOf(run)?.cause === 'landing') {
      const root = work.access.projectRoot!
      if (this.leases.has(root)) {
        return { kind: 'wait', reason: 'Waiting for the project writer lease' }
      }
      if (this.chatHoldsWorktree(root)) return { kind: 'wait', reason: CHAT_HOLDS_REASON }
    }
    // OQ5: the turn runs on its access's agent, so a directive that picks a small model
    // for its runs doesn't also get a weak supervisor.
    const onAccess = { ...work, directive: { ...work.directive, agent: undefined } }
    const picked = this.pickAgent(onAccess, run, null)
    if (!picked.ok) return { kind: 'park', reason: agentReason(picked.reason) }
    // A routed directive's turn runs on its fixed agent: it is short, and the router reads cards.
    const choice = 'route' in picked ? checkAgent(picked.route.fallback, this.verified) : picked
    if (!choice.ok) return { kind: 'park', reason: agentReason(choice.reason) }
    const billing = await this.billingFor(work, choice.agent.brand, this.capSpent(work, run))
    if (billing.kind !== 'start') return billing
    return { ...billing, agent: choice.agent }
  }

  private async admit(work: RunScope, run: Run): Promise<Admission> {
    if (isSupervisorRun(run)) return this.admitSupervisor(work, run)
    if (scopeStatus(work) !== 'active')
      return { kind: 'wait', reason: 'The directive or its project access is not active' }
    const root = work.access.projectRoot
    if (work.access.kind !== 'project' || !root) {
      return { kind: 'park', reason: 'Only project accesses run cards' }
    }
    // A PM-only run touches no worktree, so it needs no writer lease (§4.5).
    if (usesWorktree(run)) {
      if (this.leases.has(root)) {
        return { kind: 'wait', reason: 'Waiting for the project writer lease' }
      }
      if (this.chatHoldsWorktree(root)) return { kind: 'wait', reason: CHAT_HOLDS_REASON }
    }
    const runsHold = this.runsUsedUp(work)
    if (runsHold) return { kind: 'wait', reason: runsHold }
    const chainHold = this.chainHold(run)
    if (chainHold) return { kind: 'wait', reason: chainHold }
    // The run's own brand drives the quota, billing and gate checks below.
    const card = run.goalRef && !run.job ? this.deps.readCard(root, run.goalRef) : null
    const picked = this.pickAgent(work, run, card)
    if (!picked.ok) return { kind: 'park', reason: agentReason(picked.reason) }
    // A routed run asks the router first, so its model's brand drives the checks (WS31-27).
    let agent: RunAgent
    let routed: Extract<RoutedAgent, { ok: true }> | undefined
    if ('route' in picked) {
      const r = await this.routeRun(work, run, card, picked.route)
      if (!r.ok) return { kind: 'park', reason: agentReason(r.reason) }
      routed = r
      agent = r.agent
    } else {
      agent = picked.agent
    }
    const billing = await this.billingFor(work, agent.brand, this.capSpent(work, run))
    if (billing.kind !== 'start') return billing
    // §13 Q3: a run that may push needs a working `gh` sign-in.
    if (this.deps.ghAuthStatus && this.mayUseGitHub(work, run)) {
      const gh = await this.deps.ghAuthStatus(root)
      if (!gh.ok) return { kind: 'park', reason: ghReason(gh.error), stage: 'preflight' }
    }
    // Checked last, right before the run would touch the project (§14.4).
    if (this.deps.isClaimedByOther(root)) return { kind: 'park', reason: CLAIM_REASON }
    return { ...billing, agent, ...(routed && { route: routed.route, notes: routed.notes }) }
  }

  private get verified(): readonly AgentBrand[] {
    return this.deps.verifiedBrands ?? FAMILIAR_VERIFIED_BRANDS
  }

  /**
   * Why the access's paid budget holds new paid work today, or null. A run's
   * `capUsd` override stands in for the access's daily cap (S10). A
   * directive's own cap holds its runs too, whichever is reached first (SK6).
   */
  private capSpent(work: RunScope, run?: Pick<Run, 'overrides'>): string | null {
    const cap = run?.overrides?.capUsd ?? this.allowanceFor(work).dailyCapUsd
    const ledger = this.store.getLedger(work.access.id, this.today())
    if (cap > 0 && ledger.spendUsd >= cap) return `Today's $${cap.toFixed(2)} paid budget is spent`
    const own = this.directiveBudget(work)
    const ownCap = own?.budget.dailyCapUsd
    if (own && ownCap !== undefined && own.ledger.spendUsd >= ownCap) {
      return `${own.name}'s $${ownCap.toFixed(2)} paid budget for today is spent`
    }
    return null
  }

  /** Why today's runs are used up for the access, or its directive's own runs (SK6); null if not. */
  private runsUsedUp(work: RunScope): string | null {
    const { runsPerDay } = this.allowanceFor(work)
    if (runsPerDay > 0 && this.store.getLedger(work.access.id, this.today()).runs >= runsPerDay) {
      return `Today's ${runsPerDay} runs are used up`
    }
    const own = this.directiveBudget(work)
    const ownRuns = own?.budget.runsPerDay
    if (own && ownRuns !== undefined && own.ledger.runs >= ownRuns) {
      return `${own.name}'s ${ownRuns} runs for today are used up`
    }
    return null
  }

  /** The directive's sub-budget and today's draw on it; null when it has none. */
  private directiveBudget(
    work: RunScope
  ): { name: string; budget: NonNullable<Directive['budget']>; ledger: LedgerEntry } | null {
    const directive = work.directive.id ? this.store.getDirective(work.directive.id) : null
    if (!directive?.budget) return null
    return {
      name: `"${directive.name}"`,
      budget: directive.budget,
      ledger: this.store.getLedger(directive.id, this.today())
    }
  }

  /**
   * Ask the directive's routing profile for a routed run's model (WS31-27), with
   * the run kind's hints. A router that's missing, off or out of candidates
   * falls back to the fixed agent.
   */
  private async routeRun(
    work: RunScope,
    run: Run,
    card: KanbanCard | null,
    choice: RouteChoice
  ): Promise<RoutedAgent> {
    const hints = runRouteHints({
      run,
      card,
      ...(run.job && { template: this.deps.upkeep?.routeHints?.(run.job.templateId) })
    })
    const prompt = run.job
      ? `Upkeep: ${run.job.title}. Read the repository and report findings; change nothing.`
      : run.recovery?.land
        ? 'Push a branch and open a pull request with a prepared title and body; change nothing.'
        : card
          ? `${card.title}\n\n${card.body}`
          : run.recovery?.goal
            ? `${run.recovery.goal.title}\n\n${run.recovery.goal.brief}`
            : `Goal ${run.goalRef ?? run.id}`
    let result: FamiliarRouteResult | null = null
    if (this.deps.route) {
      try {
        result = await this.deps.route({
          profile: scopeProfile(work),
          prompt,
          hints,
          refuse: (id, caps) => refuseRouteCandidate(id, caps, this.verified)
        })
      } catch (err) {
        // surfaced: becomes an ok:false route result whose reasons the caller reports
        result = { ok: false, profile: scopeProfile(work), reasons: [errorText(err)] }
      }
    }
    return routedRunAgent(result, choice, this.verified)
  }

  /**
   * The paid-spend and quota checks, and what a Claude run bills (WS31-25). An
   * API-billed run skips the quota reserve and answers to the daily $ cap, like
   * the paid HTTP brands; `overflow` bills the key only once a subscription
   * window is past the reserve, and waits as `subscription` does without one.
   */
  private async billingFor(
    work: RunScope,
    brand: AgentBrand,
    capSpent: string | null
  ): Promise<Billing> {
    const mode = brand === 'claude' ? claudeBillingOf(work.access.allowance) : null
    const keySet = this.deps.anthropicKeySet?.() ?? false
    if (mode === 'api') {
      if (!keySet) return { kind: 'park', reason: API_KEY_MISSING_REASON }
      if (capSpent) return { kind: 'wait', reason: capSpent }
      return { kind: 'start', billing: 'api' }
    }
    if (capSpent && mode !== 'overflow') return { kind: 'wait', reason: capSpent }
    const quota = await this.quotaBlock(brand)
    if (!mode) return quota ? { kind: 'wait', reason: quota } : { kind: 'start' }
    if (!quota) return { kind: 'start', billing: 'subscription' }
    if (mode === 'overflow' && keySet) {
      if (capSpent) return { kind: 'wait', reason: `${quota}. ${capSpent}` }
      return { kind: 'start', billing: 'api' }
    }
    return { kind: 'wait', reason: quota }
  }

  /** Krew D26–D29: hold a run while a subscription window is past the reserve. */
  private async quotaBlock(brand: AgentBrand): Promise<string | null> {
    if (!this.deps.usage || PAID_HTTP_BRANDS.has(brand)) return null
    let snapshot: ProviderUsageSnapshot | null
    try {
      snapshot = await this.deps.usage.get(brand)
    } catch (err) {
      // D28: an unreadable meter allows bounded work, with a warning.
      console.warn('[familiar] quota reading failed; running without the reserve check', err)
      return null
    }
    // D29: windows from the last good reading still count when a refresh failed.
    const hot = snapshot?.windows.find((w) => w.percentUsed >= QUOTA_RESERVE_PERCENT)
    return hot
      ? `Waiting for ${brand} quota: ${hot.label} is at ${Math.round(hot.percentUsed)}% ` +
          `(reserve starts at ${QUOTA_RESERVE_PERCENT}%)`
      : null
  }

  /** The access's allowance, with `familiar.*` defaults for unset fields. */
  private allowanceFor(work: RunScope): AccessAllowance {
    const s = this.deps.settings()
    const a = work.access.allowance
    return {
      runsPerDay: a.runsPerDay,
      runTimeoutMinutes:
        a.runTimeoutMinutes > 0 ? a.runTimeoutMinutes : s['familiar.runTimeoutMinutes'],
      dailyCapUsd: a.dailyCapUsd > 0 ? a.dailyCapUsd : s['familiar.defaultDailyCapUsd']
    }
  }

  /**
   * Say why a queued run waits, writing only when the reason changes. A chain
   * step's chain waits with it.
   */
  private noteWaiting(run: Run, reason: string): void {
    if (run.recovery?.stopReason === reason) return
    this.store.updateRun(run.id, { recovery: { ...run.recovery, stopReason: reason } })
    this.notify('runs')
    const chain = this.stepChain(run)
    if (chain && ADVANCING_CHAIN.includes(chain.status)) this.holdChain(chain, reason)
  }

  private mayUseGitHub(work: RunScope, run: Run): boolean {
    const runTiers = runTiersFor(run)
    return GITHUB_CLASSES.some((c) => tierFor(c, scopeTiers(work), runTiers) !== 'never')
  }

  private park(run: Run, reason: string, stage = 'admission'): void {
    this.store.updateRun(run.id, {
      state: 'parked',
      finishedAt: this.now(),
      recovery: { ...run.recovery, stage, stopReason: reason }
    })
    this.notify('runs')
    this.notify('inbox')
    this.announceBlocked(run.id, reason)
    this.chainRunSettled(run)
  }

  /** A run ended blocked on something other than an approval (D21). */
  private announceBlocked(runId: string, reason: string): void {
    this.alert({
      kind: 'blocked',
      title: `${this.displayName()} is blocked`,
      body: reason,
      itemId: `run:${runId}`,
      push: 'parked',
      ...this.runAccess(runId)
    })
  }

  /** The access a run bills to, as a notice's `accessId`, so its channels decide push. */
  private runAccess(runId: string): Pick<FamiliarNotice, 'accessId'> {
    const accessId = this.store.getRun(runId)?.accessId
    return accessId ? { accessId } : {}
  }

  /**
   * Push-only word on how a run ended (spec-familiar-p3 §4.5): a run that
   * failed, unless it's a chain step (its chain parks and says so), and a
   * request whose runs have all finished. A `report`, so the desktop only
   * counts it.
   */
  private announceEnd(run: Run, state: RunState, reason?: string): void {
    if (state === 'failed' && !run.recovery?.chain) {
      this.alert({
        kind: 'report',
        title: `${this.displayName()}: a run failed`,
        body: reason ?? 'It stopped without finishing.',
        itemId: `run:${run.id}`,
        push: 'parked',
        accessId: run.accessId
      })
      return
    }
    if (state !== 'done' || !run.requestId) return
    const open = this.store
      .listRuns({ requestId: run.requestId })
      .some((r) => r.id !== run.id && r.state !== 'done' && r.state !== 'failed')
    if (open) return
    this.alert({
      kind: 'report',
      title: `${this.displayName()} finished a request`,
      body: 'Its runs have all finished. Read the reply on its card.',
      itemId: run.requestId,
      push: 'finished',
      accessId: run.accessId
    })
  }

  // ── Execution ──────────────────────────────────────────────────────────────

  private launch(
    run: Run,
    work: RunScope,
    { agent, billing, route, notes: routeNotes }: Extract<Admission, { kind: 'start' }>
  ): void {
    const supervise = run.recovery?.supervise
    // A supervisor turn's root is only its cwd; admission checked it has one.
    const root = supervise ? this.supervisorRoot(work)! : work.access.projectRoot!
    const grants = this.startGrants.get(run.id) ?? []
    this.startGrants.delete(run.id)
    // A card agent passed over, or a route that fell back, is noted where
    // every later recovery write carries it.
    const added = [...(agent.note ? [agent.note] : []), ...(routeNotes ?? [])]
    if (added.length) {
      const notes = [...(run.recovery?.notes ?? []), ...added]
      run = { ...run, recovery: { ...run.recovery, notes } }
    }
    if (route) this.store.appendRunEvent(run.id, routeEvent(route), this.now())
    // Read again: a steer can land on the queued run while it is admitted.
    const steers = this.store.getRun(run.id)?.recovery?.steers ?? run.recovery?.steers ?? []
    const a: ActiveRun = {
      run,
      work,
      projectRoot: root,
      agentId: agent.id,
      brand: agent.brand,
      ...(agent.effort && { effort: agent.effort }),
      ...(billing && { billing }),
      ...(route && { route }),
      abort: new AbortController(),
      grants: new Map(grants.map((g) => [g.id, g])),
      wrote: false,
      wroteAny: false,
      merged: false,
      lateGrants: new Set(),
      audits: new Map(),
      calls: new Map(),
      text: null,
      said: null,
      answer: null,
      attachments: [],
      findingKeys: new Set(),
      steers: [...steers],
      unsent: [...steers],
      ...(supervise && {
        supervisor: { ...(supervise.scope && { scope: supervise.scope }), actions: [] }
      }),
      ...(supervise?.coordinate && { coordinate: supervise.coordinate })
    }
    this.active.set(run.id, a)
    // A landing coordinator resolves in the Familiar worktree, so it holds the writer lease.
    if (supervise ? supervise.coordinate?.cause === 'landing' : usesWorktree(run)) {
      this.leases.set(root, run.id)
    }
    const done = this.execute(a)
      .catch((err) => this.finish(a, 'failed', { stopReason: errorText(err) }))
      .catch((err) => console.error('[familiar] run bookkeeping failed:', err))
      .finally(() => {
        this.active.delete(run.id)
        if (this.leases.get(root) === run.id) this.leases.delete(root)
        void this.sweepScratch().catch((err) =>
          console.warn('[familiar] could not sweep the scratch folders:', err)
        )
        this.running.delete(done)
        if (this.stopped) return
        this.notify('status')
        // The next step is queued before the pump, so it starts in this pass.
        this.chainRunSettled(run)
        void this.pump()
      })
    this.running.add(done)
  }

  private async execute(a: ActiveRun): Promise<void> {
    const { run, work, projectRoot } = a
    const startedAt = this.now()
    const { stopReason: _waited, ...carried } = run.recovery ?? {}
    void _waited
    this.store.updateRun(run.id, {
      state: 'running',
      startedAt,
      recovery: { ...carried, stage: 'starting', ...admittedOf(a) }
    })
    // The owner's own turn doesn't use up one of the day's runs; its spend still counts.
    // A brand with no quota meter (Cursor) runs without the reserve check (D28):
    // its zero draw puts it in the ledger, so the brief says so even when it
    // reports no tokens.
    if (!a.supervisor) {
      const unread = !this.paidRun(a) && this.unmetered(a.brand)
      this.charge(work, { runs: 1, ...(unread && { quotaDraw: { [a.brand]: 0 } }) })
    }
    this.notify('runs')
    this.notify('status')
    const chain = this.stepChain(run)
    if (chain?.status === 'waiting') {
      this.store.updateChain(chain.id, { status: 'running', waitReason: null })
      this.notify('chains')
    } else if (chain?.status === 'landing' && chain.waitReason) {
      this.store.updateChain(chain.id, { waitReason: null })
      this.notify('chains')
    }

    const prompt = a.coordinate
      ? await this.prepareCoordinate(a)
      : a.supervisor
        ? this.prepareSupervise(a)
        : run.job
          ? await this.prepareUpkeep(a)
          : run.recovery?.land
            ? await this.prepareLand(a)
            : await this.prepareGoal(a)
    if (prompt === null) return

    const unsubscribe = this.tapEvents(a)
    let status: ExecStatus
    try {
      const before = await this.inspectWorktree(a)
      status = await this.dispatchWithRetry(a, prompt)
      if (status.status === 'failed' && !this.stopped && (await this.escalate(a, status, before))) {
        status = await this.dispatchWithRetry(a, prompt)
      }
    } finally {
      unsubscribe()
      // Calls whose result never came back still leave their line.
      for (const entry of a.audits.values()) this.audit({ ...entry, result: 'allowed' })
      a.audits.clear()
    }
    if (this.stopped) return
    if (a.supervisor) return this.settleSupervisor(a, status)
    if (status.status === 'failed') {
      await this.finish(a, 'failed', { status, stopReason: status.error ?? 'The agent failed' })
    } else if (status.status === 'cancelled') {
      await this.finish(a, 'interrupted', {
        status,
        stopReason: a.stopReason ?? status.error ?? 'The run was cancelled'
      })
    } else {
      // A grant approved mid-run that the agent never got to use resumes it (D14).
      const unused = (): PolicyGrant[] => [...a.lateGrants].flatMap((id) => a.grants.get(id) ?? [])
      const waiting =
        unused().length > 0 ||
        this.store.listApprovals({ runId: run.id, status: 'pending' }).length > 0
      await this.finish(a, waiting ? 'waiting-approval' : 'done', { status })
      // A finished report: findings it no longer saw are resolved.
      if (!waiting && run.job && !this.stopped) this.completeUpkeep(a)
      // Read again: an approval can land while `finish` inspects the worktree.
      const grants = unused()
      if (grants.length && !this.stopped) {
        if (!waiting) this.store.updateRun(run.id, { state: 'waiting-approval' })
        this.resumeOnApproval(this.store.getRun(run.id)!, grants)
      } else if (a.unsent.length && !this.stopped) {
        // A steer that came as the turn ended: the run picks up again to take it.
        if (!waiting) {
          this.store.updateRun(run.id, {
            state: 'interrupted',
            recovery: {
              ...this.store.getRun(run.id)?.recovery,
              stopReason: 'Your instruction came as the run finished, so it resumes to take it'
            }
          })
        }
        this.resume(run.id)
      }
    }
    if (a.merged && a.branch) this.deps.bindings.merged(projectRoot, a.branch)
    // A worktree only holds a branch while a run works it; resume switches back.
    if (a.worktree && a.branch && !this.stopped) {
      await this.deps.git
        .release(a.worktree, a.branch)
        .catch((err) => console.warn('[familiar] could not release the run branch:', err))
    }
  }

  /**
   * A goal run (D15): its card's branch in the Familiar worktree, the card
   * bound to the run, and the goal prompt. Null when the run already ended.
   */
  private async prepareGoal(a: ActiveRun): Promise<string | null> {
    const { run, work, projectRoot } = a
    const { stopReason: _waited, ...carried } = run.recovery ?? {}
    void _waited
    const taskId = run.goalRef
    if (!taskId && carried.goal) return this.prepareSidekick(a, carried.goal)
    const card = taskId ? this.deps.readCard(projectRoot, taskId) : null
    if (!taskId || !card) {
      await this.finish(a, 'failed', { stopReason: `Card ${taskId ?? '(none)'} was not found` })
      return null
    }

    // The worktree (D15): one per project, a branch per card.
    a.worktree = await this.deps.git.ensureWorktree(projectRoot)
    a.branch = carried.branch ?? familiarBranch(taskId)
    a.base = carried.base ?? (await this.deps.git.head(projectRoot))
    if (
      !(await this.enterWorktree(a, () => this.deps.git.checkout(a.worktree!, a.branch!, a.base!)))
    ) {
      return null
    }
    this.store.updateRun(run.id, {
      worktree: a.worktree,
      recovery: {
        ...carried,
        ...admittedOf(a),
        stage: 'running',
        executor: EXECUTOR_IDS.LOCAL_AGENT,
        worktree: a.worktree,
        branch: a.branch,
        base: a.base
      }
    })
    try {
      this.deps.bindings.bind(projectRoot, {
        taskId,
        worktreeId: worktreeIdForBranch(a.branch),
        conversationId: familiarConversationId(run.id)
      })
    } catch (err) {
      // The chip and merge→done need it, the run doesn't.
      console.error('[familiar] card binding failed:', err)
    }

    // A chain step reads its chain's handoffs apart from the access's notes.
    const chain = this.stepChain(run)
    const notes = this.store.listNotes(work.access.id, chain ? { chainId: chain.id } : {})
    return buildRunPrompt({
      identity: this.deps.identity(),
      work,
      card,
      worktree: a.worktree,
      branch: a.branch,
      ...(a.scratch && { scratch: a.scratch }),
      notes: notes.filter((n) => !n.handoff),
      runTiers: runTiersFor(run),
      resumes: this.resumedRun(run),
      granted: [...a.grants.values()].map((g) => this.describeGrant(g)),
      ...(chain && {
        chain: await this.chainPrompt(
          chain,
          work,
          taskId,
          notes.filter((n) => n.handoff),
          run.recovery?.previousAttempt
        )
      })
    })
  }

  /**
   * A sidekick run (spec-familiar-sidekick §4.5): a goal with no card. A code
   * run gets a branch of its own in the Familiar worktree; a PM-only run gets
   * no worktree and starts in the main checkout, which its tiers keep it from
   * changing. Null when the run already ended.
   */
  private async prepareSidekick(a: ActiveRun, goal: SidekickGoal): Promise<string | null> {
    const { run, work, projectRoot } = a
    const { stopReason: _waited, ...carried } = run.recovery ?? {}
    void _waited
    if (goal.worktree) {
      a.worktree = await this.deps.git.ensureWorktree(projectRoot)
      a.branch = carried.branch ?? familiarBranch(run.id)
      a.base = carried.base ?? (await this.deps.git.head(projectRoot))
      const enter = (): Promise<void> => this.deps.git.checkout(a.worktree!, a.branch!, a.base!)
      if (!(await this.enterWorktree(a, enter))) return null
    }
    this.store.updateRun(run.id, {
      ...(a.worktree && { worktree: a.worktree }),
      recovery: {
        ...carried,
        ...admittedOf(a),
        stage: 'running',
        executor: EXECUTOR_IDS.LOCAL_AGENT,
        ...(a.worktree && { worktree: a.worktree, branch: a.branch, base: a.base })
      }
    })
    return buildSidekickRunPrompt({
      identity: this.deps.identity(),
      work,
      goal,
      ...(a.worktree && { worktree: a.worktree, branch: a.branch }),
      ...(a.scratch && { scratch: a.scratch }),
      notes: this.store.listNotes(work.access.id).filter((n) => !n.handoff),
      runTiers: runTiersFor(run),
      resumes: this.resumedRun(run),
      granted: [...a.grants.values()].map((g) => this.describeGrant(g))
    })
  }

  /**
   * A chain step's context (§4.5, CH8), read from the store, the board and
   * git with no model: the workstream, the steps before this one, the phase
   * branch's log, the cards planned after it, and the chain's handoff notes.
   * A retry gets the failure it follows, with that attempt's own handoff note.
   */
  private async chainPrompt(
    chain: Chain,
    work: RunScope,
    taskId: string,
    handoffs: FamiliarNote[],
    previous?: RecoveryRecord['previousAttempt']
  ): Promise<ChainPromptContext> {
    const root = work.access.projectRoot!
    const ownership = this.store.getOwnership(chain.ownershipId)
    const tag = ownership?.workstream ?? ''
    const workstream = this.deps.readWorkstream(root, tag)
    const cards = new Map<string, KanbanCard | null>()
    const cardOf = (id: string): KanbanCard | null => {
      if (!cards.has(id)) cards.set(id, this.deps.readCard(root, id))
      return cards.get(id)!
    }
    const refOf = (id: string): string => {
      const c = cardOf(id)
      return c ? (c.workstreamId ?? `"${c.title}"`) : id
    }
    // Planned as if this step merged, so the cards waiting on it count as after it.
    const landed = chain.steps.map((s) =>
      s.taskId === taskId ? { ...s, outcome: 'merged' as const } : s
    )
    const next = ownership ? this.selectFor(ownership, work, { ...chain, steps: landed }) : null
    const after = next?.kind === 'next' ? next.order : []
    const log = await this.deps.git
      .onelineLog(root, chain.base.sha, chain.phaseBranch, CHAIN_LOG_MAX + 1)
      .catch((err) => {
        // logged: warned here; the brief goes ahead without the branch log
        console.warn('[familiar] could not read the phase branch log:', err)
        return []
      })
    const index = chain.steps.findIndex((s) => s.taskId === taskId)
    const own = handoffs.findLast((n) => n.taskId === taskId)
    return {
      workstream: {
        tag,
        name: workstream?.name ?? tag,
        ...(workstream?.description && { description: workstream.description })
      },
      phaseBranch: chain.phaseBranch,
      steps: chain.steps
        .filter((s) => s.taskId !== taskId)
        .map((s) => ({
          ref: refOf(s.taskId),
          title: cardOf(s.taskId)?.title ?? s.taskId,
          outcome: s.outcome,
          ...(s.mergedSha && { mergedSha: s.mergedSha }),
          ...(s.reason && { reason: s.reason })
        })),
      log,
      position: {
        index: (index < 0 ? chain.steps.length : index) + 1,
        total: Math.max(chain.steps.length, index + 1) + after.length
      },
      after: after.map((id) => cardOf(id)?.title ?? id),
      handoffs: handoffs
        .filter((n) => n.taskId !== taskId)
        .map((n) => ({ ref: n.taskId ? refOf(n.taskId) : 'Earlier', body: n.body })),
      checks: work.access.checks ?? [],
      ...(previous && {
        previousAttempt: {
          kind: previous.kind,
          output: previous.output,
          ...(own && { handoff: own.body }),
          ...(previous.note && { note: previous.note }),
          ...(previous.guidance && { guidance: previous.guidance })
        }
      })
    }
  }

  /**
   * A merged step that left no handoff note gets a one-line one from its
   * commit subjects, so the next card still hears what landed (§4.5). No model.
   */
  private async fallbackHandoff(
    chain: Chain,
    work: RunScope,
    taskId: string,
    from: string,
    to: string
  ): Promise<void> {
    const left = this.store
      .listNotes(work.access.id, { chainId: chain.id })
      .some((n) => n.handoff && n.taskId === taskId)
    if (left) return
    const subjects = (await this.deps.git.onelineLog(work.access.projectRoot!, from, to, 20))
      .map((line) => line.replace(/^\S+\s+/, '').trim())
      .filter(Boolean)
      .reverse()
    const body = clip(
      `No handoff note. Commits: ${subjects.length ? subjects.join('; ') : '(none read)'}`
    )
    this.store.addNote({
      id: this.mint(),
      accessId: work.access.id,
      body,
      createdAt: this.now(),
      chainId: chain.id,
      taskId,
      handoff: true
    })
  }

  /**
   * A chain's land run (§4.6): the Familiar worktree on the phase branch, the
   * host's PR body in the worktree's git dir (never committed), and the land
   * prompt. No card is bound. Null when the run already ended.
   */
  private async prepareLand(a: ActiveRun): Promise<string | null> {
    const { run, work, projectRoot } = a
    const { stopReason: _waited, ...carried } = run.recovery ?? {}
    void _waited
    const chain = this.stepChain(run)
    const landing = chain?.landing
    if (!chain || !landing) {
      await this.finish(a, 'failed', { stopReason: 'Its chain has nothing to land' })
      return null
    }
    a.worktree = await this.deps.git.ensureWorktree(projectRoot)
    a.branch = chain.phaseBranch
    a.base = landing.baseSha
    if (
      !(await this.enterWorktree(a, () => this.deps.git.checkout(a.worktree!, a.branch!, a.base!)))
    ) {
      return null
    }
    this.store.updateRun(run.id, {
      worktree: a.worktree,
      recovery: {
        ...carried,
        ...admittedOf(a),
        stage: 'running',
        executor: EXECUTOR_IDS.LOCAL_AGENT,
        worktree: a.worktree,
        branch: a.branch,
        base: a.base
      }
    })
    const bodyFile = await this.deps.git.writeGitFile(
      a.worktree,
      `familiar-pr-${chain.id}.md`,
      landing.body
    )
    return buildLandPrompt({
      identity: this.deps.identity(),
      work,
      worktree: a.worktree,
      phaseBranch: chain.phaseBranch,
      base: chain.base.branch,
      remote: LAND_REMOTE,
      title: landing.title,
      bodyFile,
      summary: landing.summary,
      runTiers: runTiersFor(run),
      granted: [...a.grants.values()].map((g) => this.describeGrant(g))
    })
  }

  /**
   * An upkeep run (§12 P2): the Familiar worktree detached at the default
   * branch's tip, with no branch and no card, and the template's prompt. It
   * still holds the writer lease (D15). Null when the run already ended.
   */
  private async prepareUpkeep(a: ActiveRun): Promise<string | null> {
    const { run, work, projectRoot } = a
    const { stopReason: _waited, ...carried } = run.recovery ?? {}
    void _waited
    const upkeep = this.deps.upkeep
    if (!run.job || !upkeep) {
      await this.finish(a, 'failed', { stopReason: 'Upkeep is not available in this build' })
      return null
    }
    a.worktree = await this.deps.git.ensureWorktree(projectRoot)
    a.base = carried.base ?? (await this.deps.git.defaultHead(projectRoot))
    if (!(await this.enterWorktree(a, () => this.deps.git.detach(a.worktree!, a.base!)))) {
      return null
    }
    this.store.updateRun(run.id, {
      worktree: a.worktree,
      recovery: {
        ...carried,
        ...admittedOf(a),
        stage: 'running',
        executor: EXECUTOR_IDS.LOCAL_AGENT,
        worktree: a.worktree,
        base: a.base
      }
    })
    let prompt: string | null
    try {
      prompt = await upkeep.prompt({
        run: { ...run, job: run.job },
        work,
        identity: this.deps.identity(),
        notes: this.store.listNotes(work.access.id),
        worktree: a.worktree,
        base: a.base
      })
    } catch (err) {
      // surfaced: the run ends failed with this as its stop reason
      await this.finish(a, 'failed', { stopReason: errorText(err) })
      return null
    }
    if (prompt === null) {
      await this.finish(a, 'done', {})
      this.store.updateRun(run.id, { summary: 'Nothing new to check since the last run.' })
      this.notify('runs')
    }
    return prompt
  }

  /**
   * Put the worktree where the run needs it, and give the run its scratch
   * folder. False (the run parked) when another run left the worktree dirty.
   */
  private async enterWorktree(a: ActiveRun, enter: () => Promise<void>): Promise<boolean> {
    try {
      await enter()
      await this.openScratch(a)
      return true
    } catch (err) {
      if (!(err instanceof DirtyWorktreeError)) throw err
      await this.finish(a, 'parked', {
        stage: 'worktree',
        stopReason: `${err.message}, left by another run. Resume or discard that run first.`
      })
      return false
    }
  }

  /**
   * Make the run's scratch folder, or the one the run it resumes had. Without
   * one the run goes on, and its temp writes stay gated.
   */
  private async openScratch(a: ActiveRun): Promise<void> {
    const root = this.deps.scratchRoot
    if (!root || a.scratch) return
    const carried = a.run.recovery?.scratch
    const dir = carried && path.dirname(carried) === root ? carried : path.join(root, a.run.id)
    try {
      await fs.promises.mkdir(dir, { recursive: true })
      a.scratch = dir
    } catch (err) {
      console.warn('[familiar] could not make the scratch folder:', err)
    }
  }

  /**
   * Remove the scratch folders no run can come back to. A queued or live run
   * keeps its own, and so does a stopped one nothing has resolved, which a
   * resume may still take over.
   */
  private async sweepScratch(): Promise<void> {
    const root = this.deps.scratchRoot
    if (!root) return
    const kept = new Set<string>()
    for (const a of this.active.values()) if (a.scratch) kept.add(a.scratch)
    const states: RunState[] = ['queued', 'running', 'waiting-approval', 'parked', 'interrupted']
    for (const run of this.store.listRuns({ states })) {
      if (run.recovery?.scratch && !run.recovery.resolution) kept.add(run.recovery.scratch)
    }
    const names = await fs.promises.readdir(root).catch(() => [] as string[]) // no scratch root yet: nothing to sweep
    await Promise.all(
      names
        .map((name) => path.join(root, name))
        .filter((dir) => !kept.has(dir))
        .map((dir) => fs.promises.rm(dir, { recursive: true, force: true }))
    )
  }

  /** The run's worktree as git sees it; null without one (a supervisor turn) or when git can't say. */
  private inspectWorktree(a: ActiveRun): Promise<WorktreeState | null> {
    if (!a.worktree) return Promise.resolve(null)
    return this.deps.git.inspect(a.worktree, a.base).catch(() => null) // git can't say: callers treat it as unknown
  }

  /**
   * A supervisor turn (§4.5): no worktree, no branch, no card; the owner's
   * prompt and a snapshot of Familiar's state.
   */
  private prepareSupervise(a: ActiveRun): string {
    const { run } = a
    const { stopReason: _waited, ...carried } = run.recovery ?? {}
    void _waited
    this.store.updateRun(run.id, {
      recovery: {
        ...carried,
        ...admittedOf(a),
        stage: 'running',
        executor: EXECUTOR_IDS.LOCAL_AGENT
      }
    })
    const accesses = this.store.listAccesses()
    const roots = new Map(accesses.map((acc) => [acc.id, acc.projectRoot]))
    const snapshot = supervisorSnapshot({
      accesses,
      directives: this.store.listDirectives(),
      runs: this.store.listRuns({ limit: 200 }),
      pendingApprovals: this.store.listApprovals({ status: 'pending' }),
      cards: this.store.listCards(20),
      goalTitle: (r) => this.goalTitle(r, roots.get(r.accessId) ?? null),
      chains: this.store
        .listChains({ statuses: [...LIVE_CHAIN, 'parked', 'landing'] })
        .flatMap((c) => this.chainSnapshot(c) ?? [])
    })
    const supervise = run.recovery!.supervise!
    const scope = supervise.scope && this.describeScope(supervise.scope)
    const identity = this.deps.identity()
    const filing = supervise.follows ? undefined : this.supervisorFilingNote(run)
    const card = run.requestId ? this.store.getCard(run.requestId) : null
    // A chat's hand-off (§4.8): its first turn reads the agent's text as data; replies are the owner's.
    const fromChat = card?.request?.source === 'chat'
    const clock = wallClockLine(this.now(), a.work.directive.schedule?.timezone ?? systemTimeZone())
    const full = (thread?: string): string =>
      buildSupervisorPrompt({
        identity,
        text: supervise.text,
        ...(fromChat && !supervise.follows && { handoff: true }),
        ...(scope && { scope }),
        ...(supervise.context && { context: supervise.context }),
        ...(supervise.context && card?.request?.origin && { hostContext: true }),
        ...(card?.request?.origin?.event && !supervise.follows && { event: true }),
        ...(supervise.mode && { mode: supervise.mode }),
        ...(filing && { filing }),
        clock,
        snapshot,
        directive: a.work.directive,
        ...(a.work.access.projectRoot && { projectRoot: a.work.access.projectRoot }),
        ...(thread && { thread })
      })
    const follows = supervise.follows
    // The thread before this reply, which is the card's latest owner update.
    const updates = card?.updates ?? []
    const before = updates
      .slice(
        0,
        updates.findLastIndex((u) => u.author === 'owner')
      )
      // A chat's hand-off opened the thread; the chat agent wrote it, not the owner.
      .map((u, i) => (fromChat && i === 0 ? { ...u, author: 'chat' } : u))
    const thread = (): string => requestThread(identity.name.trim() || 'Familiar', before)
    // A first turn has no thread, unless the host opened the request and spoke first (P1).
    if (!follows) return full(before.length ? thread() : undefined)
    const fallback = full(thread())
    // A session resumes only on the brand that wrote it, and one that can (`sessionResume`).
    const followedId = this.store.getRun(follows.runId)?.recovery?.agentId
    const sameBrand = !!followedId && resolveLocalAgent(followedId).brand === a.brand
    if (!follows.cliSessionId || !sameBrand || !canResumeSession(a.brand)) return fallback
    a.resume = { sessionId: follows.cliSessionId, fallbackPrompt: fallback }
    return buildSupervisorReplyPrompt({
      text: supervise.text,
      ...(scope && { scope }),
      snapshot,
      clock
    })
  }

  /**
   * A chain coordinator turn (§4.7): a compact snapshot of its chain and the
   * exception. One on a landing failure gets the Familiar worktree on the
   * phase branch, to resolve there. Null when the turn already ended.
   */
  private async prepareCoordinate(a: ActiveRun): Promise<string | null> {
    const { run, work } = a
    const coordinate = a.coordinate!
    const { stopReason: _waited, ...carried } = run.recovery ?? {}
    void _waited
    const chain = this.store.getChain(coordinate.chainId)
    const entry = chain?.coordination?.find((c) => c.runId === run.id)
    const ownership = chain && this.store.getOwnership(chain.ownershipId)
    const root = work.access.projectRoot
    const cause = chain && entry && !entry.endedAt ? this.exceptionOf(chain, entry) : null
    if (!chain || !cause || !ownership || !root) {
      await this.finish(a, 'failed', { stopReason: 'Its chain has nothing left to decide' })
      return null
    }
    let exception: CoordinatorPromptInput['exception']
    if ('landing' in cause) {
      const landing = chain.landing!
      a.worktree = await this.deps.git.ensureWorktree(root)
      a.branch = chain.phaseBranch
      a.base = landing.baseSha
      const enter = (): Promise<void> => this.deps.git.checkout(a.worktree!, a.branch!, a.base!)
      if (!(await this.enterWorktree(a, enter))) return null
      exception = {
        cause: 'landing',
        failure: cause.landing,
        worktree: a.worktree,
        baseSha: landing.baseSha,
        checks: this.hasHostChecks(work) ? work.access.checks : []
      }
    } else {
      const { step } = cause
      exception = {
        cause: 'step',
        taskId: step.taskId,
        ref: this.cardName(chain, step.taskId),
        card: this.deps.readCard(root, step.taskId),
        failure: step.failure ?? { kind: 'run', output: step.reason ?? '' },
        reason: step.reason ?? 'no reason given',
        attempts: (step.retries ?? 0) + 1,
        dependents: this.dependentsOf(chain, step.taskId)
      }
    }
    this.store.updateRun(run.id, {
      ...(a.worktree && { worktree: a.worktree }),
      recovery: {
        ...carried,
        ...admittedOf(a),
        stage: 'running',
        executor: EXECUTOR_IDS.LOCAL_AGENT,
        ...(a.worktree && { worktree: a.worktree, branch: a.branch, base: a.base })
      }
    })
    const handoffs = this.store
      .listNotes(work.access.id, { chainId: chain.id })
      .filter((n) => n.handoff && n.chainId === chain.id)
      .sort((x, y) => x.createdAt - y.createdAt)
      .slice(-COORDINATOR_HANDOFFS)
      .map((n) => ({ ref: n.taskId ? this.cardName(chain, n.taskId) : 'Earlier', body: n.body }))
    return buildCoordinatorPrompt({
      identity: this.deps.identity(),
      workstream: ownership.workstream,
      phaseBranch: chain.phaseBranch,
      base: chain.base.branch,
      steps: chain.steps.map((s) => ({
        ref: this.cardName(chain, s.taskId),
        title: this.deps.readCard(root, s.taskId)?.title ?? s.taskId,
        outcome: s.outcome,
        ...(s.reason && { reason: s.reason })
      })),
      turn: {
        used: chain.coordinatorTurns,
        max: Math.max(
          chain.coordinatorTurns,
          Math.floor(this.deps.settings()['familiar.chain.maxCoordinatorTurns'] ?? 0)
        )
      },
      handoffs,
      exception
    })
  }

  /**
   * Take a landing coordinator off the phase branch unless it resolved there,
   * while it still holds the lease. A dirty worktree keeps the branch, for
   * you to see what it left; the chain parks on it.
   */
  private async leaveCoordinatorWorktree(a: ActiveRun): Promise<void> {
    if (!a.worktree || !a.branch) return
    const chain = this.store.getChain(a.coordinate!.chainId)
    const decision = chain?.coordination?.find((c) => c.runId === a.run.id)?.decision
    if (decision?.tool === 'resolve') return
    await this.deps.git.release(a.worktree, a.branch).catch((err) => {
      // logged: warned here (the worktree stays on its branch, which is safe)
      console.warn('[familiar] could not release the coordinator worktree:', err)
    })
  }

  /** A goal run's card title, read from its project's board; null when it has none. */
  private goalTitle(run: Run, root: string | null): string | null {
    if (run.recovery?.goal) return run.recovery.goal.title
    if (!root || !run.goalRef || run.job) return null
    try {
      return this.deps.readCard(root, run.goalRef)?.title ?? null
    } catch {
      // the card is unreadable or gone from the board: the title is optional, callers fall back
      return null
    }
  }

  private describeScope(scope: SuperviseScope): string {
    if ('runId' in scope) return `run ${scope.runId} and the runs that resume it`
    if ('chainId' in scope) {
      const chain = this.store.getChain(scope.chainId)
      const ws = chain && this.store.getOwnership(chain.ownershipId)?.workstream
      return `the chain ${scope.chainId}${ws ? ` (${ws})` : ''} and its runs`
    }
    const name = this.store.getAccess(scope.accessId)?.name ?? scope.accessId
    return `the runs of the project access "${oneLine(name, 80)}" (${scope.accessId})`
  }

  /**
   * End a supervisor turn and post its steer card: each action it took and its
   * closing message (S9). A turn that didn't finish ends failed, not stopped:
   * there is nothing to resume, the owner tells Familiar again.
   */
  private async settleSupervisor(a: ActiveRun, status: ExecStatus): Promise<void> {
    const ok = status.status === 'done'
    const reason = ok
      ? undefined
      : (a.stopReason ??
        status.error ??
        (status.status === 'cancelled' ? 'It was cancelled' : 'The agent failed'))
    await this.finish(a, ok ? 'done' : 'failed', { status, ...(reason && { stopReason: reason }) })
    if (this.stopped) return
    // A coordinator's decision goes on its chain's line (`settleCoordination`), not a steer card.
    if (a.coordinate) return this.leaveCoordinatorWorktree(a)
    // What the agent said last is its answer. The executor's `summary` is the
    // turn's timing line, and its `output` carries thinking too.
    const answer = a.answer ?? clip(status.summary?.trim() || status.output?.trim() || '', SAID_MAX)
    const long = ok ? this.longAnswer(a, answer) : null
    const words = steerCardWords(
      this.displayName(),
      a.supervisor!.actions,
      ok ? (long?.summary ?? clip(answer, SAID_MAX)) : `It stopped before it finished: ${reason}`
    )
    const attachments = uniqueAttachments([
      ...this.takeAttachments(a),
      ...(long ? [long.attachment] : [])
    ])
    const { changed } = this.store.upsertCard({
      id: this.cardIdOf(a),
      kind: 'request',
      runId: a.run.id,
      accessId: a.work.access.id,
      createdAt: a.run.createdAt,
      update: {
        at: this.now(),
        author: 'supervisor',
        ...words,
        ...(attachments.length && { attachments })
      }
    })
    if (changed) this.notify('cards')
  }

  /**
   * An answer past `SAID_MAX` (SK11): written whole as a markdown artifact in
   * the turn's project, with its clipped start as the card's body. Null when it
   * fits, or can't be written (the card then carries it clipped).
   */
  private longAnswer(
    a: ActiveRun,
    answer: string
  ): { summary: string; attachment: FamiliarAttachment } | null {
    if (answer.length <= SAID_MAX || !this.deps.attachments) return null
    const ask = a.run.recovery?.supervise?.text
    const title = `${this.displayName()}'s answer${ask ? `: ${oneLine(ask, 60)}` : ''}`
    try {
      const attachment = this.deps.attachments.writeAnswer(a.projectRoot, title, answer)
      const summary = `${clip(answer, SAID_MAX - 80).trimEnd()}\n\n*The full answer is in the attached artifact.*`
      return { summary, attachment }
    } catch (err) {
      console.warn('[familiar] could not write a long answer as an artifact:', err)
      return null
    }
  }

  private completeUpkeep(a: ActiveRun): void {
    try {
      this.deps.upkeep?.complete(a.run, a.work, [...a.findingKeys])
    } catch (err) {
      console.error('[familiar] could not settle the upkeep findings:', err)
    }
  }

  /**
   * Dispatch the run's turn, with the allowance's wall-clock limit. A turn that
   * times out having only read or run checks is retried once; one that wrote
   * ends `interrupted`, since replaying a write could duplicate it.
   */
  private async dispatchWithRetry(a: ActiveRun, prompt: string): Promise<ExecStatus> {
    const minutes =
      this.store.getRun(a.run.id)?.overrides?.timeoutMinutes ??
      this.allowanceFor(a.work).runTimeoutMinutes
    const executor = this.deps.executors.resolve(EXECUTOR_IDS.LOCAL_AGENT)
    for (let attempt = 0; ; attempt++) {
      a.wrote = false
      const before = await this.inspectWorktree(a)
      const attemptAbort = new AbortController()
      const onStop = (): void => attemptAbort.abort()
      a.abort.signal.addEventListener('abort', onStop, { once: true })
      let timedOut = false
      const timer = setTimeout(
        () => {
          timedOut = true
          attemptAbort.abort()
        },
        Math.max(1, minutes) * 60_000
      )
      let status: ExecStatus
      try {
        // Every session of the run hears all of them: a retry starts from scratch.
        a.unsent = []
        // Overrides set while it ran apply from this attempt on.
        const overrides = runOverridesSection(this.store.getRun(a.run.id)?.overrides)
        const withPreamble = (body: string): string =>
          [
            ...(overrides ? [overrides] : []),
            ...(a.steers.length ? [ownerInstructionsSection(a.steers)] : []),
            body
          ].join('\n\n')
        const request: ExecutionRequest = {
          runId: a.run.id,
          prompt: withPreamble(prompt),
          ...(a.resume && {
            resume: {
              sessionId: a.resume.sessionId,
              fallbackPrompt: withPreamble(a.resume.fallbackPrompt)
            }
          }),
          projectRoot: a.projectRoot,
          context: { cwd: a.worktree ?? a.projectRoot },
          agentId: a.agentId,
          ...(a.effort && { effort: a.effort }),
          signal: attemptAbort.signal,
          toolGate: this.gateFor(a),
          toolProfile: toolProfileOf(a),
          ...(a.billing && { billing: a.billing })
        }
        const handle = await executor.dispatch(request)
        status = await executor.poll(handle)
        if (this.stopped) return status
        this.addCost(a, status)
        this.store.updateRun(a.run.id, {
          recovery: {
            ...this.store.getRun(a.run.id)?.recovery,
            sessionId: handle.id,
            agentId: a.agentId,
            ...(status.sessionId && { cliSessionId: status.sessionId })
          }
        })
      } finally {
        clearTimeout(timer)
        a.abort.signal.removeEventListener('abort', onStop)
      }
      if (!timedOut) return status
      const after = await this.inspectWorktree(a)
      const changed =
        !before ||
        !after ||
        after.commits.length !== before.commits.length ||
        after.dirtyFiles.join('\n') !== before.dirtyFiles.join('\n')
      const reason = `Timed out after ${minutes} minutes`
      if (attempt === 0 && !a.wrote && !changed) {
        this.store.appendRunEvent(a.run.id, { type: 'familiar:retry', reason }, this.now())
        continue
      }
      return { ...status, status: 'cancelled', error: reason }
    }
  }

  /**
   * Rerun a failed routed run once on the next model up (WS31-27), when its
   * profile escalates and the run left nothing a rerun could duplicate: the
   * RunEngine's retry-safe rule (only `read` / `run-checks` calls allowed, the
   * worktree unchanged). Upkeep runs are report-only, so they always qualify.
   * True when the run switched models.
   */
  private async escalate(
    a: ActiveRun,
    failed: ExecStatus,
    before: WorktreeState | null
  ): Promise<boolean> {
    const next = nextRouteModel(a.route, a.effort, this.verified)
    if (!next || !a.route) return false
    if (!a.run.job) {
      if (a.wroteAny) return false
      const after = await this.inspectWorktree(a)
      const changed =
        !before ||
        !after ||
        after.commits.length !== before.commits.length ||
        after.dirtyFiles.join('\n') !== before.dirtyFiles.join('\n')
      if (changed) return false
    }
    // A model on another brand bills differently: it must clear the checks itself.
    let billing = a.billing
    if (next.agent.brand !== a.brand) {
      const verdict = await this.billingFor(
        a.work,
        next.agent.brand,
        this.capSpent(a.work, this.store.getRun(a.run.id) ?? a.run)
      )
      if (verdict.kind !== 'start') return false
      billing = verdict.billing
    }
    const from = a.route.model!
    a.route = {
      ...a.route,
      model: next.model,
      tier: next.tier,
      escalationPath: next.rest,
      escalatedFrom: from,
      reasons: [
        ...a.route.reasons,
        `escalated ${from} → ${next.model}: ${failed.error ?? 'failed'}`
      ]
    }
    a.agentId = next.agent.id
    a.brand = next.agent.brand
    if (next.agent.effort) a.effort = next.agent.effort
    else delete a.effort
    if (billing) a.billing = billing
    else delete a.billing
    const recovery = this.store.getRun(a.run.id)?.recovery
    const note = `Escalated from ${from} to ${next.model} after it failed: ${clip(failed.error ?? 'no reason given')}`
    this.store.updateRun(a.run.id, {
      recovery: { ...recovery, ...admittedOf(a), notes: [...(recovery?.notes ?? []), note] }
    })
    this.store.appendRunEvent(a.run.id, routeEvent(a.route), this.now())
    this.notify('runs')
    return true
  }

  /** The run's PolicyGate, as the tool gate its session routes every call through. */
  private gateFor(a: ActiveRun): ExecutionRequest['toolGate'] {
    const policy = new PolicyGate({
      overrides: scopeTiers(a.work),
      trustedMcp: scopeTrustedMcp(a.work),
      runTiers: runTiersFor(a.run),
      readOnlyDelegates: delegatesReadOnly(a.work, a.run),
      // The directive's own checks are checks: the run must pass them without asking.
      allowlist: [...VERIFY_COMMAND_ALLOWLIST, ...a.work.access.checks]
    })
    for (const grant of a.grants.values()) policy.addGrant(grant)
    a.policy = policy
    return familiarToolGate({
      brand: a.brand,
      policy,
      // A supervisor turn has no worktree: its cwd stands in, and its tiers deny every file write.
      worktreeRoot: a.worktree ?? a.projectRoot,
      ...(a.scratch && { scratchRoot: a.scratch }),
      mainRoot: a.projectRoot,
      worktreeBranch: a.branch,
      onDecision: (call, decision, toolUseId) => {
        // The run says it can't go on: a chain step that ends now failed, not finished (§4.7).
        if (kleronTool(call) === 'kleron_task_blocked') this.noteBlocked(a, call.input)
        let reason: string | undefined
        if (decision.kind === 'deny-queue' && a.supervisor) {
          // S12: a supervisor or coordinator turn mints no approval, so nothing waits on it.
          reason =
            `${decision.reason} This turn can't ask for approvals.` +
            (a.coordinate
              ? ' Park the chain with kleron_familiar_chain_park and say what the owner must allow.'
              : ' Say in your closing message what the owner should allow.')
          this.auditDecision(a, call, decision, 'denied', null)
        } else if (decision.kind === 'deny-queue') {
          const grant = decision.approval.grant
          const id = this.mint()
          const approval = queueApproval(this.store, {
            id,
            runId: a.run.id,
            request: decision.approval,
            payload: { tool: call.tool, input: call.input },
            payloadHash:
              grant.kind === 'payload' ? grant.payloadHash : payloadHash(stableJson(grant)),
            now: this.now()
          })
          if (approval.id === id) this.announceApproval(approval)
          reason = `${decision.reason} This is approval #${approval.id}.`
          // The gate can't say why the run wants it: ask the agent to, on the same approval.
          if (!approval.why) {
            reason +=
              ' Explain it to the owner: call kleron_familiar_request for this same action ' +
              '(same target, remote or tool and input) with a why naming the goal it serves ' +
              'and what you checked first. It attaches to this approval, not a new one.'
          }
          this.auditDecision(a, call, decision, 'queued', approval.id)
        } else if (decision.kind === 'deny') {
          this.auditDecision(a, call, decision, 'denied', null)
        } else {
          if (!RETRY_SAFE.has(decision.actionClass)) a.wrote = a.wroteAny = true
          for (const id of decision.grantIds) {
            const grant = a.grants.get(id)
            if (grant?.kind === 'git' && grant.action === 'merge') a.merged = true
            a.grants.delete(id)
          }
          this.auditAllowed(a, call, decision, toolUseId)
          if (decision.kind === 'allow-report') {
            this.alert({
              kind: 'report',
              title: `${this.displayName()}: ${decision.actionClass}`,
              body: `${call.tool} ran under the "auto + report" tier.`,
              itemId: `run:${a.run.id}`
            })
          }
          if (decision.kind === 'allow' && !decision.grantIds.length) return
        }
        this.store.appendRunEvent(
          a.run.id,
          {
            type: 'familiar:policy',
            decision: decision.kind,
            actionClass: decision.actionClass,
            tool: call.tool,
            reason: clip(reason ?? decision.reason)
          },
          this.now()
        )
        return reason
      }
    })
  }

  /** Keep the reason a run gave `kleron_task_blocked` on its recovery record. */
  private noteBlocked(a: ActiveRun, input: unknown): void {
    const reason = (input as { reason?: unknown } | null)?.reason
    const blocked = typeof reason === 'string' && reason.trim() ? reason.trim() : 'No reason given'
    const recovery = this.store.getRun(a.run.id)?.recovery
    this.store.updateRun(a.run.id, { recovery: { ...recovery, blocked } })
  }

  // ── Audit (§5.3) ─────────────────────────────────────────────────────────

  private isAudited(decision: PolicyDecision): boolean {
    return (
      OUTWARD.has(decision.actionClass) || ('grantIds' in decision && decision.grantIds.length > 0)
    )
  }

  private auditDecision(
    a: ActiveRun,
    call: PolicyCall,
    decision: PolicyDecision,
    result: AuditResult,
    approvalId: string | null
  ): void {
    if (!this.isAudited(decision)) return
    this.audit({
      action: decision.actionClass,
      tool: call.tool,
      payloadHash: decision.payloadHash,
      approvalId,
      runId: a.run.id,
      result
    })
  }

  /** An allowed outward call: logged once its tool result says how it went. */
  private auditAllowed(
    a: ActiveRun,
    call: PolicyCall,
    decision: Extract<PolicyDecision, { grantIds: string[] }>,
    toolUseId: string | undefined
  ): void {
    if (!this.isAudited(decision)) return
    const entry = {
      action: decision.actionClass,
      tool: call.tool,
      payloadHash: decision.payloadHash,
      approvalId: decision.grantIds[0] ?? null,
      runId: a.run.id
    }
    if (toolUseId) a.audits.set(toolUseId, entry)
    else this.audit({ ...entry, result: 'allowed' })
  }

  private audit(entry: Omit<AuditEntry, 'at'>): void {
    try {
      this.deps.audit?.append({ ...entry, at: this.now() })
    } catch (err) {
      console.error('[familiar] audit write failed:', err)
    }
  }

  /**
   * Record the run's stream events (spec-familiar-summary §4.2). Tool calls
   * and finished assistant messages become condensed `activity` rows, capped
   * by the store (`RUN_ACTIVITY_CAP`); a result fills in its call's row. Text
   * deltas are never stored. Other events stay compact, uncapped lines.
   */
  private tapEvents(a: ActiveRun): () => void {
    const prefix = `${STREAM_TERMINAL_PREFIX}${EXECUTOR_SESSION_PREFIX}${EXECUTOR_IDS.LOCAL_AGENT}:${a.run.id}:`
    const off = this.deps.onBroadcast((channel, args) => {
      if (channel !== 'parser:event' || this.stopped) return
      const batch = args[0]
      if (!Array.isArray(batch)) return
      for (const event of batch as StreamEvent[]) {
        if (!event?.agentId?.startsWith(prefix)) continue
        const pending = event.type === 'agent:tool-result' && event.callId
        const audited = pending ? a.audits.get(event.callId!) : undefined
        if (audited) {
          a.audits.delete(event.callId!)
          this.audit({ ...audited, result: event.isError ? 'failed' : 'ok' })
        }
        if (TURN_JOURNAL_SKIP.has(event.type) || ACTIVITY_SKIP.has(event.type)) continue
        try {
          this.recordEvent(a, event)
        } catch (err) {
          console.warn('[familiar] run event dropped:', err)
        }
      }
    })
    return () => {
      off()
      if (this.stopped) return
      try {
        this.finishText(a)
      } catch (err) {
        console.warn('[familiar] run event dropped:', err)
      }
    }
  }

  private recordEvent(a: ActiveRun, event: StreamEvent): void {
    const at = event.timestamp || this.now()
    if (event.type === 'agent:reasoning') {
      // Deltas on some brands, whole blocks on others: either way only the start is kept.
      const chunk = event.content ?? event.message ?? ''
      a.text ??= { at, body: '' }
      if (a.text.body.length <= ANSWER_MAX) a.text.body += chunk
      return
    }
    // Anything else ends the message being written.
    this.finishText(a)
    if (TOOL_CALL_EVENTS.has(event.type)) {
      const row = toolCallActivity(event)
      const seq = this.store.appendRunEvent(a.run.id, row, at)
      if (event.callId) a.calls.set(event.callId, { seq, row })
      return
    }
    if (event.type === 'agent:tool-result') {
      const call = event.callId ? a.calls.get(event.callId) : undefined
      // A call capped away, or one from before a restart, has no row to fill.
      if (!call) return
      a.calls.delete(event.callId!)
      this.store.updateRunEvent(a.run.id, call.seq, withToolResult(call.row, event))
      if (!event.isError) this.collectAttachment(a, call.row.toolName ?? '', event)
      return
    }
    this.store.appendRunEvent(a.run.id, compactEvent(event), at)
  }

  /** Store the start of the assistant message being written, if there is one. */
  private finishText(a: ActiveRun): void {
    const text = a.text
    a.text = null
    const body = text?.body.replace(/\s+/g, ' ').trim()
    if (!text || !body) return
    a.answer = clip(text.body.trim(), ANSWER_MAX)
    a.said = clip(a.answer, SAID_MAX)
    const row: RunActivityEvent = { kind: 'activity', text: clip(body, ACTIVITY_TEXT_MAX) }
    this.store.appendRunEvent(a.run.id, row, text.at)
  }

  /** The card a run's updates land on: a supervisor turn's request, or the run's own. */
  private cardIdOf(a: ActiveRun): string {
    return a.supervisor ? (a.run.requestId ?? requestCardId(a.run.id)) : runCardId(a.run.id)
  }

  /**
   * Keep what a finished Kleron tool call made for the run's next card update
   * (SK9, §4.7): an artifact, a card or a doc as is, and a screenshot as a
   * local copy. It doesn't wait for the agent to report it.
   */
  private collectAttachment(a: ActiveRun, toolName: string, event: StreamEvent): void {
    const found = collectFromToolResult(
      toolName,
      event.content ?? event.message ?? '',
      a.projectRoot
    )
    if (!found) return
    if ('attachment' in found) {
      a.attachments = uniqueAttachments([...a.attachments, found.attachment])
      return
    }
    if (!this.deps.attachments) return
    try {
      const copy = this.deps.attachments.copyImage(this.cardIdOf(a), found.screenshot.path)
      a.attachments = uniqueAttachments([
        ...a.attachments,
        { kind: 'image', path: copy, caption: found.screenshot.caption }
      ])
    } catch (err) {
      console.warn('[familiar] could not keep a screenshot for the card:', err)
    }
  }

  /** The run's collected attachments, handed to the update that carries them. */
  private takeAttachments(a: ActiveRun): FamiliarAttachment[] {
    const taken = a.attachments
    a.attachments = []
    return taken
  }

  /**
   * A finished run whose agent never reported what its tools made: the host
   * puts them on its card, with the words the feed would derive anyway. A
   * supervisor's go on its request card instead, and a coordinator's nowhere.
   */
  private flushAttachments(a: ActiveRun): void {
    if (a.supervisor || !a.attachments.length) return
    const run = this.store.getRun(a.run.id)
    if (!run) return
    const words = runWords(run, this.goalTitle(run, a.projectRoot))
    const { changed } = this.store.upsertCard({
      id: runCardId(run.id),
      kind: 'run',
      runId: run.id,
      accessId: a.work.access.id,
      createdAt: run.createdAt,
      update: {
        at: runStateAt(run),
        author: 'host',
        ...words,
        attachments: this.takeAttachments(a)
      }
    })
    if (changed) this.notify('cards')
  }

  /**
   * A reported link, image or video as an attachment: an image is copied or
   * fetched into the card's media folder first. Null when it can't be kept.
   */
  private async reportedAttachment(
    a: ActiveRun,
    reported: ReportedAttachment
  ): Promise<FamiliarAttachment | null> {
    if (reported.kind === 'link') {
      const title = reported.title?.trim()
      const note = reported.note?.trim()
      return { kind: 'link', url: reported.url, ...(title && { title }), ...(note && { note }) }
    }
    if (reported.kind === 'video') {
      // Kept where it is, not copied: a web video opens out (OQ2), a local one in MediaPanel.
      const title = reported.title?.trim()
      const where = reported.url
        ? { url: reported.url }
        : reported.path
          ? { path: path.resolve(a.worktree ?? a.projectRoot, reported.path) }
          : null
      return where && { kind: 'video', ...where, ...(title && { title }) }
    }
    const hooks = this.deps.attachments
    if (!hooks) return null
    const caption = reported.caption?.trim()
    try {
      const cardId = this.cardIdOf(a)
      if (reported.url) {
        const copy = await hooks.fetchImage(cardId, reported.url)
        return { kind: 'image', path: copy, sourceUrl: reported.url, ...(caption && { caption }) }
      }
      if (reported.path) {
        const source = path.resolve(a.worktree ?? a.projectRoot, reported.path)
        return { kind: 'image', path: hooks.copyImage(cardId, source), ...(caption && { caption }) }
      }
    } catch (err) {
      console.warn('[familiar] could not keep a reported image:', err)
    }
    return null
  }

  private addCost(a: ActiveRun, status: ExecStatus): void {
    const cost = status.costUsd ?? 0
    // Quota in the brand's own unit: Kiro's credits, everyone else's tokens.
    const drawn = status.creditsUsed ?? status.tokensUsed ?? 0
    if (!cost && !drawn) return
    const current = this.store.getRun(a.run.id)?.costUsd ?? 0
    this.store.updateRun(a.run.id, { costUsd: current + cost })
    // Dollars from an API key count against the cap; a subscription's draw is quota.
    this.charge(a.work, this.paidRun(a) ? { spendUsd: cost } : { quotaDraw: { [a.brand]: drawn } })
  }

  /** The run bills dollars (an API key or a paid HTTP brand), not subscription quota. */
  private paidRun(a: ActiveRun): boolean {
    return PAID_HTTP_BRANDS.has(a.brand) || a.billing === 'api'
  }

  /** No usage fetcher reads this brand's quota. */
  private unmetered(brand: AgentBrand): boolean {
    const metered = this.deps.usage?.brands?.()
    return !!metered && !metered.includes(brand)
  }

  /**
   * Charge the day's ledger: the access's, and the directive's alongside it
   * (SK6), which the ledger keys by the directive's id.
   */
  private charge(work: RunScope, delta: Parameters<FamiliarStore['addToLedger']>[2]): void {
    this.store.addToLedger(work.access.id, this.today(), delta)
    if (work.directive.id) this.store.addToLedger(work.directive.id, this.today(), delta)
  }

  /** Write the run's end state and recovery record. */
  private async finish(
    a: ActiveRun,
    state: Exclude<RunState, 'queued' | 'running'>,
    opts: { status?: ExecStatus; stopReason?: string; stage?: string }
  ): Promise<void> {
    if (this.stopped) return
    const inspected = a.worktree
      ? await this.deps.git.inspect(a.worktree, a.base).catch(() => null) // git can't say (worktree gone): the end state records no worktree facts
      : null
    if (this.stopped) return
    const { stopReason: _old, ...prior } = this.store.getRun(a.run.id)?.recovery ?? {}
    void _old
    const recovery: RecoveryRecord = {
      ...prior,
      stage: opts.stage ?? state,
      ...(a.worktree && { worktree: a.worktree }),
      ...(a.branch && { branch: a.branch }),
      ...(a.base && { base: a.base }),
      ...(inspected && { commits: inspected.commits, dirtyFiles: inspected.dirtyFiles }),
      ...(opts.stopReason && { stopReason: opts.stopReason }),
      ...(a.steers.length > 0 && { steers: a.steers })
    }
    const summary =
      state === 'done' || state === 'waiting-approval'
        ? this.summarize(a.said, opts.status, a.branch, inspected)
        : null
    this.store.updateRun(a.run.id, {
      state,
      finishedAt: this.now(),
      recovery,
      ...(summary && { summary })
    })
    if (!a.coordinate) this.flushAttachments(a)
    // A failed run can't be resumed, so nothing it asked for can be granted.
    if (state === 'failed') {
      for (const approval of this.store.listApprovals({ runId: a.run.id, status: 'pending' })) {
        this.settle(approval, 'expired')
      }
    }
    this.notify('runs')
    this.notify('inbox')
    if (state === 'parked') this.announceBlocked(a.run.id, opts.stopReason ?? 'The run is parked')
    else this.announceEnd(a.run, state, opts.stopReason)
  }

  /**
   * A finished run's summary: what the agent said last, then its branch. The
   * executor's own `summary` is the turn's timing line, so it is only the fallback.
   */
  private summarize(
    said: string | null,
    status: ExecStatus | undefined,
    branch: string | undefined,
    state: WorktreeState | null
  ): string {
    const lines = [said || status?.summary?.trim() || status?.output?.trim() || 'Finished.']
    if (branch && state) {
      lines.push(
        '',
        `Branch \`${branch}\`: ${state.commits.length} commit${state.commits.length === 1 ? '' : 's'}` +
          (state.dirtyFiles.length ? `, ${state.dirtyFiles.length} uncommitted file(s)` : '')
      )
    }
    if (status?.filesChanged?.length) lines.push(`Files: ${status.filesChanged.join(', ')}`)
    return lines.join('\n')
  }

  // ── Familiar tools (FamiliarToolBridge) ────────────────────────────────────

  request(conversationId: string, req: FamiliarRequestInput): { approvalId: string } {
    const a = this.activeFor(conversationId)
    // S12: steering never mints a grant, so a supervisor turn has nothing to ask for.
    if (a.supervisor) {
      throw new FamiliarRequestError(
        'A Tell Familiar… turn asks for no approvals. Say in your closing message what the ' +
          'owner should approve on its card.'
      )
    }
    const { request, payloadHash: hash } = approvalForRequest(req, a.brand)
    // Asking for what the run's policy never allows would queue an approval no grant can pass.
    if (tierFor(request.action, scopeTiers(a.work), runTiersFor(a.run)) === 'never') {
      throw new FamiliarRequestError(
        a.run.recovery?.chain
          ? `A chain step never asks to ${req.action.replace('_', ' ')}: the host lands the chain ` +
              'when it ends. Commit your work and finish.'
          : `"${req.action}" is never allowed in this run. Leave it out and finish with a summary.`
      )
    }
    const id = this.mint()
    const approval = queueApproval(this.store, {
      id,
      runId: a.run.id,
      request,
      payload: req,
      payloadHash: hash,
      now: this.now()
    })
    this.store.appendRunEvent(
      a.run.id,
      {
        type: 'familiar:request',
        approvalId: approval.id,
        action: req.action,
        summary: clip(request.summary)
      },
      this.now()
    )
    if (approval.id === id) this.announceApproval(approval)
    else if (approval.explained) this.notify('inbox')
    return { approvalId: approval.id }
  }

  async report(conversationId: string, words: FamiliarReport): Promise<{ cardId: string }> {
    const a = this.activeFor(conversationId)
    const headline = words.headline.trim()
    if (!headline) throw new Error('The headline is empty: say in one line what is happening.')
    const body = words.body?.trim()
    const next = words.next?.trim()
    const reported = await Promise.all(
      (words.attachments ?? [])
        .slice(0, REPORT_ATTACHMENTS_MAX)
        .map((r) => this.reportedAttachment(a, r))
    )
    // Whatever its tools made since its last report rides along (SK9).
    const attachments = uniqueAttachments([
      ...this.takeAttachments(a),
      ...reported.filter((r): r is FamiliarAttachment => r !== null)
    ])
    const { card, changed } = this.store.upsertCard({
      id: runCardId(a.run.id),
      kind: 'run',
      runId: a.run.id,
      accessId: a.work.access.id,
      createdAt: a.run.createdAt,
      update: {
        at: this.now(),
        author: 'agent',
        headline,
        ...(body && { body }),
        ...(next && { next }),
        ...(attachments.length && { attachments })
      }
    })
    if (changed) this.notify('cards')
    return { cardId: card.id }
  }

  remember(
    conversationId: string,
    body: string,
    opts: { handoff?: boolean } = {}
  ): { noteId: string } {
    const a = this.activeFor(conversationId)
    const text = body.trim()
    if (!text) throw new Error('The note is empty.')
    // A handoff belongs to its chain and card, and only that chain's steps read it.
    const chainId = a.run.recovery?.chain?.chainId
    if (opts.handoff && (!chainId || !a.run.goalRef)) {
      throw new Error(
        'Only a chain step leaves a handoff note. Keep this as an ordinary note, or put it in your summary.'
      )
    }
    const id = this.mint()
    this.store.addNote({
      id,
      accessId: a.work.access.id,
      body: text,
      createdAt: this.now(),
      ...(opts.handoff && { chainId, taskId: a.run.goalRef!, handoff: true })
    })
    return { noteId: id }
  }

  /** An upkeep run's findings (`kleron_familiar_findings`): the host files them. */
  findings(conversationId: string, findings: UpkeepFinding[]): { filed: number; known: number } {
    const a = this.activeFor(conversationId)
    if (!a.run.job || !this.deps.upkeep) {
      throw new Error('Only an upkeep run reports findings. Put what you found in your summary.')
    }
    const result = this.deps.upkeep.report(a.run, a.work, findings)
    for (const f of findings) a.findingKeys.add(f.key)
    this.store.appendRunEvent(
      a.run.id,
      { type: 'familiar:findings', count: findings.length, ...result },
      this.now()
    )
    return result
  }

  delegateProfile(conversationId: string): string | null | undefined {
    const a = this.liveRun(conversationId)
    return a ? scopeProfile(a.work) : undefined
  }

  delegateReadOnly(conversationId: string): boolean {
    const a = this.liveRun(conversationId)
    return !!a && delegatesReadOnly(a.work, a.run)
  }

  brief(conversationId: string, query: { day?: string }): string {
    this.activeFor(conversationId)
    const recent = this.store.listBriefs(BRIEF_LIST_MAX + 1)
    const brief = query.day ? this.store.getBrief(query.day) : (recent[0] ?? null)
    const others = recent
      .map((b) => b.day)
      .filter((day) => day !== brief?.day)
      .slice(0, BRIEF_LIST_MAX)
    const more = others.length ? `Other days with a brief: ${others.join(', ')}.` : ''
    if (!brief) {
      const none = query.day ? `No brief for ${query.day}.` : 'Familiar has written no brief yet.'
      return [none, more].filter(Boolean).join(' ')
    }
    return [brief.markdown.trim(), ...(more ? ['', '---', more] : [])].join('\n')
  }

  supervisorRuns(conversationId: string, query: SupervisorRunsQuery): string {
    const a = this.supervisorFor(conversationId)
    const byId = new Map(this.store.listAccesses().map((acc) => [acc.id, acc]))
    const nameOf = (id: string): string => oneLine(byId.get(id)?.name ?? id, 60)
    const goalOf = (r: Run): string =>
      runGoal(r, this.goalTitle(r, byId.get(r.accessId)?.projectRoot ?? null))
    if (query.runId) {
      const run = this.targetRun(a, query.runId)
      return runDetail(run, goalOf(run), nameOf(run.accessId), this.store.listRunEvents(run.id))
    }
    const limit = Math.min(Math.max(1, query.limit ?? 20), RUN_LIST_MAX)
    const runs = this.store
      .listRuns({
        ...(query.accessId && { accessId: query.accessId }),
        ...(query.states?.length && { states: query.states })
      })
      .filter((r) => !isSupervisorRun(r) && this.inScope(a, r))
      .slice(0, limit)
    if (!runs.length) return 'No runs match.'
    return runs.map((r) => runLine(r, goalOf(r), nameOf(r.accessId))).join('\n')
  }

  supervisorSteer(
    conversationId: string,
    input: { runId: string; message: string; interrupt?: boolean }
  ): string {
    const a = this.supervisorFor(conversationId)
    this.targetRun(a, input.runId)
    const result = this.steer(input.runId, input.message, {
      ...(input.interrupt && { interrupt: true }),
      cardId: a.run.requestId ?? runCardId(a.run.id)
    })
    if (result.runId !== input.runId) this.joinRequest(a, result.runId)
    const summary = {
      live: input.interrupt
        ? 'Interrupted it with your instruction.'
        : 'It takes the instruction when its current turn ends.',
      queued: 'It gets the instruction when it starts.',
      resumed: `Resumed it as run ${result.runId} with the instruction.`
    }[result.delivery]
    return this.noteAction(a, {
      tool: 'steer',
      runId: result.runId,
      summary: `Told it: “${oneLine(input.message, 100)}”. ${summary}`
    })
  }

  supervisorControl(
    conversationId: string,
    input: { runId: string; action: RunControlAction }
  ): string {
    const a = this.supervisorFor(conversationId)
    this.targetRun(a, input.runId)
    const result = this.controlRun(input.runId, input.action)
    if (result.runId !== input.runId) this.joinRequest(a, result.runId)
    this.audit({
      action: 'run-control',
      tool: `familiar:${input.action}`,
      payloadHash: payloadHash(input.runId),
      approvalId: null,
      runId: input.runId,
      result: 'ok',
      ...(result.runId !== input.runId && { detail: `now ${result.runId}` })
    })
    return this.noteAction(a, {
      tool: 'run_control',
      runId: result.runId,
      summary: `${input.action[0].toUpperCase()}${input.action.slice(1)}: ${result.summary}`
    })
  }

  /**
   * A supervisor's chain action (spec-familiar-chains §4.8), through the
   * paths the Chains section and the inbox use. Releasing a workstream stays
   * a button: it reaches too far for a prompt.
   */
  supervisorChain(conversationId: string, input: SupervisorChainInput): string {
    const a = this.supervisorFor(conversationId)
    const chain = this.targetChain(a, input.chainId)
    const ws = this.store.getOwnership(chain.ownershipId)?.workstream ?? chain.phaseBranch
    let summary: string
    switch (input.action) {
      case 'pause':
        this.pauseChain(chain.id)
        summary = `Paused the ${ws} chain: it finishes the step it's on, then waits.`
        break
      case 'resume':
        this.resumeChain(chain.id)
        summary = `Resumed the ${ws} chain.`
        break
      case 'stop':
        this.stopChain(chain.id)
        summary = `Stopped the ${ws} chain; ${chain.phaseBranch} keeps what merged so far.`
        break
      case 'skip':
        summary = this.skipChainCard(chain, input.taskId, `skipped on your word: ${input.reason}`)
        break
      case 'reprioritize':
        summary = this.reprioritizeChain(chain, input.cards)
        break
      case 'note':
        summary = this.noteChainCard(chain, input.taskId, input.note)
        break
    }
    this.audit({
      action:
        input.action === 'reprioritize' || input.action === 'note' ? 'pm-write' : 'run-control',
      tool: `familiar:chain_${input.action}`,
      payloadHash: payloadHash(stableJson(input)),
      approvalId: null,
      runId: a.run.id,
      result: 'ok',
      detail: summary
    })
    return this.noteAction(a, { tool: `chain_${input.action}`, summary })
  }

  /** A card of the chain's workstream on the board, by its ULID or its workstream id. */
  private chainCard(chain: Chain, ref: string): KanbanCard {
    const ownership = this.store.getOwnership(chain.ownershipId)
    const board = ownership && this.deps.readBoard(ownership.projectRoot)
    if (!ownership || !board) throw new Error("This chain's board can't be read.")
    const want = ref.trim().toLowerCase()
    const card = board.cards.find(
      (c) =>
        c.workstream === ownership.workstream &&
        (c.taskId.toLowerCase() === want || c.workstreamId?.toLowerCase() === want)
    )
    if (!card) throw new Error(`No ${ownership.workstream} card ${ref} on the board.`)
    return card
  }

  /**
   * Leave a card out of the chain on the owner's word. A failed card the
   * chain parked on goes the inbox's Skip card path; one it hasn't reached
   * gets a skipped step, so the plan leaves it out. Refused while a card left
   * in the chain depends on it, and for the card being worked now.
   */
  private skipChainCard(chain: Chain, ref: string, reason: string): string {
    const { taskId } = this.chainCard(chain, ref)
    const name = this.cardName(chain, taskId)
    const step = chain.steps.findLast((s) => s.taskId === taskId)
    const last = chain.steps.at(-1)
    if (step?.outcome === 'merged' || step?.outcome === 'skipped') {
      throw new Error(`${name} is already ${step.outcome} in this chain.`)
    }
    if (step && step === last && step.outcome === 'failed' && chain.status === 'parked') {
      const run = this.store.getRun(step.runIds.at(-1) ?? '')
      if (!run) throw new Error(`${name} has no run to skip.`)
      this.skipFailedStep(chain, step, run, reason)
      return `Skipped ${name}; the chain goes on without it.`
    }
    if (step) {
      throw new Error(
        `${name} is being worked or retried now. Stop the chain, or wait until it parks to skip it.`
      )
    }
    if (chain.status === 'landing' || chain.status === 'landed' || chain.status === 'stopped') {
      throw new Error(`The chain is ${chain.status}, so it takes no more cards to skip.`)
    }
    const dependents = this.dependentsOf(chain, taskId)
    if (dependents.length) {
      throw new Error(
        `${dependents.join(', ')} ${dependents.length === 1 ? 'depends' : 'depend'} on ${name}, ` +
          "so the chain can't go on without it. Leave it in, or skip those first."
      )
    }
    const now = this.now()
    const skipped: ChainStep = {
      taskId,
      runIds: [],
      outcome: 'skipped',
      reason,
      startedAt: now,
      endedAt: now
    }
    // The step in flight (or parked) stays the chain's last.
    const steps = chain.steps.slice()
    const busy = last && (last.outcome === 'pending' || last.outcome === 'failed')
    steps.splice(busy ? steps.length - 1 : steps.length, 0, skipped)
    this.store.updateChain(chain.id, { steps })
    this.notify('chains')
    this.advanceChain(this.store.getChain(chain.id)!)
    return `Skipped ${name}; the chain won't take it before it lands.`
  }

  /** Set the chain's cards' priorities on the board, so its next pick follows them (§4.2). */
  private reprioritizeChain(
    chain: Chain,
    cards: { taskId: string; priority: KanbanPriority }[]
  ): string {
    const root = this.store.getOwnership(chain.ownershipId)?.projectRoot
    if (!root || !this.deps.updateCardPriority) {
      throw new Error("The board can't take priorities in this build.")
    }
    if (!cards.length) throw new Error('Name at least one card and its priority.')
    const merged = new Set(chain.steps.filter((s) => s.outcome === 'merged').map((s) => s.taskId))
    const targets = cards.map(({ taskId, priority }) => {
      const card = this.chainCard(chain, taskId)
      if (merged.has(card.taskId)) {
        throw new Error(`${this.cardName(chain, card.taskId)} already merged; leave it out.`)
      }
      return { card, priority }
    })
    for (const { card, priority } of targets) {
      this.deps.updateCardPriority(root, card.taskId, priority)
    }
    this.notify('chains')
    return `Set ${targets
      .map(({ card, priority }) => `${card.workstreamId ?? card.title} to ${priority}`)
      .join(', ')}; the chain picks its next card in that order.`
  }

  /** Add a Chain note to one of the chain's cards: its next attempt reads it (CH7). */
  private noteChainCard(chain: Chain, ref: string, note: string): string {
    const root = this.store.getOwnership(chain.ownershipId)?.projectRoot
    if (!root || !this.deps.updateCardBody) {
      throw new Error("The board can't take a Chain note in this build.")
    }
    const card = this.chainCard(chain, ref)
    const day = new Date(this.now()).toISOString().slice(0, 10)
    this.deps.updateCardBody(root, card.taskId, withChainNote(card.body, note, day))
    return `Added a Chain note to ${this.cardName(chain, card.taskId)}: “${oneLine(note, 100)}”.`
  }

  supervisorOverride(
    conversationId: string,
    input: { runId: string } & Partial<Omit<RunOverrides, 'setByCardId'>>,
    tool: 'run_budget' | 'override'
  ): string {
    const a = this.supervisorFor(conversationId)
    const { runId, ...patch } = input
    const run = this.targetRun(a, runId)
    const merged = this.setRunOverrides(runId, patch, a.run.requestId ?? runCardId(a.run.id))
    const parts = [
      ...(patch.capUsd !== undefined ? [`cap $${merged.capUsd!.toFixed(2)} a day`] : []),
      ...(patch.agentId !== undefined ? [`agent ${merged.agentId}`] : []),
      ...(patch.timeoutMinutes !== undefined ? [`${merged.timeoutMinutes} minute limit`] : []),
      ...(patch.instructions !== undefined
        ? [
            merged.instructions
              ? `instructions “${oneLine(merged.instructions, 80)}”`
              : 'no instructions'
          ]
        : [])
    ]
    const when =
      run.state === 'queued' || RESUMABLE.has(run.state)
        ? 'from its next start'
        : 'from its next attempt or resume'
    return this.noteAction(a, {
      tool,
      runId,
      summary: `Set ${parts.join(', ')} for this run, ${when}.`
    })
  }

  /**
   * A lasting edit from a supervisor turn (spec-familiar-summary S11): a
   * tighten applies now and is reported on the steer card; a loosen waits as a
   * pending proposal card for your Approve.
   */
  supervisorPropose(
    conversationId: string,
    input: { target: FamiliarProposal['target']; change: ProposalChange; why?: string }
  ): string {
    const a = this.supervisorFor(conversationId)
    const work = this.proposalTarget(input.target)
    const scope = a.supervisor!.scope
    const pinned = scope && this.scopeAccess(scope)
    if (pinned && pinned !== work.access.id) {
      throw new Error(
        `"${work.directive.name}" is outside what the owner pinned this to. Leave it alone.`
      )
    }
    const { before, after } = proposalSides(input.target, input.change, work)
    const effect = classifyProposal(before, after)
    const words = describeProposal(before, after)
    const proposal: FamiliarProposal = {
      target: input.target,
      before,
      after,
      effect,
      status: 'pending'
    }
    if (effect === 'tighten') {
      this.applyProposal(proposal, work)
      this.auditProposal({ ...proposal, status: 'applied' }, a.run.id, 'tighten applied')
      return this.noteAction(a, {
        tool: 'propose',
        summary: `Applied to ${work.directive.name}: ${words}.`
      })
    }
    const card = this.fileProposal(work, proposal, 'supervisor', input.why, a.run.id)
    this.noteAction(a, {
      tool: 'propose',
      summary: `Proposed for ${work.directive.name}: ${words}. It waits for your Approve on its card.`
    })
    return (
      `This loosens Familiar's limits, so it waits as proposal card ${card.id} for the ` +
      "owner's Approve. Nothing changed yet. Say so in your closing message."
    )
  }

  /**
   * `kleron_familiar_schedule` (spec-familiar-p3 P3, P4, §4.2): `once` opens a
   * scheduled request now, which starts at its time with no approval, since
   * the owner asked for it; `recurring` spends unasked, so it waits as a
   * proposal adding a request job to the directive's schedule. Each fire keeps
   * this request's context cards and any `pins` given.
   */
  supervisorSchedule(conversationId: string, input: SupervisorScheduleInput): string {
    const a = this.supervisorFor(conversationId)
    const text = input.text.trim()
    if (!text) throw new Error('Say what the scheduled request asks.')
    if (text.length > REQUEST_JOB_TEXT_MAX) {
      throw new Error(`Keep a scheduled request under ${REQUEST_JOB_TEXT_MAX} characters.`)
    }
    const work = this.startScope(a, input.directiveId?.trim() || undefined)
    const request = a.run.requestId ? this.store.getCard(a.run.requestId)?.request : undefined
    const pins = cleanContextPins([
      ...(request?.context ?? []),
      ...handoffContextPins(input.pins ?? [])
    ])
    const zone = input.when.zone?.trim() || work.directive.schedule?.timezone || systemTimeZone()
    if (!isTimeZone(zone)) throw new Error(`"${zone}" isn't a time zone Kleron knows.`)
    if (input.when.kind === 'once') {
      if (request && untrustedRequest(request)) {
        throw new Error(
          "A chat agent handed this request over, so it can't schedule work on its own. " +
            'Tell the owner what you would schedule; they can ask for it themselves.'
        )
      }
      return this.deferRequest(a, work, { text, pins, at: input.when.at, zone, request })
    }
    const proposal = this.requestJobProposal(work, text, pins, input.when, zone)
    const card = this.fileProposal(
      work,
      proposal,
      'supervisor',
      `Every fire opens a request under ${work.directive.name} and charges its budget.`,
      a.run.id
    )
    const words = describeRequestJob(proposal.after.job!)
    this.noteAction(a, {
      tool: 'schedule',
      summary: `Proposed for ${work.directive.name}: ${words}. It waits for your Approve on its card.`
    })
    return (
      `Recurring requests spend without asking, so this waits as proposal card ${card.id} for ` +
      `the owner's Approve: "${words}" (${zone}), under ${work.directive.name}. Nothing is ` +
      'scheduled yet. Say the schedule back in your closing message.'
    )
  }

  /** A recurring request job, checked, as the loosen proposal adding it to the directive's schedule (P4). */
  private requestJobProposal(
    work: RunScope,
    text: string,
    pins: RequestContextPin[],
    when: Extract<SupervisorWhen, { kind: 'recurring' }>,
    zone: string
  ): FamiliarProposal {
    const job = checkRequestJob({
      id: this.mint(),
      kind: 'request',
      text,
      pins,
      weekdays: when.weekdays,
      times: when.times,
      enabled: true
    })
    if (!job.weekdays.length || !job.times.length) {
      throw new Error('A recurring request needs at least one weekday and one time.')
    }
    const schedule = work.directive.schedule
    if (schedule && schedule.timezone !== zone) {
      throw new Error(
        `"${work.directive.name}" schedules in ${schedule.timezone}. Give the times in that zone.`
      )
    }
    return {
      target: { kind: 'directive', id: work.directive.id },
      before: {},
      after: { job, zone },
      effect: 'loosen',
      status: 'pending'
    }
  }

  /** A deferred request (`once`): its card waits as `scheduled` until `at`, when its first turn opens. */
  private deferRequest(
    a: ActiveRun,
    work: RunScope,
    input: {
      text: string
      pins: RequestContextPin[]
      at: string
      zone: string
      request: RequestCardFields | undefined
    }
  ): string {
    const at = wallDateTimeToInstant(input.at, input.zone)
    if (at === null) {
      throw new Error(`Give "at" as a local date and time, YYYY-MM-DDTHH:MM, in ${input.zone}.`)
    }
    this.checkDeferredAt(at, `${input.at} in ${input.zone}`)
    const now = this.now()
    const requestId = this.createDeferred(work, {
      text: input.text,
      pins: input.pins,
      at,
      source: input.request?.source === 'ui' ? 'ui' : 'tell'
    })
    const when = describeSlot(at, now)
    this.noteAction(a, {
      tool: 'schedule',
      summary: `Scheduled for ${when} under ${work.directive.name}: “${oneLine(input.text, 100)}”.`
    })
    return (
      `Scheduled request ${requestId} starts ${when} (${input.at} ${input.zone}) under ` +
      `${work.directive.name}, with no approval needed. It shows in the feed with a Cancel ` +
      'button until then. Say the time back in your closing message.'
    )
  }

  /** Refuse a deferred start that has passed or is past the 60-day window. `said` is the time as given. */
  private checkDeferredAt(at: number, said: string): void {
    const now = this.now()
    if (at <= now) throw new Error(`${said} has passed. Pick a later time, or do it now.`)
    if (at > now + DEFERRED_MAX_MS) {
      throw new Error('A deferred request starts within 60 days. Pick a sooner time.')
    }
  }

  /**
   * Write a deferred request: its request card, which waits as `scheduled`,
   * and the row its scheduler source reads. Returns the card's id.
   */
  private createDeferred(
    work: RunScope,
    input: {
      text: string
      pins: RequestContextPin[]
      at: number
      source: RequestSource
      conversationId?: string
    }
  ): string {
    const now = this.now()
    const id = this.mint()
    const requestId = requestCardId(id)
    const directiveId = work.directive.id
    this.store.upsertCard({
      id: requestId,
      kind: 'request',
      runId: null,
      accessId: work.access.id,
      request: {
        source: input.source,
        filing: { by: 'explicit', directiveId },
        pins: [],
        ...(input.pins.length > 0 && { context: input.pins }),
        ...(input.conversationId && { conversationId: input.conversationId })
      },
      createdAt: now,
      update: ownerUpdate(input.text, now)
    })
    this.store.insertDeferred({
      id,
      requestId,
      accessId: work.access.id,
      directiveId,
      text: input.text,
      at: input.at,
      firedAt: null,
      createdAt: now
    })
    this.store.logFiling({ requestId, from: null, to: directiveId, by: 'explicit', at: now })
    this.notify('cards')
    this.deps.schedulesChanged?.()
    return requestId
  }

  /** The Schedules list's new time for a deferred request that hasn't started. */
  moveScheduled(requestId: string, at: number): FamiliarCard {
    const d = this.store.getDeferredForRequest(requestId)
    const card = this.store.getCard(requestId)
    if (!d || !card) throw new Error('That request isn’t scheduled.')
    if (d.firedAt !== null) throw new Error('That request has started already.')
    this.checkDeferredAt(at, 'That time')
    this.store.moveDeferred(d.id, at)
    const { card: next } = this.store.upsertCard({
      id: card.id,
      kind: 'request',
      runId: card.runId,
      accessId: card.accessId,
      createdAt: card.createdAt,
      update: {
        at: this.now(),
        author: 'host',
        headline: `Moved: it starts ${describeSlot(at, this.now())}`
      }
    })
    this.notify('cards')
    this.deps.schedulesChanged?.()
    return next
  }

  /**
   * A deferred request's slot came (`ScheduledRequests`): open its first turn
   * on the card it waited on. Throws when it was cancelled or started already.
   */
  fireDeferred(id: string, slot: { sourceId: string; slotAt: number; catchUp: boolean }): void {
    const d = this.store.getDeferred(id)
    if (!d || d.firedAt !== null)
      throw new Error('That scheduled request was cancelled or started.')
    this.store.markDeferredFired(id, this.now())
    const card = this.store.getCard(d.requestId)
    try {
      this.openRequest({
        id: d.requestId,
        source: 'schedule',
        text: d.text,
        directiveId: d.directiveId,
        context: card?.request?.context,
        origin: {
          schedule: {
            sourceId: slot.sourceId,
            slotAt: slot.slotAt,
            ...(slot.catchUp && { catchUp: true })
          }
        },
        update: { headline: 'Starting now, as scheduled' },
        turn: true
      })
    } catch (err) {
      // Its directive went, say: the card stops waiting and says why.
      if (card) {
        this.store.upsertCard({
          id: card.id,
          kind: 'request',
          runId: card.runId,
          accessId: card.accessId,
          createdAt: card.createdAt,
          update: {
            at: this.now(),
            author: 'host',
            headline: `Couldn't start: ${errorText(err)}`,
            next: 'Reply to start it now, or ask Familiar to schedule it again.'
          }
        })
        this.notify('cards')
      }
      throw err
    }
  }

  /**
   * Withdraw a request that hasn't started (a board trigger undone, §4.4): its
   * queued turns end discarded and its card says why. False once any of its
   * runs has started, which leaves it alone.
   */
  withdrawRequest(requestId: string, headline: string): boolean {
    const card = this.store.getCard(requestId)
    if (card?.kind !== 'request') return false
    const runs = this.store.listRuns({ requestId })
    if (runs.some((r) => r.state !== 'queued' || r.startedAt != null || this.active.has(r.id))) {
      return false
    }
    const at = this.now()
    for (const run of runs) {
      this.store.updateRun(run.id, {
        state: 'interrupted',
        finishedAt: at,
        recovery: {
          ...run.recovery,
          stage: 'withdrawn',
          stopReason: 'Withdrawn before it started',
          resolution: 'discarded'
        }
      })
    }
    this.store.upsertCard({
      id: card.id,
      kind: 'request',
      runId: card.runId,
      accessId: card.accessId,
      createdAt: card.createdAt,
      update: { at, author: 'host', headline: `Withdrawn: ${headline}` }
    })
    this.deps.requestNote?.(requestId, { kind: 'withdrawn', headline })
    this.notify('cards')
    if (runs.length) {
      this.notify('runs')
      this.notify('status')
    }
    return true
  }

  /** The feed's Cancel on a scheduled request: it never starts, and its card says so. */
  cancelScheduled(requestId: string): FamiliarCard {
    const d = this.store.getDeferredForRequest(requestId)
    const card = this.store.getCard(requestId)
    if (!d || !card) throw new Error('That request isn’t scheduled.')
    if (d.firedAt !== null) throw new Error('That request has started already.')
    this.store.deleteDeferred(d.id)
    const { card: next } = this.store.upsertCard({
      id: card.id,
      kind: 'request',
      runId: card.runId,
      accessId: card.accessId,
      createdAt: card.createdAt,
      update: { at: this.now(), author: 'host', headline: 'Cancelled: it won’t start' }
    })
    this.notify('cards')
    this.deps.schedulesChanged?.()
    return next
  }

  /** A loosen's pending proposal card, waiting for your Approve. */
  private fileProposal(
    work: RunScope,
    proposal: FamiliarProposal,
    author: 'supervisor' | 'host',
    why: string | undefined,
    runId: string | null
  ): FamiliarCard {
    const at = this.now()
    const words = describeProposal(proposal.before, proposal.after)
    const body = why?.trim()
    const { card } = this.store.upsertCard({
      id: `proposal:${this.mint()}`,
      kind: 'proposal',
      runId: null,
      accessId: work.access.id,
      proposal,
      createdAt: at,
      update: {
        at,
        author,
        headline: `Proposed for ${oneLine(work.directive.name, 60)}: ${oneLine(words, 140)}`,
        ...(body && { body }),
        next: 'Approve to apply it, or Reject to leave things as they are.'
      }
    })
    this.auditProposal(proposal, runId, card.id)
    this.notify('cards')
    return card
  }

  /**
   * An approval card's "Trust <server>…" (spec-familiar §6, amended
   * 2026-10-30): a policy proposal trusting the MCP server an `unknown`
   * approval's tool is on, filed for your Approve like any loosen. The
   * approval itself stays pending.
   */
  proposeMcpTrust(approvalId: string, level: McpTrustLevel): FamiliarCard {
    const approval = this.store.getApproval(approvalId)
    if (!approval) throw new Error(`No Familiar approval ${approvalId}.`)
    const server = approval.action === 'unknown' ? trustableMcpServer(approval.tool) : null
    if (!server)
      throw new Error(`${approval.tool} isn't on an MCP server a project access can trust.`)
    const run = this.store.getRun(approval.runId)
    if (!run) throw new Error(`The run behind approval ${approvalId} is gone.`)
    const target: FamiliarProposal['target'] = { kind: 'policy', id: run.accessId }
    const work = this.proposalTarget(target)
    const { before, after } = proposalSides(target, { trust: { [server]: level } }, work)
    const proposal: FamiliarProposal = {
      target,
      before,
      after,
      effect: classifyProposal(before, after),
      status: 'pending'
    }
    return this.fileProposal(
      work,
      proposal,
      'host',
      `From the approval for ${approval.tool}.`,
      run.id
    )
  }

  /** The feed's Approve or Reject on a pending proposal card. Approve applies it. */
  decideProposal(cardId: string, decision: 'approve' | 'reject'): FamiliarCard {
    const card = this.store.getCard(cardId)
    const proposal = card?.kind === 'proposal' ? card.proposal : undefined
    if (!card || !proposal) throw new Error(`No proposal card ${cardId}.`)
    if (proposal.status !== 'pending')
      throw new Error(`That proposal is ${proposal.status} already.`)
    if (card.createdAt <= this.now() - this.expiryMs()) {
      this.settleProposal(card, 'expired')
      throw new Error('That proposal expired before it was decided. Ask Familiar again.')
    }
    if (decision === 'approve') {
      const work = this.proposalTarget(proposal.target)
      if (!isCurrent(proposal.target, work, proposal.before)) {
        throw new Error(
          `"${work.directive.name}" changed since this was proposed, so it would no longer do what the ` +
            'card says. Reject it and ask Familiar again.'
        )
      }
      this.applyProposal(proposal, work)
    }
    return this.settleProposal(card, decision === 'approve' ? 'applied' : 'rejected')
  }

  /** Expire proposals older than `familiar.approvalExpiryHours`, like approvals. Returns how many. */
  expireProposals(): number {
    if (this.stopped) return 0
    const cutoff = this.now() - this.expiryMs()
    let n = 0
    for (const card of this.store.listCards(-1, 'proposal')) {
      if (card.proposal?.status !== 'pending' || card.createdAt > cutoff) continue
      this.settleProposal(card, 'expired')
      n++
    }
    return n
  }

  /** What a proposal edits: a directive, or an access through its default (`targetScope`). */
  private proposalTarget(target: FamiliarProposal['target']): RunScope {
    return targetScope(target, this.store.listScopes())
  }

  /** Write the proposal's edit and status change through the access and directive writers. */
  private applyProposal(proposal: FamiliarProposal, work: RunScope): void {
    const { revision, status } = proposalRevision(proposal.target, work, proposal.after)
    const now = this.now()
    // A resume can refuse (another access is active), so it goes first and a refusal changes nothing.
    if (status === 'active') resumeAccesses(this.store, [work.access.id], now)
    // The brief and schedule land on the directive targeted; caps and tiers on the access.
    if (revision) reviseScope(this.store, work.access.id, revision, now, work.directive.id)
    if (status === 'paused') pauseAccesses(this.store, [work.access.id], now)
    const deferred = proposal.after.deferred
    if (deferred) {
      this.checkDeferredAt(deferred.at, 'The time on this card')
      this.createDeferred(work, { ...deferred, source: 'chat' })
    }
    this.deps.accessesChanged?.()
  }

  /** Close a pending proposal card: the host's update says what became of it. */
  private settleProposal(
    card: FamiliarCard,
    status: Exclude<FamiliarProposal['status'], 'pending'>
  ): FamiliarCard {
    const proposal: FamiliarProposal = { ...card.proposal!, status }
    const words = oneLine(describeProposal(proposal.before, proposal.after), 140)
    const said = { applied: 'Applied', rejected: 'Rejected', expired: 'Expired' }[status]
    const { card: next } = this.store.upsertCard({
      id: card.id,
      kind: 'proposal',
      runId: card.runId,
      accessId: card.accessId,
      proposal,
      createdAt: card.createdAt,
      update: { at: this.now(), author: 'host', headline: `${said}: ${words}` }
    })
    this.auditProposal(proposal, card.runId, status === 'applied' ? 'approved' : status)
    this.notify('cards')
    return next
  }

  private auditProposal(proposal: FamiliarProposal, runId: string | null, detail: string): void {
    this.audit({
      action: 'proposal',
      tool: `familiar:propose:${proposal.target.kind}`,
      payloadHash: payloadHash(stableJson({ target: proposal.target, after: proposal.after })),
      approvalId: null,
      runId,
      result: { pending: 'queued', applied: 'ok', rejected: 'denied', expired: 'denied' }[
        proposal.status
      ] as AuditResult,
      detail
    })
  }

  /** The live supervisor turn a session belongs to. */
  private supervisorFor(conversationId: string): ActiveRun {
    const a = this.activeFor(conversationId)
    if (!a.supervisor || a.coordinate) {
      throw new Error("Only a Tell Familiar… turn can change Familiar's runs.")
    }
    return a
  }

  /** A run the turn may act on: it exists, isn't a supervisor turn, and is in the turn's scope. */
  private targetRun(a: ActiveRun, runId: string): Run {
    const run = this.store.getRun(runId)
    if (!run) throw new Error(`No Familiar run ${runId}. List runs with kleron_familiar_runs.`)
    if (isSupervisorRun(run)) throw new Error(SUPERVISOR_TARGET_REASON)
    if (!this.inScope(a, run)) {
      throw new Error(`Run ${runId} is outside what the owner pinned this to. Leave it alone.`)
    }
    return run
  }

  /** A run-scoped turn reaches its run and the runs that resume it; an access-scoped one, that access's runs. */
  private inScope(a: ActiveRun, run: Run): boolean {
    const scope = a.supervisor?.scope
    if (!scope) return true
    if ('accessId' in scope) return run.accessId === scope.accessId
    if ('chainId' in scope) {
      const chain = this.store.getChain(scope.chainId)
      return !!chain && chainRunIds(chain).includes(run.id)
    }
    let id: string | undefined = scope.runId
    for (let hops = 0; id && hops < 100; hops++) {
      if (id === run.id) return true
      id = this.store.getRun(id)?.recovery?.resumedBy
    }
    return false
  }

  /** A live chain as a supervisor's snapshot lists it; null when its ownership is gone. */
  private chainSnapshot(chain: Chain): string | null {
    const ownership = this.store.getOwnership(chain.ownershipId)
    if (!ownership) return null
    let toCome: ChainPlanCard[] = []
    try {
      toCome = this.planChain({ ownershipId: ownership.id }).order
    } catch {
      // the plan may not resolve right now (a card moved or gone): the snapshot lists no upcoming cards
      toCome = []
    }
    return chainLine({
      chain,
      workstream: ownership.workstream,
      steps: chain.steps.map((s) => ({ name: this.cardName(chain, s.taskId), outcome: s.outcome })),
      toCome: toCome.map((c) => c.ref ?? `"${oneLine(c.title, 60)}" (${c.taskId})`)
    })
  }

  /** The project access a scope pins a turn to. */
  private scopeAccess(scope: SuperviseScope): string | undefined {
    if ('accessId' in scope) return scope.accessId
    if ('runId' in scope) return this.store.getRun(scope.runId)?.accessId
    const chain = this.store.getChain(scope.chainId)
    return chain ? this.store.getOwnership(chain.ownershipId)?.accessId : undefined
  }

  /**
   * A chain the turn may act on, by its id or its workstream's tag (the
   * latest chain): in the turn's scope, and not over.
   */
  private targetChain(a: ActiveRun, ref: string): Chain {
    const tag = ref.trim().toLowerCase()
    const chain =
      this.store.getChain(ref) ??
      this.store
        .listChains({ statuses: [...LIVE_CHAIN, 'parked', 'landing'] })
        .find((c) => this.store.getOwnership(c.ownershipId)?.workstream.toLowerCase() === tag)
    if (!chain) {
      throw new Error(`No live Familiar chain ${ref}. The chains are listed in your prompt.`)
    }
    const scope = a.supervisor?.scope
    const outside =
      scope &&
      ('chainId' in scope
        ? scope.chainId !== chain.id
        : 'runId' in scope || this.scopeAccess(scope) !== this.scopeAccess({ chainId: chain.id }))
    if (outside) {
      throw new Error(`Chain ${chain.id} is outside what the owner pinned this to. Leave it alone.`)
    }
    return chain
  }

  /** A run a request's turn started nests under the request's card (§4.1). */
  private joinRequest(a: ActiveRun, runId: string): void {
    const requestId = a.run.requestId
    const run = requestId ? this.store.getRun(runId) : null
    if (!run || run.requestId || isSupervisorRun(run)) return
    this.store.updateRun(runId, { requestId })
    this.notify('cards')
  }

  /** Keep what the turn did for its card and timeline, and say it to the model. */
  private noteAction(a: ActiveRun, action: SupervisorAction): string {
    a.supervisor!.actions.push(action)
    this.store.appendRunEvent(
      a.run.id,
      {
        type: 'familiar:supervise',
        tool: action.tool,
        runId: action.runId,
        summary: action.summary
      },
      this.now()
    )
    return action.summary
  }

  /** The live run a session belongs to: its id is `exec-local-agent:<runId>:<n>`. */
  private activeFor(conversationId: string): ActiveRun {
    if (!conversationId.startsWith(SESSION_PREFIX)) {
      throw new Error('Only a Familiar run can use this tool.')
    }
    const a = this.liveRun(conversationId)
    if (!a) throw new Error('This Familiar run has already ended.')
    return a
  }

  private liveRun(conversationId: string): ActiveRun | undefined {
    if (!conversationId.startsWith(SESSION_PREFIX)) return undefined
    return this.active.get(conversationId.slice(SESSION_PREFIX.length).split(':')[0])
  }

  // ── Lifetime ───────────────────────────────────────────────────────────────

  /** Resolves once no run is in flight and nothing is pumping (tests, quit). */
  async idle(): Promise<void> {
    while (this.running.size || this.pumping || this.chaining || this.filings.size) {
      await Promise.all([
        ...this.running,
        this.pumping,
        this.chaining,
        ...[...this.filings.values()].map((f) => f.done)
      ])
    }
  }

  get isDraining(): boolean {
    return this.draining
  }

  /**
   * Start no new runs while `on`; the ones in flight carry on. Once on, `idle()`
   * resolves when the last of them ends. Turning it off re-checks the queue.
   */
  setDraining(on: boolean): void {
    if (this.draining === on) return
    this.draining = on
    if (!on) void this.pump()
  }

  /**
   * Stop for good: abort every run and stop writing. The host parks `running`
   * rows on disable; on quit they stay `running` for `recover` to find.
   */
  stop(): void {
    if (this.stopped) return
    this.stopped = true
    for (const a of this.active.values()) a.abort.abort()
    for (const f of this.filings.values()) f.abort.abort()
    this.checksAbort.abort()
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  /** A queued run under `scope`: its access, and the directive it works under (SK5). */
  private newRun(
    scope: Pick<Run, 'accessId' | 'directiveId'>,
    trigger: Run['trigger'],
    goalRef: string | null,
    recovery: RecoveryRecord | null,
    job?: RunJob
  ): Run {
    return {
      id: this.mint(),
      accessId: scope.accessId,
      ...(scope.directiveId && { directiveId: scope.directiveId }),
      trigger,
      goalRef,
      state: 'queued',
      worktree: null,
      recovery,
      costUsd: 0,
      summary: null,
      createdAt: this.now(),
      startedAt: null,
      finishedAt: null,
      ...(job && { job })
    }
  }

  /** The project access for `projectRoot`, preferring an active one. */
  private accessFor(projectRoot: string): ProjectAccess | null {
    const matches = this.store
      .listAccesses({ kind: 'project' })
      .filter((a) => a.projectRoot && samePath(a.projectRoot, projectRoot))
    return matches.find((a) => a.status === 'active') ?? matches[0] ?? null
  }

  /**
   * The access seen through `directiveId`, or through its default until
   * filing (spec-familiar-sidekick §4.4) picks one. A directive from another
   * access is refused.
   */
  private scopeOf(access: ProjectAccess, directiveId?: string): RunScope {
    return { access, directive: directiveOf(this.store, access.id, directiveId) }
  }

  /** Runs on `taskId` under any of `projectRoot`'s accesses. */
  private cardRuns(projectRoot: string, taskId: string, states: RunState[]): Run[] {
    return this.store.listRuns({ states }).filter((r) => {
      if (r.goalRef !== taskId) return false
      const root = this.store.getAccess(r.accessId)?.projectRoot
      return !!root && samePath(root, projectRoot)
    })
  }

  /** The run `run` resumes, for the prompt. */
  private resumedRun(run: Run): { runId: string; stopReason?: string } | undefined {
    if (run.trigger !== 'resume') return undefined
    const prior = this.store
      .listRuns({ accessId: run.accessId })
      .find((r) => r.recovery?.resumedBy === run.id)
    return prior ? { runId: prior.id, stopReason: prior.recovery?.stopReason } : undefined
  }

  /** One prompt line for a grant the run holds: what it covers, in the approval's words. */
  private describeGrant(grant: PolicyGrant): string {
    const approval = this.store.getApproval(grant.id)
    const summary = approval?.summary
    let scope: string
    if (grant.kind === 'payload') {
      // The grant matches the input's hash, and a resumed session can't see the
      // call it asked with: it rewrites it (new log names) and asks again, so
      // show the exact input to repeat. Past a size (a Write's body), say so only.
      const input = (approval?.payload as { input?: unknown } | undefined)?.input
      const exact = input === undefined ? '' : JSON.stringify(input)
      if (exact && exact.length <= GRANT_INPUT_MAX) {
        return `one \`${grant.tool}\` call with exactly this input, unchanged: ${exact}`
      }
      scope = `one \`${grant.tool}\` call with exactly the input you asked for`
    } else {
      // A git grant's remote is the push remote, or gh's `--repo`.
      const repo = grant.remote ? ` --repo ${grant.remote}` : ''
      scope = {
        push: `\`git push ${grant.remote} ${grant.target}\``,
        'open-pr': `\`gh pr create --head ${grant.target}${repo}\``,
        merge: `\`gh pr merge ${grant.target}${repo}\``,
        comment: `\`gh pr comment ${grant.target}${repo}\``
      }[grant.action]
    }
    return summary ? `${scope}: ${summary}` : scope
  }

  private displayName(): string {
    return this.deps.identity().name.trim() || 'Familiar'
  }

  private alert(notice: FamiliarNotice): void {
    if (this.stopped) return
    try {
      this.deps.alert?.(notice)
    } catch (err) {
      console.warn('[familiar] notice failed:', err)
    }
  }

  private today(): string {
    if (this.deps.today) return this.deps.today()
    const d = new Date(this.now())
    const pad = (n: number): string => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  }

  private notify(topic: FamiliarTopic): void {
    if (!this.stopped) this.deps.notify(topic)
  }
}
