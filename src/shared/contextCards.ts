export const CONTEXT_CARD_MIME = 'application/x-allurbase-context-card'

export type ContextCardType =
  | 'file'
  | 'code-selection'
  | 'terminal-output'
  | 'element-selection'
  | 'insight'
  | 'git-diff'
  | 'kanban-card'
  | 'widget-output'
  | 'image'
  | 'pasted-text'

export interface ContextCardSource {
  panelId: string
  metadata: Record<string, unknown>
}

export interface ContextCard {
  id: string
  type: ContextCardType
  title: string
  summary: string
  content: unknown
  preview?: string
  source: ContextCardSource
  pinned: boolean
  createdAt: number
}
