// Stream event types used by main (`StreamParserService`) and the renderer.

import type { ArtifactOpenPayload } from './artifacts'
import type { DelegateRouteInfo } from './delegate/route'
import type { PermissionOption } from './permissions'

export type StreamEventType =
  | 'agent:started'
  | 'agent:reasoning'
  | 'agent:tool-use'
  | 'agent:tool-progress'
  | 'agent:tool-result'
  | 'agent:cost-update'
  | 'agent:complete'
  | 'agent:error'
  /** Non-fatal: shown in the chat, but the turn keeps going (a dropped event). */
  | 'agent:warning'
  | 'agent:raw'
  | 'agent:file-edit'
  | 'agent:shell-cmd'
  | 'agent:thinking'
  | 'agent:handoff'
  | 'agent:usage'
  | 'agent:permission-request'
  | 'agent:task-started'
  | 'agent:task-updated'
  | 'agent:task-done'
  | 'agent:background-complete'
  | 'agent:artifact'
  | 'agent:screenshot'
  /** The agent named the conversation (ACP `session_info_update.title`). */
  | 'agent:title'
  /** The agent changed its own model/mode/options mid-session. */
  | 'agent:config'
  /** The agent replaced its advertised slash-command list (ACP `available_commands_update`). */
  | 'agent:commands'
  /** The agent's context is being, or was, compacted. */
  | 'agent:compaction'
  | 'turn:start'
  | 'turn:end'
  | 'turn:waiting'

/** Out-of-turn background task completion notice, as a standalone message without opening a streaming turn. */

export type TransportMode = 'one-shot' | 'stream-session'

/** Where an `agent:compaction` event sits in a compaction's life. */
export type CompactionPhase = 'started' | 'completed' | 'failed'
/**
 * What set a compaction off: the harness on its own (`auto`), the user (`manual`), or Kleron
 * inferring one from a usage drop (`detected`).
 */
export type CompactionTrigger = 'auto' | 'manual' | 'detected'

export type UsageSource =
  | 'claude'
  | 'codex'
  | 'cursor'
  | 'ollama'
  | 'openai'
  | 'openrouter'
  | 'vercel-gateway'
  | 'kimi'
  | 'antigravity'
  | 'kiro'
  | 'muse'

export interface SessionEntryRef {
  sessionId: string
  entryId: string
}

export interface RewindTarget extends SessionEntryRef {
  /** The message whose turn goes. The agent refuses if the cut would drop anything else. */
  dropsMessageId?: string
}

export interface RewindPoint {
  end?: SessionEntryRef
  /** For a retried reply: the fork it was asked in. Its source is intact, so it works again. */
  from?: RewindTarget
}

export const STREAM_TERMINAL_PREFIX = 'stream:'

/** In-flight turn on a still-alive session, for renderer reattach after a reload. */
export interface ActiveTurnSnapshot {
  terminalId: string
  events: StreamEvent[]
  /** Set when the turn outgrew the journal, which then lost the events after `turn:start`. */
  truncated?: true
}

/**
 * A background task an agent runs out-of-band (a `run_in_background` Bash command, a
 * `Task`/sub-agent, or a `kleron_delegate` job), derived from each brand's own task signals. The
 * turn that spawned it can end while it runs; the conversation auto-resumes when it completes.
 */
