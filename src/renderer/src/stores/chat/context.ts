// The chat store's internal context: every module's API, merged by the facade. Modules take it
// instead of importing each other, which keeps stores/chat/* cycle-free.

import type { RewindPoint } from '@shared/streamEvents'
import type { ChatMessage, ChatMessagePart } from '../../types'
import type { AgentBrand } from '@shared/adapters/types'
import type { Conversation, CreateMessageInput } from '@shared/chatDb'
import type { ConversationState, SessionEndReason } from './types'
import type { createChatState } from './state'
import type { createComposer } from './composer'
import type { createAutoTitle } from './autoTitle'
import type { createQueue } from './queue'
import type { createPermissions } from './permissions'
import type { createStreamIngest } from './streamIngest'
import type { createHydration } from './hydration'
import type { createTurns } from './turns'
import type { createConversations } from './conversations'
import type { createChatGroups } from './groups'
import type { createChatLifecycle } from './lifecycle'

/**
 * Functions a module calls from a module wired after it. Typed by hand: the
 * modules' APIs are inferred, and inferring through a forward reference would
 * be circular. Keep these in step with the implementations.
 */
export interface LateBound {
  findStreamingMessage(
    terminalId: string
  ): { state: ConversationState; msg: ChatMessage; convKey: string } | null
  addMessage(message: ChatMessage): void
  startAgentMessage(
    terminalId: string,
    agentLabel: string,
    agentIcon?: string,
    model?: string,
    brand?: AgentBrand
  ): string
  /** Drop this bubble at completion if it shows nothing (a `/compact` turn). */
  markCommandBubble(messageId: string): void
  completeAgentMessage(
    terminalId: string,
    sessionEnd?: boolean,
    endReason?: SessionEndReason,
    planDecision?: 'approved' | 'rejected'
  ): void
  persistMessage(
    conversationId: string,
    msg: ChatMessage,
    onConflict?: CreateMessageInput['onConflict']
  ): Promise<boolean>
  persistMessageUpdate(conversationId: string, msg: ChatMessage): Promise<boolean>
  persistAfter(conversationId: string, msg: ChatMessage, afterId?: string): Promise<boolean>
  persistUnfinished(
    conversationId: string,
    msg: ChatMessage,
    parts: ChatMessagePart[],
    fromPart: number
  ): Promise<boolean>
  trackPersist<T>(id: string, p: Promise<T>): Promise<T>
  persistRewindPoint(convId: string, messageId: string, point: RewindPoint): Promise<unknown>
  setClaudeSessionId(sessionId: string, terminalId?: string): void
  advanceSyncWatermark(
    convId: string,
    brand: AgentBrand | undefined,
    messageId: string | undefined
  ): void
  loadConversations(): Promise<void>
  hydrateConversation(conversationId: string, restored?: Conversation): Promise<void>
}

export type ChatStateApi = ReturnType<typeof createChatState>
export type ComposerApi = ReturnType<typeof createComposer>
export type AutoTitleApi = ReturnType<typeof createAutoTitle>
export type QueueApi = ReturnType<typeof createQueue>
export type PermissionsApi = ReturnType<typeof createPermissions>
export type StreamIngestApi = ReturnType<typeof createStreamIngest>
export type HydrationApi = ReturnType<typeof createHydration>
export type TurnsApi = ReturnType<typeof createTurns>
export type ConversationsApi = ReturnType<typeof createConversations>
export type ChatGroupsApi = ReturnType<typeof createChatGroups>
export type ChatLifecycleApi = ReturnType<typeof createChatLifecycle>

export type ComposerContext = ChatStateApi & LateBound
export type AutoTitleContext = ChatStateApi & ComposerApi & LateBound
export type QueueContext = ChatStateApi & ComposerApi & AutoTitleApi & LateBound
export type PermissionsContext = ChatStateApi & ComposerApi & AutoTitleApi & QueueApi & LateBound
export type StreamIngestContext = ChatStateApi &
  ComposerApi &
  AutoTitleApi &
  QueueApi &
  PermissionsApi &
  LateBound
export type HydrationContext = ChatStateApi &
  ComposerApi &
  AutoTitleApi &
  QueueApi &
  PermissionsApi &
  StreamIngestApi &
  LateBound
export type TurnsContext = ChatStateApi &
  ComposerApi &
  AutoTitleApi &
  QueueApi &
  PermissionsApi &
  StreamIngestApi &
  HydrationApi &
  LateBound
export type ConversationsContext = ChatStateApi &
  ComposerApi &
  AutoTitleApi &
  QueueApi &
  PermissionsApi &
  StreamIngestApi &
  HydrationApi &
  TurnsApi &
  LateBound
export type ChatGroupsContext = ChatStateApi &
  ComposerApi &
  AutoTitleApi &
  QueueApi &
  PermissionsApi &
  StreamIngestApi &
  HydrationApi &
  TurnsApi &
  ConversationsApi &
  LateBound
export type ChatLifecycleContext = ChatStateApi &
  ComposerApi &
  AutoTitleApi &
  QueueApi &
  PermissionsApi &
  StreamIngestApi &
  HydrationApi &
  TurnsApi &
  ConversationsApi &
  ChatGroupsApi &
  LateBound

export type ChatContext = ChatStateApi &
  ComposerApi &
  AutoTitleApi &
  QueueApi &
  PermissionsApi &
  StreamIngestApi &
  HydrationApi &
  TurnsApi &
  ConversationsApi &
  ChatGroupsApi &
  ChatLifecycleApi
