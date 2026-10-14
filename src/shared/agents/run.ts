// ---------------------------------------------------------------------------
// Shared AgentRun model — the run-centric data the Agents panel renders.
// ---------------------------------------------------------------------------
//
// A "run" is one agent's work inside one conversation. It deliberately mirrors
// the per-conversation foundation (Workstream B): the renderer keys stream state
// by `conversationId` and the main process names each stream terminal
// `stream:{conversationId}`, so a run's identity IS its conversation. A worktree
// is a *property* of a run (the filesystem the agent ran in), not a separate
// concept — FAFO runs simply have no worktree and report `(main)`.
//
// This type lives in `shared/` because C2 persists runs through the main-process
// SQLite chat store; main and renderer must agree on the same shape rather than
// drift two parallel definitions across the IPC boundary.

import type { UsageSource } from '../streamEvents'

/** Lifecycle of a run, derived from the owning conversation's session status. */
export type AgentRunStatus =
  | 'running' // a turn is actively streaming
  | 'idle' // persistent stream session alive between turns
  | 'done' // session ended cleanly
  | 'error' // session ended in error
  | 'timed-out' // session idle-timed-out

/** Branch label shown for FAFO runs that ran in the project root, not a worktree. */
export const MAIN_BRANCH_LABEL = '(main)'

/**
 * Session-wide token counts from `agent:usage`. Each is undefined when the brand
 * doesn't report it (Kiro reports credits), so "no data" never reads as zero.
 */
export interface RunTokens {
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheCreateTokens?: number
}

export const RUN_TOKEN_FIELDS = [
  'inputTokens',
  'outputTokens',
  'cacheReadTokens',
  'cacheCreateTokens'
] as const satisfies readonly (keyof RunTokens)[]

/** The summable activity counters; the `*Since` fields are open intervals, not sums. */
export const RUN_ACTIVITY_FIELDS = [
  'toolCalls',
  'toolErrors',
  'busyMs',
  'waitingMs'
] as const satisfies readonly (keyof RunActivity)[]

/**
 * Tool and time activity (WS9-27). Each field is undefined for runs that
 * predate it; `waitingMs` is also undefined for brands with no approval path
 * (Codex), so "never asked" doesn't read as zero time spent waiting.
 */
export interface RunActivity {
  /** Distinct tool calls, counted once per call id. */
  toolCalls?: number
  /** Tool calls whose result was an error. */
  toolErrors?: number
  /** Closed turn time, excluding time spent waiting on the user. */
  busyMs?: number
  /** Closed time spent on a pending permission or question. */
  waitingMs?: number
  /** Start of the open busy stretch, if a turn is running now. */
  busySince?: string
  /** Start of the open wait, if the user is being asked now. */
  waitingSince?: string
}

/**
 * What a worktree run changed since its branch point, uncommitted edits
 * included (WS9-28). A snapshot of the whole worktree, not a per-run delta, so
 * runs sharing a worktree are never summed. Undefined for main-checkout runs,
 * which can't be attributed by branch.
 */
export interface RunChurn {
  diffFiles?: number
  linesAdded?: number
  linesRemoved?: number
}

export interface AgentRun extends RunTokens, RunActivity, RunChurn {
  /** Owning conversation id — the run's stable identity. */
  conversationId: string
  /** Stream terminal id (`stream:{conversationId}`) — the parser-feed routing key. */
  terminalId: string
  /** Human-readable agent label (e.g. "Claude", "Cursor"). */
  agentLabel: string
  /**
   * Exact model id/version the agent ran (e.g. "claude-opus-4-8", "gpt-5.4",
   * "composer-2", or an Ollama model name). Part of the run's identity together
   * with `conversationId` — switching model mid-conversation starts a new run.
   * Empty string when unknown (legacy pre-model rows).
   */
  model: string
  /** Agent icon key, when known (from the conversation row). */
  agentIcon?: string
  /** Conversation title, for the card heading. */
  title: string
  /** Live lifecycle status. */
  status: AgentRunStatus
  /** Worktree id when the run is isolated; undefined for FAFO/main runs. */
  worktreeId?: string
  /** Worktree branch, or `(main)` for FAFO runs. */
  branch: string
  /** Accumulated session cost in USD. */
  costUsd: number
  /** Who reported the run's usage; decides how its tokens are priced. */
  usageSource?: UsageSource
  /** Metered usage in `creditUnit`, for brands billed in credits (Kiro). */
  creditsUsed?: number
  creditUnit?: string
  /** Turns completed in this run's stream session. */
  turnCount: number
  /** Distinct files changed by the agent (from the completion handoff); see `diffFiles`. */
  filesChanged: number
  /** ISO timestamp of the first observed stream event for this run. */
  startedAt?: string
  /** ISO timestamp of the most recent observed stream event for this run. */
  updatedAt?: string
}

/**
 * One conversation's runs folded into a single panel row (D2). Token fields sum
 * runs[] per field, staying undefined when no run reported that field. Churn is
 * the newest run's snapshot, since every run in a worktree sees the same diff.
 */
export interface ConversationRunGroup extends RunTokens, RunActivity, RunChurn {
  conversationId: string
  title: string
  agentLabel: string
  agentIcon?: string
  /** Every run for this conversation, newest activity first. runs[0] is the current one. */
  runs: AgentRun[]
  /** Distinct displayable models, newest first. */
  models: string[]
  /** Live run's status if one is active, else runs[0].status. */
  status: AgentRunStatus
  /** Sum of runs[].costUsd. */
  costUsd: number
  /** Earliest startedAt across runs. */
  startedAt?: string
  /** Latest updatedAt across runs. */
  updatedAt?: string
  /** From the live worktree binding (as today), else undefined. */
  worktreeId?: string
  branch?: string
}

/** Active runs (still on a live session) sort above terminal ("history") runs. */
export function isActiveRunStatus(status: AgentRunStatus): boolean {
  return status === 'running' || status === 'idle'
}
