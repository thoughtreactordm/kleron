import type { ChatMessagePart, ChatMessageRole, ChatGagGif } from '../renderer/src/types/chat'

export interface Conversation {
  id: string
  title: string
  pinned: boolean
  agentIcon: string
  createdAt: number
  updatedAt: number
  sessionIds: Record<string, string> | null
  titleManuallySet: boolean
}

export interface CreateConversationInput {
  id: string
  title: string
  pinned?: boolean
  agentIcon?: string
  sessionIds?: Record<string, string>
}

export interface UpdateConversationInput {
  title?: string
  pinned?: boolean
  agentIcon?: string
  sessionIds?: Record<string, string>
  titleManuallySet?: boolean
}

export interface CreateMessageInput {
  id: string
  role: ChatMessageRole
  content: string
  displayContent?: string
  timestamp: string
  terminalId?: string
  agentLabel?: string
  agentIcon?: string
  gagGif?: ChatGagGif
  sortOrder: number
  parts?: ChatMessagePart[]
}

export interface ConversationSummary {
  id: string
  title: string
  pinned: boolean
  agentIcon: string
  createdAt: number
  updatedAt: number
  messageCount: number
  lastMessagePreview: string | null
  titleManuallySet: boolean
}

export interface ChatSearchResult {
  messageId: string
  conversationId: string
  conversationTitle: string
  snippet: string
  timestamp: string
  role: ChatMessageRole
}

export interface PersistedChatMessage {
  id: string
  conversationId: string
  role: ChatMessageRole
  content: string
  displayContent: string | null
  timestamp: string
  terminalId: string | null
  agentLabel: string | null
  agentIcon: string | null
  gagGif: ChatGagGif | null
  sortOrder: number
  parts: ChatMessagePart[]
}
