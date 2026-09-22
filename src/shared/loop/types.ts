// ---------------------------------------------------------------------------
// Ouro — Loop graph + run-state shapes (LM-01)
// ---------------------------------------------------------------------------
// Contract every downstream LM builds on. Persisted as `.kleron/loops/*.ouro.json`
// (LM-03) and SQLite run rows (LM-04). Electron-free for vitest.
// ---------------------------------------------------------------------------

import type { GuardAction, GuardSpec, JudgeVerdict, Predicate } from './guards'
import type { LoopExecutorId } from './executor'
import { STREAM_TERMINAL_PREFIX } from '../streamEvents'

/** Current on-disk schema version for {@link LoopGraph}. Bump with migrations. */
export const LOOP_GRAPH_VERSION = 1 as const

export type LoopGraphVersion = typeof LOOP_GRAPH_VERSION

/** Loop definitions directory, relative to the project root (LM-03). */
export const LOOP_GRAPHS_DIR = '.kleron/loops'

/** On-disk filename suffix for a {@link LoopGraph} (`<slug>.ouro.json`). */
export const LOOP_GRAPH_EXT = '.ouro.json'

/** Renderer ⇆ main broadcast channel fired when `.kleron/loops/` changes. */
export const LOOP_CHANGED_CHANNEL = 'loop:changed'

/** Renderer ⇆ main push channel for live run status (LM-05 / LM-09 / LM-14). */
export const LOOP_RUN_EVENT_CHANNEL = 'loop:run-event'

/**
 * Synthetic chat-conversation id prefix for Ouro local-agent turns (LM-07).
 * These ids are session keys for AgentSessionService / stream terminals only —
 * they are NOT rows in `conversations`, so chat persistence must skip them.
 */
export const OURO_CONVERSATION_PREFIX = 'ouro-'

/** True when `id` is an Ouro loop session key (not a persisted chat conversation). */
export function isOuroConversationId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(OURO_CONVERSATION_PREFIX)
}

/** True when a stream terminal belongs to an Ouro loop session (`stream:ouro-…`). */
export function isOuroStreamTerminalId(terminalId: string | null | undefined): boolean {
  return (
    typeof terminalId === 'string' &&
    terminalId.startsWith(`${STREAM_TERMINAL_PREFIX}${OURO_CONVERSATION_PREFIX}`)
  )
}

export type LoopNodeKind =
  | 'task'
  | 'guard'
  | 'branch'
  | 'loop-back'
  | 'board-source'
  | 'human'
  | 'notify'

/** Canvas position persisted on each node (Vue Flow round-trip — LM-13). */
export interface LoopNodePosition {
  x: number
  y: number
}

interface LoopNodeBase {
  id: string
  kind: LoopNodeKind
  /** Optional display label on the canvas. */
  label?: string
  position: LoopNodePosition
}

/**
 * Well-known branch route keys. {@link BranchNode.routes} is authoritative;
 * {@link LoopEdge.label} mirrors them for canvas display.
 */
export type BranchRouteKey =
  | JudgeVerdict
  | GuardAction
  | 'approve'
  | 'reject'
  | 'edit-and-continue'
  | (string & {})

/** Run a prompt on a chosen executor (local CLI / delegate / cloud). */
export interface TaskNode extends LoopNodeBase {
  kind: 'task'
  prompt: string
  /** Registry id — see {@link LoopExecutorId} / LM-06. */
  executorId: LoopExecutorId | (string & {})
  /** AgentConfig id / brand-qualified model when the executor needs one. */
  agentId?: string
  /** Reasoning effort override for brands that support it. */
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultracode'
}

/** Evaluate a {@link GuardSpec}; may pause / notify / escalate. */
export interface GuardNode extends LoopNodeBase {
  kind: 'guard'
  guard: GuardSpec
}

/**
 * Route on a prior verdict. `routes` is authoritative for the runtime;
 * matching edges should carry the same key in {@link LoopEdge.label}.
 */
