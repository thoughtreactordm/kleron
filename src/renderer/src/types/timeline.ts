export type TimelineEventType =
  | 'agent:started'
  | 'agent:output'
  | 'agent:tool-use'
  | 'agent:complete'
  | 'agent:error'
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
