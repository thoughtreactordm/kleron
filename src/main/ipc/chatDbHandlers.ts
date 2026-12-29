// Chat IPC — conversation/message/agent-run/group persistence routed to each space's chat database.
import {
  createConversation,
  getConversation,
  getAllConversations,
  getConversationSummaries,
  updateConversation,
  deleteConversation,
  pruneConversations,
  createMessage,
  updateMessage,
  getMessagesByConversation,
  saveUnfinishedMessage,
  deleteMessage,
  deleteMessages,
  setRewindPoint,
  showAnswer,
  searchMessages,
  upsertAgentRun,
  deleteAgentRun,
  getAllAgentRuns,
  upsertSubagentRun,
  getSubagentRuns,
  countSubagentRuns,
  listGroups,
  createGroup,
  updateGroup,
  reorderGroups,
  deleteGroup,
  setConversationGroup,
  incrementCompactionCount
} from '../services/ChatDatabase'
import { chatDbRouter, type ChatDbRouter } from '../services/chatDbRouting'
import { buildHandoffContext } from '../services/chatHandoff'
import { getSpacePmRoot } from '../services/projectState'
import type { BuildHandoffRequest } from '../../shared/chatHandoff'
import type {
  ChatCreateTarget,
  ChatMessagesPageOptions,
  ChatScope,
  CreateChatGroupInput,
  CreateConversationInput,
  UpdateChatGroupInput,
  UpdateConversationInput,
  CreateMessageInput,
  UpsertAgentRunInput,
  UpsertSubagentRunInput
} from '../../shared/chatDb'
import { handleIpc } from './typedIpc'
import { recordIpcRefusal } from './ipcFailure'

