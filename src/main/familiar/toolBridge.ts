// familiar/toolBridge.ts — how the `kleron_familiar_*` tools reach the running
// host. The tool registry is a module the MCP server and the http loop share,
// so it can't be handed the host; the host installs itself here while it runs
// and removes itself when it goes down. Electron-free.

import type { KanbanPriority } from '../../shared/kanban'
import type {
  ChatRequestResult,
  ChainControlAction,
  ChainCoordinatorDecision,
  FamiliarCardUpdate,
  FamiliarProposal,
  RunControlAction,
  RunOverrides,
  RunState,
  UpkeepFinding,
  Weekday
} from '../../shared/familiar/types'
import type { FamiliarRequestInput } from './approvals'
import type { ReportedAttachment } from './attachments'
import type { ProposalChange } from './proposals'

export interface FamiliarToolBridge {
  /** Queue an approval for the run that owns `conversationId`. Throws with what to fix. */
  request(conversationId: string, req: FamiliarRequestInput): { approvalId: string }
  /**
   * Keep a note for that run's project access; `handoff` keeps it for the run's chain
   * and card instead. Throws when no run owns the session, or a handoff isn't
   * from a chain step.
   */
  remember(conversationId: string, body: string, opts?: { handoff?: boolean }): { noteId: string }
  /**
   * Add the agent's update to that run's feed card, with what its tools made
   * since its last report and the links and images it found (SK9). Rejects
   * when no live run owns the session.
   */
  report(conversationId: string, words: FamiliarReport): Promise<{ cardId: string }>
  /** File an upkeep run's findings as deduped triage cards. Throws for any other run. */
  findings(conversationId: string, findings: UpkeepFinding[]): { filed: number; known: number }
  /**
   * The routing profile a live run's delegate calls are pinned to (WS31-27):
   * its directive's profile id, or null for the default profile. Undefined when
   * no live run owns `conversationId`, so the call routes as usual.
   */
  delegateProfile(conversationId: string): string | null | undefined
  /**
   * Whether a live run's delegates run with no tools (`delegatesReadOnly`): a
   * supervisor turn or a PM-only run, which may write no files. False for any
   * session that isn't a live run.
   */
  delegateReadOnly(conversationId: string): boolean
  /**
   * The latest brief, or `day`'s, with the other days that have one, in words
   * for the model. Throws when no live Familiar run owns the session.
   */
  brief(conversationId: string, query: { day?: string }): string
  // A supervisor turn's run tools (spec-familiar-summary §4.5). Each throws
  // for any other session, and for a run outside the turn's scope. Each
  // returns what it did, in words for the model.
  /** List runs, or read one with its recent events. */
  supervisorRuns(conversationId: string, query: SupervisorRunsQuery): string
  /** Give a run an owner instruction (`RunEngine.steer`). */
  supervisorSteer(
    conversationId: string,
    input: { runId: string; message: string; interrupt?: boolean }
  ): string
  /** Start a one-off run for the turn's request (`RunEngine.supervisorStart`, sidekick §4.5). */
  supervisorStart(conversationId: string, input: SidekickStartInput): string
  /** File the turn's request under a directive (`RunEngine.supervisorFile`, §4.4). */
  supervisorFile(conversationId: string, input: { directiveId: string; reason?: string }): string
  /** Pause, stop, resume, requeue or prioritize a run (`RunEngine.controlRun`). */
  supervisorControl(
    conversationId: string,
    input: { runId: string; action: RunControlAction }
  ): string
  /** Set a run's overrides (`RunEngine.setRunOverrides`): budget, agent, instructions or limits. */
  supervisorOverride(
    conversationId: string,
    input: { runId: string } & Partial<Omit<RunOverrides, 'setByCardId'>>,
    tool: 'run_budget' | 'override'
  ): string
  /** A lasting edit (`RunEngine.supervisorPropose`): a tighten applies, a loosen waits for Approve. */
  supervisorPropose(
    conversationId: string,
    input: { target: FamiliarProposal['target']; change: ProposalChange; why?: string }
  ): string
  /**
   * Schedule a request (`RunEngine.supervisorSchedule`, spec-familiar-p3 §4.2):
   * `once` defers it at once, `recurring` files a proposal for your Approve.
   */
  supervisorSchedule(conversationId: string, input: SupervisorScheduleInput): string
  /**
   * Act on a chain (spec-familiar-chains §4.8): pause, resume or stop it,
   * skip one of its cards, reprioritize its cards, or add a Chain note to one.
   */
  supervisorChain(conversationId: string, input: SupervisorChainInput): string
  /**
   * A chain coordinator turn's one decision (spec-familiar-chains CH7,
   * `RunEngine.chainDecide`): checked now, applied by the host once the turn
   * ends. Throws for any other session, a second decision, or one the chain
   * refuses (a skip with dependents, a resolve that left the merge undone).
   */
  chainDecide(conversationId: string, decision: ChainCoordinatorDecision): Promise<string>
  // A chat agent's bridge to Familiar (spec-familiar-sidekick §4.8). The chat
  // isn't a Familiar session: `conversationId` is the chat's own.
  /**
   * Open a request from a chat (`kleron_familiar_handoff`): source `chat`,
   * under the chat project's access, back-linked to the conversation. Throws
   * when that project has no access, or the directive is one an untrusted
   * request can't be filed under.
   */
  chatHandoff(conversationId: string, input: ChatHandoffInput): { requestId: string }
  /**
   * A hand-off with a `when` (`kleron_familiar_handoff`, spec-familiar-p3 P4):
   * `once` and `recurring` both file a proposal, and nothing is scheduled
   * until the owner approves it. Throws like `chatHandoff`.
   */
  chatSchedule(conversationId: string, input: ChatScheduleInput): ChatScheduleResult
  /** A request this chat handed off, as it stands (`kleron_familiar_result`). Throws for any other. */
  chatResult(conversationId: string, requestId: string): ChatRequestResult
}

