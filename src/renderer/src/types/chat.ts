export type ChatMessageRole = 'user' | 'agent' | 'system'

export interface ChatMessage {
  id: string
  role: ChatMessageRole
  content: string
  timestamp: string
  terminalId?: string
  agentLabel?: string
}