export interface BackgroundTask {
  /** Brand task id (CLI `task_id`, delegate job id) — stable across events. */
  id: string
  /** Tool call id of the spawning tool call — matches the tool-use part's `callId`. */
  toolUseId?: string
  /** Task kind, e.g. `local_bash`, `local_agent`, `delegate`. Passed through verbatim (open set). */
  taskType?: string
  /** Human label from `task_started.description` / `task_notification.summary`. */
  label: string
  /** Unix epoch (ms) when the task started, from the parser's clock. */
  startedAt: number
  /**
   * `'queued'` = waiting for a delegate concurrency slot. `'abandoned'` is terminal like
   * `'done'`/`'failed'` but means neither: Kleron stopped waiting (max-wait deadline, interrupt or
   * session stop) and the task may still run server-side, e.g. a dev server. Never repurpose
   * `'failed'` for this.
   */
  status: 'queued' | 'running' | 'done' | 'failed' | 'abandoned'
  /** 1-based queue position while `status === 'queued'`. */
  queuePosition?: number
  /** Number of sibling jobs running in this conversation when queued. */
  runningSiblings?: number
  /** Unix epoch (ms) when the task reached a terminal status. */
  finishedAt?: number
  /** `task_notification.output_file` — path to the captured task output. */
  outputFile?: string
  /** Present when the task is a spawned agent — what the parent asked and what came back. */
  subagent?: SubagentDetails
  /** Auto-routed `kleron_delegate` jobs only: tier, model and escalation hops (WS23-8). */
  route?: DelegateRouteInfo
  /** Delegates only: the folder the job works in. */
  cwd?: string
  /** Its session can stop this one task (`stopTask`). Delegates are stopped as jobs instead. */
  stoppable?: true
  /** Someone stopped it, so `failed` does not mean it went wrong. How far it was. */
  cancelled?: 'queued' | 'running'
  /** Delegates only: how far the job was when Kleron closed. `unknown` means it may have started. */
  lostWhile?: 'queued' | 'running' | 'unknown'
  /** Delegates only: the job that ran this one again. */
  rerunId?: string
}

/** What running one delegate again did: the new job, or why it was refused. */
export interface DelegateRerun {
  id: string
  jobId?: string
  error?: string
}

/**
 * Task events whose `agentId` starts with these belong to no chat: a panel's
 * own delegate jobs (e.g. Prose AI actions) or an external widget's bounded
 * delegate jobs (`widget:<id>`). The Agents panel lists them on their own, and
 * they are never persisted.
 */
export const DETACHED_TASK_OWNER_PREFIX = 'detached:'
export const WIDGET_TASK_OWNER_PREFIX = 'widget:'

/** Canonical owner / conversationId for a widget's delegate jobs (`widget:<id>`). */
export function widgetTaskOwner(widgetId: string): string {
  return `${WIDGET_TASK_OWNER_PREFIX}${widgetId}`
}

export function isDetachedTaskOwner(agentId: string): boolean {
  return (
    agentId.startsWith(DETACHED_TASK_OWNER_PREFIX) || agentId.startsWith(WIDGET_TASK_OWNER_PREFIX)
  )
}

/**
 * Tool-result text kept per event, across every brand. Results are display-only
 * (never re-injected as history), so the cap bounds chat.db growth, not prompts.
 * Large enough for typical JSON payloads to arrive whole and parse.
 */
export const TOOL_RESULT_MAX_CHARS = 8000

/**
 * Clip tool-result text to `TOOL_RESULT_MAX_CHARS`, flagging the cut. With `preferTail` (e.g.
 * failed command output) keep a short leading excerpt plus the trailing failure lines, so compiler
 * or test errors at the bottom of long logs are never dropped.
 */
export function clipToolResult(
  text: string,
  opts?: { preferTail?: boolean }
): { content: string; truncated?: true } {
  if (text.length <= TOOL_RESULT_MAX_CHARS) return { content: text }
  if (opts?.preferTail) {
    const headLen = 1500
    const approxOmitted = text.length - TOOL_RESULT_MAX_CHARS
    const marker = `\n… [clipped ${approxOmitted.toLocaleString()} characters] …\n`
    const tailLen = Math.max(0, TOOL_RESULT_MAX_CHARS - headLen - marker.length)
    const omitted = text.length - headLen - tailLen
    const finalMarker = `\n… [clipped ${omitted.toLocaleString()} characters] …\n`
    const finalTailLen = Math.max(0, TOOL_RESULT_MAX_CHARS - headLen - finalMarker.length)
    return {
      content: `${text.slice(0, headLen)}${finalMarker}${text.slice(text.length - finalTailLen)}`,
      truncated: true
    }
  }
  return { content: text.slice(0, TOOL_RESULT_MAX_CHARS), truncated: true }
}

/**
 * Brand-neutral view of a spawned agent: Claude `Agent`/`Task` (task_type `local_agent`),
 * Antigravity `invoke_subagent` children and `kleron_delegate` jobs all normalize to this. Later
 * events may carry only the fields they learned, so consumers merge, never replace.
 */
