// ---------------------------------------------------------------------------
// Ouro — Executor contract (LM-01 / LM-06)
// ---------------------------------------------------------------------------
// Shared interface so local (AgentSessionService / DelegateJobService) and
// async/remote executors are interchangeable. Claude: local `--bg` (proven) +
// web `--cloud` (TTY-gated). Codex: `codex cloud exec|list|apply`. See
// `remote.ts` / wiki `ouro-remote-cli-spike`. Do NOT cross-copy brand flags.
// ---------------------------------------------------------------------------

/** Built-in executor registry ids (LM-07 / LM-08 / LM-17 / LM-18). */
export const LOOP_EXECUTOR_IDS = {
  LOCAL_AGENT: 'local-agent',
  DELEGATE: 'delegate',
  CLAUDE_CLOUD: 'claude-cloud',
  CODEX_CLOUD: 'codex-cloud'
} as const

export type LoopExecutorId = (typeof LOOP_EXECUTOR_IDS)[keyof typeof LOOP_EXECUTOR_IDS]

/** Where the executor actually runs work (LM-19 picker locality). */
export type LoopExecutorLocality = 'local' | 'cloud'

/**
 * Catalog entry for the per-node executor picker (LM-19).
 * Ids match {@link LOOP_EXECUTOR_IDS} / ExecutorRegistry registrations.
 */
export interface LoopExecutorOption {
  id: LoopExecutorId
  /** Short select label. */
  label: string
  /** One-line description for the inspector hint / option description. */
  description: string
  locality: LoopExecutorLocality
  /** Placeholder for TaskNode.agentId when this executor is selected. */
  agentIdHint: string
}

/**
 * Built-in picker options — order is the inspector dropdown order.
 * Default for new Task nodes remains {@link LOOP_EXECUTOR_IDS.LOCAL_AGENT}.
 */
export const LOOP_EXECUTOR_OPTIONS: readonly LoopExecutorOption[] = [
  {
    id: LOOP_EXECUTOR_IDS.LOCAL_AGENT,
    label: 'Local CLI',
    description: 'Run on a local agent brand (Claude / Codex / Cursor / …)',
    locality: 'local',
    agentIdHint: 'Which local agent runs this node — default Claude'
  },
  {
    id: LOOP_EXECUTOR_IDS.DELEGATE,
    label: 'Local model',
    description: 'Cheap local / delegate queue step (also powers guard judges)',
    locality: 'local',
    agentIdHint: 'Cheap delegate model — default from Ouro / Delegator settings'
  },
  {
    id: LOOP_EXECUTOR_IDS.CLAUDE_CLOUD,
    label: 'Claude cloud',
    description: 'Async Claude background / Max subscription (`claude --bg`)',
    locality: 'cloud',
    agentIdHint: 'Optional model override — CLI default when unset'
  },
  {
    id: LOOP_EXECUTOR_IDS.CODEX_CLOUD,
    label: 'Codex cloud',
    description: 'Async Codex Cloud (`codex cloud`) — needs ENV_ID in Settings',
    locality: 'cloud',
    agentIdHint: 'optional — usually leave blank'
  }
] as const

const OPTION_BY_ID = new Map(LOOP_EXECUTOR_OPTIONS.map((o) => [o.id, o]))

/** Look up picker metadata for a registry id (unknown ids → undefined). */
export function loopExecutorOption(id: string | undefined | null): LoopExecutorOption | undefined {
  const key = id?.trim()
  if (!key) return undefined
  return OPTION_BY_ID.get(key as LoopExecutorId)
}

/** Human-readable label for a registry id (falls back to the raw id). */
export function loopExecutorLabel(id: string | undefined | null): string {
  return loopExecutorOption(id)?.label ?? (id?.trim() || 'executor')
}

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