export interface BranchNode extends LoopNodeBase {
  kind: 'branch'
  routes: Partial<Record<BranchRouteKey, string>>
  /** Fallback target when no route key matches. */
  defaultTargetId?: string
}

/**
 * Jump back to `targetNodeId` — the actual loop. Runtime owns the counter;
 * `until` / `maxIterations` stop the cycle (alongside graph-level caps).
 */
export interface LoopBackNode extends LoopNodeBase {
  kind: 'loop-back'
  targetNodeId: string
  until?: Predicate | Predicate[]
  /** Per-node cap; graph `defaults.maxIterations` still applies as a hard ceiling. */
  maxIterations?: number
}

/** Pull kanban cards from a column and drive them through stages (LM-20). */
export interface BoardSourceNode extends LoopNodeBase {
  kind: 'board-source'
  /** Kanban column `status` id to iterate. */
  sourceStatus: string
  workstream?: string
  /** Ordered column ids cards move through as the loop progresses. */
  stageStatuses?: string[]
}

/** Human checkpoint — approve / reject / edit-and-continue (LM-11 / LM-15). */
export type CheckpointDecision = 'approve' | 'reject' | 'edit-and-continue'

/** All decisions a {@link HumanNode} accepts when `decisions` is omitted. */
export const ALL_CHECKPOINT_DECISIONS: readonly CheckpointDecision[] = [
  'approve',
  'reject',
  'edit-and-continue'
] as const

/**
 * IPC / runtime payload for a checkpoint decision (LM-11).
 * Resume a paused HumanNode / paused-guard / alarm gate via `loop:decide`.
 */
export interface CheckpointDecisionInput {
  decision: CheckpointDecision
  /** Edited prompt/output for `edit-and-continue` (required for that decision). */
  editedText?: string
  /** Optional note recorded on the gate iteration row. */
  note?: string
}

export interface HumanNode extends LoopNodeBase {
  kind: 'human'
  prompt: string
  /** Defaults to all three when omitted. */
  decisions?: CheckpointDecision[]
}

/** Fire a toast / push / alarm without pausing (unless channel is `alarm`). */
export type NotifyChannel = 'toast' | 'push' | 'alarm'

export interface NotifyNode extends LoopNodeBase {
  kind: 'notify'
  message: string
  channel: NotifyChannel
}

export type LoopNode =
  | TaskNode
  | GuardNode
  | BranchNode
  | LoopBackNode
  | BoardSourceNode
  | HumanNode
  | NotifyNode

export type LoopEdgeKind = 'flow' | 'branch'

/**
 * Graph edge. For branch hubs, `label` mirrors {@link BranchNode.routes}
 * (display + validation); the runtime resolves the next node from `routes`.
 */
export interface LoopEdge {
  id: string
  source: string
  target: string
  kind?: LoopEdgeKind
  label?: BranchRouteKey
}

/** Per-graph safety defaults (settings in LM-02 supply global fallbacks). */
export interface LoopGraphDefaults {
  maxIterations: number
  tokenBudget?: number
  costBudgetUsd?: number
  wallClockMs?: number
  /** Default executor for Task nodes that omit `executorId`. */
  executorId?: LoopExecutorId | (string & {})
  /** Default guard-judge model id. */
  judgeModel?: string
}

/**
 * Git-tracked loop definition (`.kleron/loops/<slug>.ouro.json`).
 * `version` is locked at {@link LOOP_GRAPH_VERSION} for this shape.
 */
export interface LoopGraph {
  version: LoopGraphVersion
  id: string
  name: string
  description?: string
  nodes: LoopNode[]
  edges: LoopEdge[]
  defaults: LoopGraphDefaults
  /** Explicit entry; when omitted, runtime picks a node with no inbound edges. */
  entryNodeId?: string
  createdAt?: string
  updatedAt?: string
}