export interface SubagentDetails {
  source: 'codex-native' | 'claude-native' | 'antigravity-native' | 'kleron-delegate'
  /** The exact prompt the parent gave the subagent. */
  prompt?: string
  /** Subagent type / role, e.g. `general-purpose` or an Antigravity role name. */
  role?: string
  model?: string
  /** Final output (or the brand's summary of it) once the task is terminal. */
  result?: string
  /** `kleron_delegate` only: the call's other arguments. Not every agent's chat saves its calls. */
  call?: Record<string, unknown>
}

/** One unit of a subagent's own activity — carried by `agent:task-updated` as
 *  `subagentStep` and appended, in arrival order, to that task's history. */
export interface SubagentStep {
  kind: 'text' | 'tool-use' | 'tool-result'
  timestamp: number
  text?: string
  toolName?: string
  toolInput?: unknown
  /** Links a subagent tool-use to its tool-result. */
  callId?: string
  isError?: boolean
}

/** A permission suggestion the CLI attaches to a `can_use_tool` request — e.g.
 *  `{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }`. The host
 *  may surface these as "always allow" affordances. */
export interface PermissionSuggestion {
  type: string
  mode?: string
  destination?: string
  [key: string]: unknown
}

/**
 * In-band tool error when a second blocking interaction arrives while one is already pending for
 * the conversation. The broker refuses rather than queues, so a parallel batch cannot stack live
 * cards. The renderer reuses this copy for Claude's native AskUserQuestion, which skips the
 * broker.
 */
export const INTERACTION_BUSY_MESSAGE =
  'A blocking interaction is already awaiting the user; wait for their response before issuing another.'

/**
 * In-band tool result for a blocking interaction that outlives the MCP client's 60s default
 * timeout. The broker detaches the call at `agents.mcp.interactionAckSeconds` and returns this;
 * the card stays live and the answer arrives as a new user turn. Not an error: retrying is wrong.
 */
export const INTERACTION_DETACHED_MESSAGE =
  'Still waiting on the user — the card is on screen and has not been answered yet. ' +
  'This is not an error and nothing was lost. ' +
  'Do NOT call this tool again and do NOT retry: a second blocking interaction in the same ' +
  'conversation is refused while this one is live. ' +
  'End your turn now with a brief note that you are waiting. ' +
  "The user's response arrives as a new user message, and you continue from there."

/** Payload carried by an `agent:permission-request` StreamEvent — the renderer's
 *  contract for rendering a permission / AskUserQuestion / plan-approval card and
 *  replying via `claudeStream:respondToPermission`. */
export interface PermissionRequest {
  /** Correlates the eventual `control_response` back to the CLI's request. */
  requestId: string
  toolName: string
  toolInput: Record<string, unknown>
  /** Short human description the CLI provides (e.g. the target file path). */
  description?: string
  /** Anthropic tool_use id the permission gates. */
  toolUseId?: string
  permissionSuggestions?: PermissionSuggestion[]
  /**
   * Agent-supplied choices (ACP). When present the card renders exactly these
   * and replies with the chosen `optionId`; absent means Claude's allow/deny.
   */
  options?: PermissionOption[]
  /** Kleron's command policy already refused this request — shown as denied, never allowable. */
  policyDenied?: { reason: string }
  /** Epoch ms the renderer queued it; the Hub's Needs you sorts by it. */
  receivedAt?: number
}

