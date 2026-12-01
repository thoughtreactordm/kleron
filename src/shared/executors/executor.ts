// ---------------------------------------------------------------------------
// Executors — one-shot dispatch contract (LM-01 / LM-06)
// ---------------------------------------------------------------------------
// Shared interface so local (AgentSessionService / DelegateJobService) and
// async/remote executors are interchangeable. Claude: local `--bg` (proven) +
// web `--cloud` (TTY-gated). Codex: `codex cloud exec|list|apply`. See
// `remote.ts` / wiki `executors-remote-cli`. Do NOT cross-copy brand flags.
// ---------------------------------------------------------------------------

import type { ClaudePermissionMode, PermissionHandler, ToolGate } from '../permissions'
import type { KleronToolProfile, RunBilling } from '../familiar/helpers'
import { STREAM_TERMINAL_PREFIX } from '../streamEvents'

/**
 * Synthetic chat-conversation id prefix for executor-driven agent turns.
 * These ids are session keys for AgentSessionService / stream terminals only —
 * they are NOT rows in `conversations`, so chat persistence must skip them.
 */
export const EXECUTOR_SESSION_PREFIX = 'exec-'

/** True when `id` is an executor session key (not a persisted chat conversation). */
export function isExecutorSessionId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(EXECUTOR_SESSION_PREFIX)
}

/** True when a stream terminal belongs to an executor session (`stream:exec-…`). */
export function isExecutorStreamTerminalId(terminalId: string | null | undefined): boolean {
  return (
    typeof terminalId === 'string' &&
    terminalId.startsWith(`${STREAM_TERMINAL_PREFIX}${EXECUTOR_SESSION_PREFIX}`)
  )
}

/** Built-in executor registry ids (LM-07 / LM-08 / LM-17 / LM-18). */
export const EXECUTOR_IDS = {
  LOCAL_AGENT: 'local-agent',
  DELEGATE: 'delegate',
  CLAUDE_CLOUD: 'claude-cloud',
  CODEX_CLOUD: 'codex-cloud'
} as const

export type ExecutorId = (typeof EXECUTOR_IDS)[keyof typeof EXECUTOR_IDS]

/** Where the executor actually runs work (LM-19 picker locality). */
export type ExecutorLocality = 'local' | 'cloud'

/**
 * Catalog entry for executor pickers (LM-19).
 * Ids match {@link EXECUTOR_IDS} / ExecutorRegistry registrations.
 */
export interface ExecutorOption {
  id: ExecutorId
  /** Short select label. */
  label: string
  /** One-line description for the picker hint / option description. */
  description: string
  locality: ExecutorLocality
  /** Placeholder for the agent / model override when this executor is selected. */
  agentIdHint: string
}

/**
 * Built-in picker options — order is the dropdown order.
 * The default pick is {@link EXECUTOR_IDS.LOCAL_AGENT}.
 */
export const EXECUTOR_OPTIONS: readonly ExecutorOption[] = [
  {
    id: EXECUTOR_IDS.LOCAL_AGENT,
    label: 'Local CLI',
    description: 'Run on a local agent brand (Claude / Codex / Cursor / …)',
    locality: 'local',
    agentIdHint: 'Which local agent runs this — default Claude'
  },
  {
    id: EXECUTOR_IDS.DELEGATE,
    label: 'Local model',
    description: 'Cheap local / delegate queue step',
    locality: 'local',
    agentIdHint: 'Cheap delegate model — default from Delegator settings'
  },
  {
    id: EXECUTOR_IDS.CLAUDE_CLOUD,
    label: 'Claude cloud',
    description: 'Async Claude background / Max subscription (`claude --bg`)',
    locality: 'cloud',
    agentIdHint: 'Optional model override — CLI default when unset'
  },
  {
    id: EXECUTOR_IDS.CODEX_CLOUD,
    label: 'Codex cloud',
    description: 'Async Codex Cloud (`codex cloud`) — needs ENV_ID in Settings',
    locality: 'cloud',
    agentIdHint: 'optional — usually leave blank'
  }
] as const

const OPTION_BY_ID = new Map(EXECUTOR_OPTIONS.map((o) => [o.id, o]))

