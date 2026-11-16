import { ipcMain } from 'electron'
import {
  createConversation,
  getConversation,
  getAllConversations,
  getConversationSummaries,
  updateConversation,
  deleteConversation,
  pruneConversations,
  createMessage,
  getMessagesByConversation,
  deleteMessage,
  searchMessages,
  upsertAgentRun,
  deleteAgentRun,
  getAllAgentRuns,
  upsertSubagentRun,
  getSubagentRuns,
  countSubagentRuns
} from '../services/ChatDatabase'
import { chatDbRouter, type ChatDbRouter } from '../services/chatDbRouting'
import { getSpacePmRoot } from '../services/projectState'
import type {
  ChatCreateTarget,
  ChatMessagesPageOptions,
  ChatScope,
  CreateConversationInput,
  UpdateConversationInput,
  CreateMessageInput,
  UpsertAgentRunInput,
  UpsertSubagentRunInput
} from '../../shared/chatDb'

export function registerChatDbHandlers(router: ChatDbRouter = chatDbRouter): void {
  // Routing (which db each call lands in) lives in services/chatDbRouting, so
  // session start can pin a chat's space from it too (WS35-9).
  const pin = router.pin
  const projectFor = router.projectFor
  const scopeKey = router.scopeKey
  // Fall back to the scratch key (instead of throwing) so chat persistence works
  // before any project is opened.
  const requireProject = router.visibleKey

  function dropped(channel: string, conversationId: string): null {
    console.warn(
      `[chat-db] ${channel} dropped — conversation ${conversationId} belongs to a space that is no longer live`
    )
    return null
  }

  /**
   * A create call's db: its scope's, or a named live space's. A Hub dispatch
   * (spec-hub H35) creates its chat in a space that may not be shown.
   */
  function createKey(target: ChatCreateTarget | undefined): string {
    if (typeof target !== 'object' || target === null) return scopeKey(target)
    const pmRoot = getSpacePmRoot(target.spaceId)
    if (!pmRoot) throw new Error("The space isn't open, so a chat can't be created in it.")
    return pmRoot
  }

  ipcMain.handle(
    'chat:createConversation',
    (_event, input: CreateConversationInput, target?: ChatCreateTarget) => {
      const projectKey = createKey(target)
      const conversation = createConversation(projectKey, input)
      pin(projectKey, [conversation.id])
      return conversation
    }
  )

  ipcMain.handle('chat:getConversation', (_event, id: string) => {
    const projectKey = projectFor(id)
    if (!projectKey) return null
    const conversation = getConversation(projectKey, id)
    if (conversation) pin(projectKey, [id])
    return conversation
  })

  ipcMain.handle('chat:listConversations', (_event, scope?: ChatScope) => {
    const projectKey = scopeKey(scope)
    const conversations = getAllConversations(projectKey)
    pin(
      projectKey,
      conversations.map((c) => c.id)
    )
    return conversations
  })

  ipcMain.handle('chat:listConversationSummaries', (_event, scope?: ChatScope) => {
    const projectKey = scopeKey(scope)
    const summaries = getConversationSummaries(projectKey)
    pin(
      projectKey,
      summaries.map((c) => c.id)
    )
    return summaries
  })

  ipcMain.handle(
    'chat:updateConversation',
    (_event, { id, input }: { id: string; input: UpdateConversationInput }) => {
      const projectKey = projectFor(id)
      if (!projectKey) return dropped('updateConversation', id)
      updateConversation(projectKey, id, input)
      return undefined
    }
  )

  ipcMain.handle('chat:deleteConversation', (_event, id: string) => {
    const projectKey = projectFor(id)
    if (!projectKey) return dropped('deleteConversation', id)
    deleteConversation(projectKey, id)
    router.forget(id)
    return undefined
  })

  ipcMain.handle(
    'chat:addMessage',
    (_event, { conversationId, input }: { conversationId: string; input: CreateMessageInput }) => {
      const projectKey = projectFor(conversationId)
      if (!projectKey) return dropped('addMessage', conversationId)
      return createMessage(projectKey, conversationId, input)
    }
  )

  // With `options` → paged envelope ({ messages, hasMore, nextBeforeSortOrder });
  // without → the full ascending history (legacy shape, unchanged).
  ipcMain.handle(
    'chat:getMessages',
    (_event, conversationId: string, options?: ChatMessagesPageOptions) => {
      const projectKey = projectFor(conversationId) ?? requireProject()
      return options
        ? getMessagesByConversation(projectKey, conversationId, options)
        : getMessagesByConversation(projectKey, conversationId)
    }
  )

  // Routed like `chat:addMessage`, by the conversation's own db: the open
  // project's would miss a row its insert put elsewhere, and the row survives.
  ipcMain.handle(
    'chat:deleteMessage',
    (_event, { conversationId, messageId }: { conversationId: string; messageId: string }) => {
      const projectKey = projectFor(conversationId)
      if (!projectKey) return dropped('deleteMessage', conversationId)
      deleteMessage(projectKey, messageId)
      return undefined
    }
  )

  ipcMain.handle('chat:searchMessages', (_event, query: string, scope?: ChatScope) => {
    return searchMessages(scopeKey(scope), query)
  })

  ipcMain.handle('chat:pruneConversations', (_event, maxCount: number, scope?: ChatScope) => {
    return pruneConversations(scopeKey(scope), maxCount)
  })

  ipcMain.handle('chat:upsertAgentRun', (_event, input: UpsertAgentRunInput) => {
    const projectKey = projectFor(input.conversationId)
    if (!projectKey) return dropped('upsertAgentRun', input.conversationId)
    upsertAgentRun(projectKey, input)
    return undefined
  })

  ipcMain.handle('chat:listAgentRuns', () => {
    return getAllAgentRuns(requireProject())
  })

  ipcMain.handle('chat:deleteAgentRun', (_event, conversationId: string, model: string) => {
    const projectKey = projectFor(conversationId)
    if (!projectKey) return dropped('deleteAgentRun', conversationId)
    deleteAgentRun(projectKey, conversationId, model)
    return undefined
  })

  ipcMain.handle('chat:upsertSubagentRun', (_event, input: UpsertSubagentRunInput) => {
    const projectKey = projectFor(input.conversationId)
    if (!projectKey) return dropped('upsertSubagentRun', input.conversationId)
    upsertSubagentRun(projectKey, input)
    return undefined
  })

  ipcMain.handle('chat:listSubagentRuns', (_event, conversationId: string) => {
    return getSubagentRuns(projectFor(conversationId) ?? requireProject(), conversationId)
  })

  ipcMain.handle('chat:countSubagentRuns', () => {
    return countSubagentRuns(requireProject())
  })
}
