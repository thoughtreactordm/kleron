// ---------------------------------------------------------------------------
// Shared Stream Event Types — used by main (StreamParserService) and renderer
// ---------------------------------------------------------------------------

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
  | 'turn:start'
  | 'turn:end'

export type TransportMode = 'one-shot' | 'stream-session'

/** A permission suggestion the CLI attaches to a `can_use_tool` request — e.g.
 *  `{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }`. The host
 *  may surface these as "always allow" affordances. */
export interface PermissionSuggestion {
  type: string
  mode?: string
  destination?: string
  [key: string]: unknown
}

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
