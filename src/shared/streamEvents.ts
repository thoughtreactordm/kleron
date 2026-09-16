// ---------------------------------------------------------------------------
// Shared Stream Event Types — used by main (StreamParserService) and renderer
// ---------------------------------------------------------------------------

import type { ArtifactOpenPayload } from './artifacts'

export type StreamEventType =
  | 'agent:started'
  | 'agent:reasoning'
  | 'agent:tool-use'
  | 'agent:tool-result'
  | 'agent:cost-update'
  | 'agent:complete'
  | 'agent:error'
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
  | 'agent:artifact'
  | 'agent:screenshot'
  | 'turn:start'
  | 'turn:end'
  | 'turn:waiting'

export type TransportMode = 'one-shot' | 'stream-session'

export type UsageSource =
  | 'claude'
  | 'codex'
  | 'cursor'
  | 'ollama'
  | 'openai'
  | 'openrouter'
  | 'kimi'
  | 'antigravity'

export const STREAM_TERMINAL_PREFIX = 'stream:'

/** In-flight turn on a still-alive session, for renderer reattach after a reload. */
export interface ActiveTurnSnapshot {
  terminalId: string
  events: StreamEvent[]
}

/** A background task the CLI is running out-of-band (a `run_in_background` Bash
 *  command, or a `Task`/sub-agent). Derived from the CLI's `system/task_*`
 *  events. The turn that spawned it can end while the task is still in flight —
 *  the CLI auto-resumes the conversation when the task completes. */
export interface BackgroundTask {
  /** CLI `task_id` — stable across started/updated/notification events. */
  id: string
  /** Anthropic tool_use id of the spawning tool call. */
  toolUseId?: string
  /** CLI `task_type`, e.g. `local_bash`. Passed through verbatim (open set). */
  taskType?: string
  /** Human label from `task_started.description` / `task_notification.summary`. */
  label: string
  /** Unix epoch (ms) when the task started, from the parser's clock. */
  startedAt: number
  status: 'running' | 'done' | 'failed'
  /** Unix epoch (ms) when the task reached a terminal status. */
  finishedAt?: number
  /** `task_notification.output_file` — path to the captured task output. */
  outputFile?: string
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
 * In-band tool error when a second blocking interaction arrives while one is
 * already pending for the conversation. The broker refuses (does not queue)
 * so a parallel `kleron_ask_user` / `kleron_propose_plan` / gated-tool batch
 * cannot stack live cards. Renderer uses the same copy for Claude's native
 * AskUserQuestion path, which does not go through the broker.
 */
export const INTERACTION_BUSY_MESSAGE =
  'A blocking interaction is already awaiting the user; wait for their response before issuing another.'

/**
 * In-band tool result when a blocking interaction outlives the MCP client's
 * request timeout. Agent CLIs call tools through the MCP SDK client with no
 * `RequestOptions`, so the call is abandoned after the SDK default of 60s —
 * far shorter than a human takes to answer a planning question. Rather than
 * write into a response nobody is reading, the broker *detaches* the tool call
 * at `agents.mcp.interactionAckSeconds` and hands back this text. The card
 * stays live, the conversation's admission slot stays claimed, and the user's
 * answer is delivered as a fresh user turn instead.
 *
 * Deliberately NOT an error result: the question was not lost and nothing
 * failed, so a retry is exactly the wrong reaction.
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
}

export interface StreamEvent {
  type: StreamEventType
  /** Terminal tab ID — unique key for this agent run. */
  agentId: string
  /** Human-readable agent label (e.g. "Claude", "Cursor"). */
  agentLabel?: string
  timestamp: number
  /** Human-readable one-line summary of the event. */
  message: string
  /** Model name from system/init event. */
  model?: string
  /** Tool name for tool-use / tool-result events. */
  toolName?: string
  /** Tool input payload for tool-use events. */
  toolInput?: unknown
  /** Tool call ID linking tool-use → tool-result. */
  callId?: string
  /** Tool result content (truncated). */
  content?: string
  /** Whether the tool result is an error. */
  isError?: boolean
  /** Cost in USD (session-wide). */
  costUsd?: number
  /** Brand/source that produced this usage snapshot. */
  usageSource?: UsageSource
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
  /** Per-turn cache creation tokens. */
  turnCacheCreateTokens?: number
  /** Per-turn cache read tokens. */
  turnCacheReadTokens?: number
  /** Per-turn cost in USD. */
  turnCostUsd?: number
  /** Raw unparseable line content. */
  line?: string
  /** CLI session identifier (Claude `session_id`) — used to resume a session on subsequent turns. */
  sessionId?: string
  /** Tokens occupying the model's context window on the latest turn (input + cache_read + cache_creation). */
  contextUsedTokens?: number
  /** Model context window limit (e.g. 200_000 or 1_000_000). */
  contextLimit?: number
  /** Unix epoch (seconds) when the 5h rate-limit window resets. */
  fiveHourResetsAt?: number
  /** Actual 5h window usage percentage (0–100) reported by the API. */
  fiveHourPercentUsed?: number
  /** True when the account is currently consuming overage capacity. */
  isUsingOverage?: boolean
  /** Number of turns completed in this stream session. */
  turnCount?: number
  /** Unix epoch (ms) when the stream session started (first system/init). */
  sessionStartedAt?: number
  /** Rate-limit status string from rate_limit_event (e.g. "rate_limited"). */
  rateLimitStatus?: string
  /** Reason the prompt cache was missed (e.g. "tools_changed"). */
  cacheMissReason?: string
  /** Permission request payload — present only on `agent:permission-request`. */
  permission?: PermissionRequest
  /** Number of background tasks still in flight — present on `turn:waiting`. */
  pendingTaskCount?: number
  /** In-flight background tasks parking the turn — present on `turn:waiting`. */
  pendingTasks?: BackgroundTask[]
  /** The task this event concerns — present on `agent:task-*` events. */
  backgroundTask?: BackgroundTask
  /** The artifact just published — present on `agent:artifact` (WS14-7). */
  artifact?: ArtifactOpenPayload
  /** A screenshot the agent captured — present on `agent:screenshot` (WS18-3);
   *  lands an inline image card in the transcript as visible proof of the shot. */
  screenshot?: AgentScreenshotPayload
}

/** Payload carried by an `agent:screenshot` StreamEvent (WS18-3). */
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
  turnCacheCreateTokens?: number
  turnCacheReadTokens?: number
  turnCostUsd?: number
}

/** Structured handoff emitted on agent completion — feeds WS-C context/handoffs. */
export interface HandoffData {
  agentId: string
  agentLabel: string
  completedAt: number
  filesChanged: { path: string; action: 'created' | 'modified' | 'deleted' }[]
  decisions: string[]
  warnings: string[]
  cost: AgentCostData
}