export function registerChatDbHandlers(router: ChatDbRouter = chatDbRouter): void {
  const pin = router.pin
  const projectFor = router.projectFor
  const scopeKey = router.scopeKey

  const requireProject = router.visibleKey

  function dropped(channel: string, conversationId: string): null {
    recordIpcRefusal('chat-db', channel, 'conversation belongs to a space that is no longer live', {
      conversationId
    })
    return null
  }

  function createKey(target: ChatCreateTarget | undefined): string {
    if (typeof target !== 'object' || target === null) return scopeKey(target)
    const pmRoot = getSpacePmRoot(target.spaceId)
    if (!pmRoot) throw new Error("The space isn't open, so a chat can't be created in it.")
    return pmRoot
  }

  handleIpc(
    'chat:createConversation',
    (_event, input: CreateConversationInput, target?: ChatCreateTarget) => {
      const projectKey = createKey(target)
      const conversation = createConversation(projectKey, input)
      pin(projectKey, [conversation.id])
      return conversation
    }
  )

  handleIpc('chat:getConversation', (_event, id: string) => {
    const projectKey = projectFor(id)
    if (!projectKey) return null
    const conversation = getConversation(projectKey, id)
    if (conversation) pin(projectKey, [id])
    return conversation
  })

  handleIpc('chat:listConversations', (_event, scope?: ChatScope) => {
    const projectKey = scopeKey(scope)
    const conversations = getAllConversations(projectKey)
    pin(
      projectKey,
      conversations.map((c) => c.id)
    )
    return conversations
  })

  handleIpc('chat:listConversationSummaries', (_event, scope?: ChatScope) => {
    const projectKey = scopeKey(scope)
    const summaries = getConversationSummaries(projectKey)
    pin(
      projectKey,
      summaries.map((c) => c.id)
    )
    return summaries
  })

  handleIpc(
    'chat:updateConversation',
    (_event, { id, input }: { id: string; input: UpdateConversationInput }) => {
      const projectKey = projectFor(id)
      if (!projectKey) return dropped('updateConversation', id)
      updateConversation(projectKey, id, input)
      return undefined
    }
  )

  handleIpc('chat:deleteConversation', (_event, id: string) => {
    const projectKey = projectFor(id)
    if (!projectKey) return dropped('deleteConversation', id)
    deleteConversation(projectKey, id)
    router.forget(id)
    return undefined
  })

  handleIpc(
    'chat:addMessage',
    (_event, { conversationId, input }: { conversationId: string; input: CreateMessageInput }) => {
      const projectKey = projectFor(conversationId)
      if (!projectKey) return dropped('addMessage', conversationId)
      return createMessage(projectKey, conversationId, input)
    }
  )

  handleIpc(
    'chat:saveUnfinished',
    (
      _event,
      {
        conversationId,
        input,
        fromPart
      }: { conversationId: string; input: CreateMessageInput; fromPart: number }
    ) => {
      const projectKey = projectFor(conversationId)
      if (!projectKey) return dropped('saveUnfinished', conversationId)
      return saveUnfinishedMessage(projectKey, conversationId, input, fromPart)
    }
  )

  handleIpc(
    'chat:updateMessage',
    (
      _event,
      {
        conversationId,
        id,
        content,
        parts
      }: {
        conversationId: string
        id: string
        content: string
        parts?: CreateMessageInput['parts']
      }
    ) => {
      const projectKey = projectFor(conversationId)
      if (!projectKey) return dropped('updateMessage', conversationId)
      return updateMessage(projectKey, conversationId, { id, content, parts })
    }
  )

  handleIpc(
    'chat:getMessages',
    (_event, conversationId: string, options?: ChatMessagesPageOptions) => {
      const projectKey = projectFor(conversationId) ?? requireProject()
      return options
        ? getMessagesByConversation(projectKey, conversationId, options)
        : getMessagesByConversation(projectKey, conversationId)
    }
  )

  handleIpc(
    'chat:deleteMessage',
    (_event, { conversationId, messageId }: { conversationId: string; messageId: string }) => {
      const projectKey = projectFor(conversationId)
      if (!projectKey) return dropped('deleteMessage', conversationId)
      deleteMessage(projectKey, messageId)
      return undefined
    }
  )

  handleIpc('chat:setRewindPoint', (_event, { conversationId, messageId, point }) => {
    const projectKey = projectFor(conversationId)
    if (!projectKey) return dropped('setRewindPoint', conversationId)
    setRewindPoint(projectKey, messageId, point)
    return undefined
  })

  handleIpc('chat:deleteMessages', (_event, { conversationId, messageIds, sessionIds, keep }) => {
    const projectKey = projectFor(conversationId)
    if (!projectKey) return dropped('deleteMessages', conversationId)
    deleteMessages(projectKey, conversationId, messageIds, sessionIds, keep)
    return undefined
  })

  handleIpc(
    'chat:showAnswer',
    (_event, { conversationId, questionId, version, messageIds, keep }) => {
      const projectKey = projectFor(conversationId)
      if (!projectKey) return dropped('showAnswer', conversationId)
      const shown = showAnswer(projectKey, conversationId, questionId, version, messageIds, keep)
      if (!shown) throw new Error('That answer is not saved in this chat any more.')
      return shown
    }
  )

  handleIpc('chat:searchMessages', (_event, query: string, scope?: ChatScope) => {
    return searchMessages(scopeKey(scope), query)
  })

  handleIpc('chat:pruneConversations', (_event, maxCount: number, scope?: ChatScope) => {
    return pruneConversations(scopeKey(scope), maxCount)
  })

  handleIpc('chat:upsertAgentRun', (_event, input: UpsertAgentRunInput) => {
    const projectKey = projectFor(input.conversationId)
    if (!projectKey) return dropped('upsertAgentRun', input.conversationId)
    upsertAgentRun(projectKey, input)
    return undefined
  })

  handleIpc('chat:listAgentRuns', () => {
    return getAllAgentRuns(requireProject())
  })

  handleIpc('chat:deleteAgentRun', (_event, conversationId: string, model: string) => {
    const projectKey = projectFor(conversationId)
    if (!projectKey) return dropped('deleteAgentRun', conversationId)
    deleteAgentRun(projectKey, conversationId, model)
    return undefined
  })

  handleIpc('chat:upsertSubagentRun', (_event, input: UpsertSubagentRunInput) => {
    const projectKey = projectFor(input.conversationId)
    if (!projectKey) return dropped('upsertSubagentRun', input.conversationId)
    upsertSubagentRun(projectKey, input)
    return undefined
  })

  handleIpc('chat:listSubagentRuns', (_event, conversationId: string) => {
    return getSubagentRuns(projectFor(conversationId) ?? requireProject(), conversationId)
  })

  handleIpc('chat:countSubagentRuns', () => {
    return countSubagentRuns(requireProject())
  })

  handleIpc('chat:listGroups', (_event, scope?: ChatScope) => {
    return listGroups(scopeKey(scope))
  })

  handleIpc('chat:createGroup', (_event, input: CreateChatGroupInput, scope?: ChatScope) => {
    return createGroup(scopeKey(scope), input)
  })

  handleIpc(
    'chat:updateGroup',
    (
      _event,
      { id, input, scope }: { id: string; input: UpdateChatGroupInput; scope?: ChatScope }
    ) => {
      return updateGroup(scopeKey(scope), id, input)
    }
  )

  handleIpc('chat:reorderGroups', (_event, orderedIds: string[], scope?: ChatScope) => {
    reorderGroups(scopeKey(scope), orderedIds)
  })

  handleIpc('chat:deleteGroup', (_event, id: string, scope?: ChatScope) => {
    deleteGroup(scopeKey(scope), id)
  })

  handleIpc(
    'chat:setConversationGroup',
    (_event, { conversationId, groupId }: { conversationId: string; groupId: string | null }) => {
      const projectKey = projectFor(conversationId)
      if (!projectKey) return dropped('setConversationGroup', conversationId)
      setConversationGroup(projectKey, conversationId, groupId)
      return undefined
    }
  )

  handleIpc('chat:recordCompaction', (_event, conversationId: string) => {
    const projectKey = projectFor(conversationId)
    if (!projectKey) return dropped('recordCompaction', conversationId)
    return incrementCompactionCount(projectKey, conversationId)
  })

  handleIpc('chat:buildHandoffContext', (_event, req: BuildHandoffRequest) => {
    const projectKey = projectFor(req.conversationId) ?? requireProject()
    return buildHandoffContext(projectKey, req)
  })
}