export interface StreamEvent {
  /** Turn-scoped answer or summary segment. */
  segmentId?: string
  replaceSegment?: boolean
  type: StreamEventType
  /** Terminal tab ID — unique key for this agent run. */
  agentId: string
  /** Human-readable agent label (e.g. "Claude", "Cursor"). */
  agentLabel?: string
  timestamp: number
  /** Human-readable one-line summary of the event. */
  message: string
  /** Structured error classification for `agent:error` events with dedicated UI handling. */
  errorCode?: 'oom-kill' | 'process-died'
  /** Present when `errorCode === 'oom-kill'`: scope cap and observed peak in bytes. */
  oom?: {
    memoryLimitBytes: number
    memoryPeakBytes?: number
  }
  /** Model name from system/init event. */
  model?: string
  /** Tool name for tool-use / tool-result events. */
  toolName?: string
  /** Tool input payload for tool-use events. */
  toolInput?: unknown
  /** Tool call ID linking tool-use → tool-result. */
  callId?: string
  /** On a tool-use event: it corrects the row already shown for `callId`. */
  replacesCall?: true
  /** Tool result content (truncated). */
  content?: string
  /** Whether the tool result is an error. */
  isError?: boolean
  /** Shell exit code for command tool results, when the brand reports one. */
  exitCode?: number
  /** Tool result content was clipped to TOOL_RESULT_MAX_CHARS. */
  truncated?: boolean
  /** Background task id associated with a tool-result completion (e.g. `task-730`). */
  taskId?: string
  /** Originating command or tool summary for an attributed tool-result. */
  sourceSummary?: string
  /** Final duration in ms for a background task completion. */
  durationMs?: number
  /** Cost in USD (session-wide). */
  costUsd?: number
  /** Brand/source that produced this usage snapshot. */
  usageSource?: UsageSource
  codexModels?: Array<{
    model: string
    label: string
    efforts: import('./modelCapabilities').ReasoningEffort[]
    default: boolean
  }>
  contextCompacted?: boolean
  /** Input token count (session-wide). */
  inputTokens?: number
  /** Output token count (session-wide). */
  outputTokens?: number
  /** Cache creation tokens (session-wide). */
  cacheCreateTokens?: number
  /** Cache read tokens (session-wide). */
  cacheReadTokens?: number
  /** Per-turn input tokens. */
  turnInputTokens?: number
  /** Per-turn output tokens. */
  turnOutputTokens?: number
  /** Per-turn cost in USD. */
  turnCostUsd?: number
  /** Metered usage (session-wide) for brands billed in credits, not USD (Kiro). */
  creditsUsed?: number
  /** Per-turn metered usage in `creditUnit`. */
  turnCreditsUsed?: number
  /** Plural unit name for the credit fields, as the brand reports it (e.g. `credits`). */
  creditUnit?: string
  /** Raw unparseable line content. */
  line?: string
  /** CLI session identifier (Claude `session_id`) — used to resume a session on subsequent turns. */
  sessionId?: string
  /**
   * Claude's init: where its credentials came from (`none` = subscription login,
   * `ANTHROPIC_API_KEY` = the env key). An API-billed Familiar run checks it.
   */
  apiKeySource?: string
  /** Tokens occupying the model's context window on the latest turn (input + cache_read + cache_creation). */
  contextUsedTokens?: number
  /** Model context window limit (e.g. 200_000 or 1_000_000). */
  contextLimit?: number
  /** Context window use (0–100) for brands that report a percentage, not tokens (Kiro). */
  contextPercentUsed?: number
  /** Unix epoch (seconds) when the 5h rate-limit window resets. */
  fiveHourResetsAt?: number
  /** Actual 5h window usage percentage (0–100) reported by the API. */
  fiveHourPercentUsed?: number
  /** Unix epoch (seconds) when the 7-day rate-limit window resets. */
  sevenDayResetsAt?: number
  /** Actual 7-day window usage percentage (0–100) reported by the API. */
  sevenDayPercentUsed?: number
  /** True when the account is currently consuming overage capacity. */
  isUsingOverage?: boolean
  /** Turns the user started in this stream session. Kiro only reports the finished ones. */
  turnCount?: number
  /** On a turn's end: the last entry the turn added to the agent's own session. */
  sessionEntry?: SessionEntryRef
  /** Unix epoch (ms) when the stream session started (first system/init). */
  sessionStartedAt?: number
  /**
   * Rate-limit status from rate_limit_event. `allowed`, or `<status>:<window>`
   * when limited (e.g. `rate_limited:seven_day`), so the HUD can expire the
   * pill at the right window's reset.
   */
  rateLimitStatus?: string
  /** Reason the prompt cache was missed (e.g. "tools_changed"). */
  cacheMissReason?: string
  /** Permission request payload — present only on `agent:permission-request`. */
  permission?: PermissionRequest
  /**
   * On `turn:end` and `turn:waiting`: the agent ran this turn by itself because a background task
   * ended, and said and did nothing in it. A message sent meanwhile still has its answer coming.
   */
  answeredNothing?: true
  /** In-flight background tasks parking the turn — present on `turn:waiting`. */
  pendingTasks?: BackgroundTask[]
  /** The task this event concerns — present on `agent:task-*` events. */
  backgroundTask?: BackgroundTask
  /** A subagent's own step — present on `agent:task-updated` for tasks with `subagent`. */
  subagentStep?: SubagentStep
  /** The artifact just published, present on `agent:artifact`. */
  artifact?: ArtifactOpenPayload
  /**
   * A screenshot the agent captured, present on `agent:screenshot`; it lands an inline image card
   * in the transcript as visible proof of the shot.
   */
  screenshot?: AgentScreenshotPayload
  /** The agent-generated conversation title — present on `agent:title`. */
  title?: string
  /** The agent's own model/mode change — present on `agent:config`. */
  config?: AgentConfigReport
  /** The agent's advertised slash commands — present on `agent:commands`. An empty list clears the menu. */
  commands?: AgentCommand[]
  /** Compaction fields, present on `agent:compaction`. */
  compactionPhase?: CompactionPhase
  /** Absent on `started`: Claude only names the trigger at the boundary. */
  compactionTrigger?: CompactionTrigger
  compactionPreTokens?: number
  compactionPostTokens?: number
  compactionSummary?: string
  compactionCheckpointId?: string
  /** Why it failed — present on `phase: 'failed'` when the harness says. */
  compactionError?: string
}

