import { invokeIpc, onIpc } from '../ipc'
import type { AgentBrand } from '@shared/adapters/types'
import type { AgentImageBlock } from '@shared/agentImages'
import type { ChatDistillInput } from '@shared/chatDistill'
import type { BuildHandoffRequest } from '@shared/chatHandoff'
import type {
  ChatCreateTarget,
  ChatMessagesPage,
  ChatMessagesPageOptions,
  ChatScope,
  CreateChatGroupInput,
  CreateConversationInput,
  CreateMessageInput,
  KeptAnswer,
  PersistedChatMessage,
  UpdateChatGroupInput,
  UpdateConversationInput,
  UpsertAgentRunInput,
  UpsertSubagentRunInput
} from '@shared/chatDb'
import type { ChatPlacementReason } from '@shared/chatPlacement'
import type { ReasoningEffort } from '@shared/modelCapabilities'
import type { PermissionDecision } from '@shared/permissions'
import type { SessionStopReason } from '@shared/sessionStop'
import type {
  ActiveTurnSnapshot,
  AgentCostData,
  HandoffData,
  StreamEvent,
  RewindPoint,
  RewindTarget
} from '@shared/streamEvents'

export const chatApi = {
  // Slash command discovery for chat typeahead
  listSlashCommands: (projectPath?: string) => invokeIpc('slashCommands:list', projectPath),

  // The main process batches events into arrays per event-loop turn; unpack and call the callback
  // per event so consumers see one StreamEvent at a time. Single events are tolerated too.
  onParserEvent: (callback: (event: StreamEvent) => void): (() => void) =>
    onIpc('parser:event', (data) => {
      if (Array.isArray(data)) {
        for (const event of data) callback(event)
      } else {
        callback(data)
      }
    }),
  onParserCost: (callback: (cost: AgentCostData) => void): (() => void) =>
    onIpc('parser:cost', callback),
  onParserHandoff: (callback: (handoff: HandoffData) => void): (() => void) =>
    onIpc('parser:handoff', callback),

  chatCreateConversation: (input: CreateConversationInput, scope?: ChatCreateTarget) =>
    invokeIpc('chat:createConversation', input, scope),
  chatGetConversation: (id: string) => invokeIpc('chat:getConversation', id),
  chatListConversations: (scope?: ChatScope) => invokeIpc('chat:listConversations', scope),
  chatListConversationSummaries: (scope?: ChatScope) =>
    invokeIpc('chat:listConversationSummaries', scope),
  chatUpdateConversation: (id: string, input: UpdateConversationInput) =>
    invokeIpc('chat:updateConversation', { id, input }),
  chatDeleteConversation: (id: string) => invokeIpc('chat:deleteConversation', id),
  chatAddMessage: (conversationId: string, input: CreateMessageInput) =>
    invokeIpc('chat:addMessage', { conversationId, input }),
  chatSaveUnfinished: (conversationId: string, input: CreateMessageInput, fromPart: number) =>
    invokeIpc('chat:saveUnfinished', { conversationId, input, fromPart }),
  chatUpdateMessage: (
    conversationId: string,
    id: string,
    content: string,
    parts?: CreateMessageInput['parts']
  ) => invokeIpc('chat:updateMessage', { conversationId, id, content, parts }),
  // Overloaded: with page options → ChatMessagesPage envelope; without → full
  // ascending history (legacy shape, byte-for-byte what existing callers get).
  chatGetMessages: ((conversationId: string, options?: ChatMessagesPageOptions) =>
    invokeIpc('chat:getMessages', conversationId, options)) as {
    (conversationId: string): Promise<PersistedChatMessage[]>
    (conversationId: string, options: ChatMessagesPageOptions): Promise<ChatMessagesPage>
  },
  chatDeleteMessage: (conversationId: string, messageId: string) =>
    invokeIpc('chat:deleteMessage', { conversationId, messageId }),
  chatSetRewindPoint: (conversationId: string, messageId: string, point: RewindPoint) =>
    invokeIpc('chat:setRewindPoint', { conversationId, messageId, point }),
  chatDeleteMessages: (
    conversationId: string,
    messageIds: string[],
    sessionIds?: Record<string, string>,
    keep?: KeptAnswer
  ) => invokeIpc('chat:deleteMessages', { conversationId, messageIds, sessionIds, keep }),
  chatShowAnswer: (payload: {
    conversationId: string
    questionId: string
    version: number
    messageIds: string[]
    keep?: KeptAnswer
  }) => invokeIpc('chat:showAnswer', payload),
  chatSearchMessages: (query: string, scope?: ChatScope) =>
    invokeIpc('chat:searchMessages', query, scope),
  chatPruneConversations: (maxCount: number, scope?: ChatScope) =>
    invokeIpc('chat:pruneConversations', maxCount, scope),
  chatUpsertAgentRun: (input: UpsertAgentRunInput) => invokeIpc('chat:upsertAgentRun', input),
  chatListAgentRuns: () => invokeIpc('chat:listAgentRuns'),
  chatDeleteAgentRun: (conversationId: string, model: string) =>
    invokeIpc('chat:deleteAgentRun', conversationId, model),
  chatUpsertSubagentRun: (input: UpsertSubagentRunInput) =>
    invokeIpc('chat:upsertSubagentRun', input),
  chatListSubagentRuns: (conversationId: string) =>
    invokeIpc('chat:listSubagentRuns', conversationId),
  chatCountSubagentRuns: () => invokeIpc('chat:countSubagentRuns'),

  chatListGroups: (scope?: ChatScope) => invokeIpc('chat:listGroups', scope),
  chatCreateGroup: (input: CreateChatGroupInput, scope?: ChatScope) =>
    invokeIpc('chat:createGroup', input, scope),
  chatUpdateGroup: (id: string, input: UpdateChatGroupInput, scope?: ChatScope) =>
    invokeIpc('chat:updateGroup', { id, input, scope }),
  chatReorderGroups: (orderedIds: string[], scope?: ChatScope) =>
    invokeIpc('chat:reorderGroups', orderedIds, scope),
  chatDeleteGroup: (id: string, scope?: ChatScope) => invokeIpc('chat:deleteGroup', id, scope),
  chatSetConversationGroup: (conversationId: string, groupId: string | null) =>
    invokeIpc('chat:setConversationGroup', { conversationId, groupId }),
  chatRecordCompaction: (conversationId: string) =>
    invokeIpc('chat:recordCompaction', conversationId),
  chatBuildHandoffContext: (req: BuildHandoffRequest) => invokeIpc('chat:buildHandoffContext', req),
  onChatGroupsChanged: (callback: () => void): (() => void) =>
    onIpc('chat:groups-changed', callback),

  claudeStreamStart: (opts: {
    conversationId: string
    cwd: string
    model?: string
    effort?: string
    resumeSessionId?: string
    /** With `resumeSessionId`: fork that session rather than continue it (Claude, Kiro). */
    forkSession?: boolean
    rewind?: RewindTarget
    brand?: AgentBrand
    agentLabel?: string
    fafo?: boolean
    placement?: ChatPlacementReason
    movedFrom?: string
    retryOfMessageId?: string
  }) => invokeIpc('claudeStream:start', opts),
  claudeStreamSendUser: (
    conversationId: string,
    text: string,
    images?: AgentImageBlock[],
    messageId?: string
  ) => invokeIpc('claudeStream:sendUser', conversationId, text, images, messageId),
  claudeStreamInterrupt: (conversationId: string, opts?: { endCommands?: boolean }) =>
    invokeIpc('claudeStream:interrupt', conversationId, opts),
  claudeStreamSetPermissionMode: (
    conversationId: string,
    mode: 'plan' | 'acceptEdits' | 'default' | 'bypassPermissions'
  ) => invokeIpc('claudeStream:setPermissionMode', conversationId, mode),
  claudeStreamSetEffort: (conversationId: string, effort: ReasoningEffort | null) =>
    invokeIpc('claudeStream:setEffort', conversationId, effort),
  claudeStreamRespondToPermission: (conversationId: string, decision: PermissionDecision) =>
    invokeIpc('claudeStream:respondToPermission', conversationId, decision),
  claudeStreamEnd: (conversationId: string, reason: SessionStopReason) =>
    invokeIpc('claudeStream:end', conversationId, reason),
  claudeStreamSettleDelegates: (conversationId: string, reason: SessionStopReason) =>
    invokeIpc('claudeStream:settleDelegates', conversationId, reason),
  claudeStreamStopDelegates: (conversationId: string) =>
    invokeIpc('claudeStream:stopDelegates', conversationId),
  claudeStreamStopDelegate: (conversationId: string, jobId: string) =>
    invokeIpc('claudeStream:stopDelegate', conversationId, jobId),
  claudeStreamStopTask: (conversationId: string, taskId: string) =>
    invokeIpc('claudeStream:stopTask', conversationId, taskId),
  claudeStreamDelegateTasks: (conversationId: string) =>
    invokeIpc('claudeStream:delegateTasks', conversationId),
  claudeStreamRerunDelegates: (conversationId: string, jobIds: string[]) =>
    invokeIpc('claudeStream:rerunDelegates', conversationId, jobIds),
  claudeStreamIsAlive: (conversationId: string) =>
    invokeIpc('claudeStream:isAlive', conversationId),
  claudeStreamGetAgent: (conversationId: string) =>
    invokeIpc('claudeStream:getAgent', conversationId),
  claudeStreamLostResume: (conversationId: string) =>
    invokeIpc('claudeStream:lostResume', conversationId),
  claudeStreamGetActiveTurn: (conversationId: string): Promise<ActiveTurnSnapshot | null> =>
    invokeIpc('claudeStream:getActiveTurn', conversationId),
  chatCompact: (conversationId: string, focus?: string) =>
    invokeIpc('chat:compact', { conversationId, focus }),
  chatUpdateCompactionCheckpoint: (conversationId: string, checkpointId: string, summary: string) =>
    invokeIpc('chat:updateCompactionCheckpoint', { conversationId, checkpointId, summary }),
  chatDistillToWiki: (input: ChatDistillInput) => invokeIpc('chat:distillToWiki', input),
  onStreamIdleEnd: (
    callback: (payload: { conversationId: string; terminalId: string }) => void
  ): (() => void) => onIpc('stream:idle-end', callback)
}
