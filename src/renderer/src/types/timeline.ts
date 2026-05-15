export type TimelineEventType =
  | 'agent:started'
  | 'agent:output'
  | 'agent:reasoning'
  | 'agent:tool-use'
  | 'agent:tool-result'
  | 'agent:thinking'
  | 'agent:file-edit'
  | 'agent:shell-cmd'
  | 'agent:cost-update'
  | 'agent:complete'
  | 'agent:error'
  | 'agent:raw'
  | 'agent:handoff'
  | 'turn:start'
  | 'turn:end'
  | 'terminal:opened'
  | 'terminal:closed'
  | 'review:ready'

export interface TimelineEvent {
  id: string
  type: TimelineEventType
  terminalId?: string
  agentLabel?: string
  message: string
  timestamp: string // ISO 8601
  /** Links event to a worktree run. */
  worktreeId?: string
  /** Total cost (USD) from the agent result event. Present on agent:complete. */
  costUsd?: number
  /** Input token count from result.usage. Present on agent:complete. */
  inputTokens?: number
  /** Output token count from result.usage. Present on agent:complete. */
  outputTokens?: number
  /** Present when type is 'review:ready' */
  fileCount?: number
  /** Present when type is 'review:ready'; first diff tab id to activate */
  firstTabId?: string | null
  /** Structured error/details payload. Shown in collapsible for agent:error. */
  details?: Record<string, unknown>
}

/** Discriminated event for review:ready — emitted when agent exit populates diff tabs */
export interface ReviewReadyEvent {
  type: 'review:ready'
  id: string
  timestamp: string
  terminalId: string
  fileCount: number
  firstTabId: string | null
}

export type TimelineFilter = 'all' | 'running' | 'complete' | 'error'

export type TimelineSortOrder = 'asc' | 'desc'
