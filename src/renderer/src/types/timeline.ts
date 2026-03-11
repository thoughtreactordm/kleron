export type TimelineEventType =
  | 'agent:started'
  | 'agent:output'
  | 'agent:complete'
  | 'agent:error'
  | 'terminal:opened'
  | 'terminal:closed'

export interface TimelineEvent {
  id: string
  type: TimelineEventType
  terminalId?: string
  agentLabel?: string
  message: string
  timestamp: string // ISO 8601
}

export type TimelineFilter = 'all' | 'running' | 'complete' | 'error'

export type TimelineSortOrder = 'asc' | 'desc'
