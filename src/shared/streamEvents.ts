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
  /** Cost in USD. */
  costUsd?: number
  /** Input token count. */
  inputTokens?: number
  /** Output token count. */
  outputTokens?: number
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
  /** True when the account is currently consuming overage capacity. */
  isUsingOverage?: boolean
}

export interface AgentCostData {
  agentId: string
  inputTokens: number
  outputTokens: number
  costUsd: number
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