/** `kleron_familiar_handoff`'s input, with the chat's project. */
export interface ChatHandoffInput {
  text: string
  /** A directive id or name under the project's access; unset files it by the usual rules. */
  directive?: string
  /** Files (workspace-relative) and board cards the request is about. */
  pins?: ChatHandoffPin[]
  /** The chat's PM root; null when no project is open. */
  projectRoot: string | null
}

/** A hand-off with a `when`: later or on a cadence. */
export interface ChatScheduleInput extends ChatHandoffInput {
  when: SupervisorWhen
}

/** The proposal a scheduled hand-off filed, and the schedule in words for the agent to say back. */
export interface ChatScheduleResult {
  proposalId: string
  schedule: string
  /** The directive it would run under. */
  directive: string
}

export interface ChatHandoffPin {
  kind: 'file' | 'card'
  /** A workspace-relative path, or a card's task id. */
  ref: string
  /** One line: why it matters. */
  note?: string
}

/** An agent's report: its words, and the links and images it found. */
export interface FamiliarReport extends Pick<FamiliarCardUpdate, 'headline' | 'body' | 'next'> {
  attachments?: ReportedAttachment[]
}

/** One chain action from a supervisor turn; `chainId` also takes the workstream tag. */
export type SupervisorChainInput =
  | { chainId: string; action: ChainControlAction }
  | { chainId: string; action: 'skip'; taskId: string; reason: string }
  | {
      chainId: string
      action: 'reprioritize'
      cards: { taskId: string; priority: KanbanPriority }[]
    }
  | { chainId: string; action: 'note'; taskId: string; note: string }

/** `kleron_familiar_schedule`'s input (spec-familiar-p3 §4.2). */
export interface SupervisorScheduleInput {
  text: string
  when: SupervisorWhen
  /** The directive it works under; unset is the request's own. */
  directiveId?: string
  /** Files and board cards each fire is about, beside the request's own context. */
  pins?: ChatHandoffPin[]
}

/**
 * `RequestWhen` as a model gives it: a deferred start as a local date and
 * time (`2026-10-30T23:00`) in `zone`, since it can't count epoch ms.
 */
export type SupervisorWhen =
  | { kind: 'once'; at: string; zone?: string }
  | { kind: 'recurring'; weekdays: Weekday[]; times: string[]; zone?: string }

/** `kleron_familiar_start`'s input (spec-familiar-sidekick §4.5). */
export interface SidekickStartInput {
  title: string
  brief: string
  /** The directive it works under; unset is the request's own. */
  directiveId?: string
  /** False for PM-only work (board, wiki, artifacts), with no worktree. Default true. */
  worktree?: boolean
}

export interface SupervisorRunsQuery {
  /** One run in full, with its recent events. */
  runId?: string
  states?: RunState[]
  accessId?: string
  limit?: number
}

let current: FamiliarToolBridge | null = null

export function setFamiliarToolBridge(bridge: FamiliarToolBridge | null): void {
  current = bridge
}

/** Clear the bridge only if `bridge` is still the one installed. */
export function clearFamiliarToolBridge(bridge: FamiliarToolBridge): void {
  if (current === bridge) current = null
}

export function familiarToolBridge(): FamiliarToolBridge | null {
  return current
}