/** Look up picker metadata for a registry id (unknown ids → undefined). */
export function executorOption(id: string | undefined | null): ExecutorOption | undefined {
  const key = id?.trim()
  if (!key) return undefined
  return OPTION_BY_ID.get(key as ExecutorId)
}

/** Human-readable label for a registry id (falls back to the raw id). */
export function executorLabel(id: string | undefined | null): string {
  return executorOption(id)?.label ?? (id?.trim() || 'executor')
}

/**
 * Payload handed to {@link Executor.dispatch}. `signal` is main-process only
 * (kill switch / AbortSignal from the caller) and is never IPC-serialized.
 */
export interface ExecutionRequest {
  /** Caller's run id; executors fold it into handle ids and session keys. */
  runId: string
  prompt: string
  /** Executor-specific extras (`cwd`, delegate `files` / `wikiDocs`, …). */
  context?: Record<string, unknown>
  /**
   * The PM root (owner of `.kleron/` and `chat.db`) the run's Kleron tools act
   * on, independent of `context.cwd`. Unset → the window's open project.
   */
  projectRoot?: string
  /** Optional agent / model override. */
  agentId?: string
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultracode'
  signal?: AbortSignal
  /**
   * Answers the run's permission requests main-side instead of the local
   * executor's auto-allow (Familiar's PolicyGate, WS31-8). Main-process only,
   * and only `LocalAgentExecutor` honours it: never hand one to another executor.
   */
  permissionHandler?: PermissionHandler
  /**
   * Routes every tool call of the run through this gate before it runs
   * (Familiar's PolicyGate, WS31-9). The executor refuses a brand that can't
   * be gated (Antigravity, spec-familiar D22) and kills the run when its
   * stream reports a tool no gate decision covers. Main-process only, and only
   * `LocalAgentExecutor` honours it.
   */
  toolGate?: ToolGate
  /**
   * The run's permission mode. With a handler or a tool gate it defaults to
   * `default`, and a mode that skips the host (`bypassPermissions`,
   * `acceptEdits`) throws.
   */
  permissionMode?: ClaudePermissionMode
  /**
   * The Kleron tool set the run's session gets (a Familiar run, WS31-10).
   * Unset → the interactive chat's set. Only `LocalAgentExecutor` honours it.
   */
  toolProfile?: KleronToolProfile
  /**
   * What a Claude run bills (a Familiar run, WS31-25). `api` spawns the session
   * on the Anthropic API key from Settings → Providers → Claude and fails the run
   * if the CLI's init reports any other credential. Unset → the subscription,
   * as every chat. Only `LocalAgentExecutor` honours it.
   */
  billing?: RunBilling
  /**
   * Continue this CLI session instead of starting a new one (a reply on a
   * Familiar request, spec-familiar-sidekick SK4). When it can't be resumed
   * (its transcript is gone, or the cwd moved), a fresh session gets
   * `fallbackPrompt`, which carries the context itself. Only
   * `LocalAgentExecutor` honours it.
   */
  resume?: { sessionId: string; fallbackPrompt: string }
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
  /** Metered usage for brands billed in credits, not tokens (Kiro), in the brand's unit. */
  creditsUsed?: number
  costUsd?: number
  exitCode?: number
  filesChanged?: string[]
  error?: string
  /** The agent CLI's own session id, when its brand reports one (Claude, Kiro, Codex, Cursor). */
  sessionId?: string
}

/**
 * One-shot execution seam. Cloud dispatch MUST return promptly with a
 * `pending` handle — callers poll rather than block (LM-09).
 */
export interface Executor {
  readonly id: string
  dispatch(execution: ExecutionRequest): Promise<ExecHandle>
  poll(handle: ExecHandle): Promise<ExecStatus>
  cancel(handle: ExecHandle): Promise<void>
  /**
   * Give the dispatch in flight for `runId` an owner instruction as its next
   * turn, cutting the live turn short first with `interrupt` (Familiar
   * steering). False when no turn of that run is in flight, or its session
   * can't take one. Only `LocalAgentExecutor` implements it.
   */
  steer?(runId: string, text: string, opts?: { interrupt?: boolean }): boolean
}