/** Fields accepted when creating a graph. Only `name` is required. */
export interface LoopGraphCreate {
  name: string
  /** Explicit id / filename slug (derived from `name` when omitted). */
  id?: string
  description?: string
  nodes?: LoopNode[]
  edges?: LoopEdge[]
  defaults?: Partial<LoopGraphDefaults>
  entryNodeId?: string
}

/**
 * Mutable fields on an existing graph. `id` is immutable (filename identity);
 * pass a full replacement for `nodes` / `edges` / `defaults` when editing.
 */
export interface LoopGraphUpdate {
  name?: string
  description?: string | null
  nodes?: LoopNode[]
  edges?: LoopEdge[]
  defaults?: Partial<LoopGraphDefaults>
  entryNodeId?: string | null
}

export type RunStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'awaiting-remote'
  | 'done'
  | 'failed'
  | 'killed'

export interface BudgetSpent {
  tokens: number
  costUsd: number
  wallClockMs: number
}

/**
 * Live / persisted run cursor (LM-04). Survives app restart so checkpoints
 * and awaiting-remote polls can resume.
 */
export interface RunState {
  status: RunStatus
  /** 0 before the first LoopBack; increments each time a LoopBack fires. */
  iteration: number
  budgetSpent: BudgetSpent
  activeNodeId: string | null
  pauseReason?: string
  error?: string
  /** Cloud / async handle id while `status === 'awaiting-remote'`. */
  pendingExecHandleId?: string
}

export type IterationRecordStatus = 'running' | 'done' | 'failed' | 'cancelled' | 'awaiting-remote'

/**
 * One node visit within a run. Streamed into the live overlay (LM-14) and
 * persisted under `loop_iterations` (LM-04).
 */
export interface IterationRecord {
  id: string
  runId: string
  iteration: number
  nodeId: string
  nodeKind: LoopNodeKind
  startedAt: string
  endedAt?: string
  status: IterationRecordStatus
  executorId?: string
  output?: string
  summary?: string
  tokensUsed?: number
  costUsd?: number
  exitCode?: number
  filesChanged?: string[]
  /** Guard / judge / human outcome when applicable. */
  verdict?: JudgeVerdict | GuardAction | CheckpointDecision
  reason?: string
  error?: string
}

/**
 * Persisted run envelope (LM-04). Wraps {@link RunState} with graph linkage and
 * lifecycle timestamps so a loop survives an app restart.
 */
export interface LoopRun {
  id: string
  /** {@link LoopGraph.id} of the definition being executed. */
  graphId: string
  state: RunState
  createdAt: string
  updatedAt: string
  startedAt?: string
  endedAt?: string
}

/** Fields accepted when creating a run. Only `graphId` is required. */
export interface LoopRunCreate {
  graphId: string
  /** Explicit run id (ULID minted when omitted). */
  id?: string
  /** Optional initial cursor (defaults to idle / iteration 0). */
  state?: Partial<RunState>
}

/** Patchable run-cursor fields (runtime / guard / checkpoint writers). */
export type LoopRunStatePatch = Partial<RunState>

/**
 * Live-run event kinds pushed on {@link LOOP_RUN_EVENT_CHANNEL}.
 * Lifecycle transitions come from LM-05 handlers; runtime ticks (LM-09) add
 * `state-updated` / `iteration-updated` / node enter-exit.
 */
export type LoopRunEventType =
  | 'run-created'
  | 'run-started'
  | 'run-paused'
  | 'run-resumed'
  | 'run-stopped'
  | 'run-killed'
  | 'run-failed'
  | 'run-done'
  | 'state-updated'
  | 'iteration-updated'
  | 'node-entered'
  | 'node-exited'

/**
 * Payload for `loop:run-event`. Always carries the latest {@link RunState}
 * so the overlay (LM-14) can paint without a follow-up fetch.
 */
export interface LoopRunEvent {
  type: LoopRunEventType
  runId: string
  graphId: string
  state: RunState
  /** ISO-8601 timestamp when the event was emitted. */
  at: string
  /** Optional iteration row for node / iteration updates. */
  iteration?: IterationRecord
  reason?: string
}