/** One agent-advertised slash command (ACP `available_commands_update`, Claude `init`/`commands_changed`). */
export interface AgentCommand {
  name: string
  description: string
  /** The agent's argument hint (ACP `input.hint`, Claude `argumentHint`), verbatim, when the command takes an argument. */
  hint?: string
  /** Optional classification used by the slash menu for icons (e.g. sparkle for skills). */
  kind?: 'skill' | 'builtin' | 'command'
}

/**
 * Payload carried by `agent:config`: what the agent says its session now runs
 * (ACP `config_option_update` / `current_mode_update`). Ids are agent-native
 * and opaque. Fields the update didn't carry are absent, so consumers merge.
 */
export interface AgentConfigReport {
  model?: string
  mode?: string
  /** The full advertised option set, when the update carried one. */
  options?: AgentConfigOption[]
}

/** One agent-advertised select option (model, mode, effort, …). */
export interface AgentConfigOption {
  id: string
  name: string
  category?: string
  currentValue: string
  values: Array<{ value: string; name: string }>
}

/** Payload carried by an `agent:screenshot` StreamEvent. */
export interface AgentScreenshotPayload {
  /** `data:<mime>;base64,…` of the (already downscaled) capture. */
  dataUri: string
  /** e.g. "image/png", "image/jpeg". */
  mediaType: string
  /** Short label shown with the image (e.g. the preview URL + scope). */
  caption?: string
}

export interface AgentCostData {
  agentId: string
  inputTokens: number
  outputTokens: number
  costUsd: number
  cacheCreateTokens: number
  cacheReadTokens: number
  turnInputTokens?: number
  turnOutputTokens?: number
  turnCostUsd?: number
}

/** Structured handoff emitted on agent completion. */
export interface HandoffData {
  agentId: string
  agentLabel: string
  completedAt: number
  filesChanged: { path: string; action: 'created' | 'modified' | 'deleted' }[]
  cost: AgentCostData
}

/**
 * The transcript row id for the reply a turn produces, derived from the turn's
 * own `turn:start` so main and every renderer watching the same stream name the
 * same row (spec-kleron-remote R1-10). Same trick as the compaction divider's
 * `compaction-<agentId>-<timestamp>`: the event carries the only identity both
 * processes share, and turns on a terminal are serial, so the pair is unique.
 *
 * Main writes the row when the turn ends; a renderer that is there replaces it
 * with its own richer bubble under this id rather than inserting a second one.
 */
export function replyIdForTurn(turnStart: Pick<StreamEvent, 'agentId' | 'timestamp'>): string {
  return `reply-${turnStart.agentId}-${turnStart.timestamp}`
}

/**
 * As {@link replyIdForTurn}, for an out-of-turn background completion
 * (WS31-12). Keyed on the run's own call id where there is one — two runs can
 * settle in the same millisecond — and on the timestamp otherwise.
 */
export function backgroundReplyId(
  event: Pick<StreamEvent, 'agentId' | 'timestamp' | 'callId'>
): string {
  return `bg-${event.agentId}-${event.callId ?? event.timestamp}`
}
