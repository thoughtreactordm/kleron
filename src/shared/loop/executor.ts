// ---------------------------------------------------------------------------
// Ouro — Executor contract (LM-01 / LM-06)
// ---------------------------------------------------------------------------
// Shared interface so local (AgentSessionService / DelegateJobService) and
// cloud (`claude --bg` / `codex cloud`) executors are interchangeable. The
// registry + implementations live under `src/main/services/loop/executors/`;
// this module stays electron-free for vitest.
// ---------------------------------------------------------------------------

/** Built-in executor registry ids (LM-07 / LM-08 / LM-17 / LM-18). */
export const LOOP_EXECUTOR_IDS = {
  LOCAL_AGENT: 'local-agent',
  DELEGATE: 'delegate',
  CLAUDE_CLOUD: 'claude-cloud',
  CODEX_CLOUD: 'codex-cloud'
} as const

export type LoopExecutorId = (typeof LOOP_EXECUTOR_IDS)[keyof typeof LOOP_EXECUTOR_IDS]

/**
 * Payload handed to {@link Executor.dispatch}. `signal` is main-process only
 * (kill switch / AbortSignal from OuroRuntime) and is never IPC-serialized.
 */
export interface NodeExecution {
  runId: string
  nodeId: string
  iteration: number
  prompt: string
  /** Prior outputs, board-card body, edited checkpoint text, etc. */
  context?: Record<string, unknown>
  /** Optional agent / model override from the Task node. */
  agentId?: string
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultracode'
  signal?: AbortSignal
}

/**
 * Opaque handle returned by `dispatch`. Cloud executors stash a remote
 * session/task id in `remoteId` and leave status `pending` until polled.
 */
export interface ExecHandle {
  id: string
  executorId: string
  remoteId?: string
}

export type ExecStatusKind = 'pending' | 'running' | 'done' | 'failed' | 'cancelled'

export interface ExecStatus {
  handleId: string
  status: ExecStatusKind
  output?: string
  summary?: string
  tokensUsed?: number
  costUsd?: number
  exitCode?: number
  filesChanged?: string[]
  error?: string
}

/**
 * Per-node execution seam. Cloud dispatch MUST return promptly with a
 * `pending` handle — OuroRuntime polls rather than blocking (LM-09).
 */
export interface Executor {
  readonly id: string
  dispatch(execution: NodeExecution): Promise<ExecHandle>
  poll(handle: ExecHandle): Promise<ExecStatus>
  cancel(handle: ExecHandle): Promise<void>
}
