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
  countSubagentRuns,
  adoptConversations
} from '../services/ChatDatabase'
import { getWorkspaceRoots } from '../services/projectState'
import type {
  ChatMessagesPageOptions,
  CreateConversationInput,
  UpdateConversationInput,
  CreateMessageInput,
  UpsertAgentRunInput,
  UpsertSubagentRunInput
} from '../../shared/chatDb'

/**
 * Stable key used to scope chat storage when no project is open (e.g. the
 * project-less welcome-screen chat). Hashed by `dbPathForProject` into its own
 * isolated `chat.db`, so welcome conversations never collide with a real
 * project — including the user ever opening their home directory as a project.
 */
const SCRATCH_PROJECT_KEY = '<welcome-scratch>'

export function registerChatDbHandlers(getProjectPath: () => string | null): void {
  // Fall back to the scratch key (instead of throwing) so chat persistence works
  // before any project is opened. The welcome chat relies on this.
  function requireProject(): string {
    return getProjectPath() ?? SCRATCH_PROJECT_KEY
  }

  /**
   * The project key each conversation's row lives under, learned when it is
   * created or read. A conversation keeps writing to its own chat.db: picking
   * the db from the live PM root at call time sent writes for a conversation
   * created elsewhere (the welcome chat, an earlier PM root) into a db without
   * its row, where the FK check silently skipped them.
   */
  const homeOf = new Map<string, string>()
  function pin(projectKey: string, ids: Iterable<string>): void {
    for (const id of ids) homeOf.set(id, projectKey)
  }

  /**
   * The db a per-conversation call should use, or null to drop it. Its own db
   * while this window still owns that project (the open one, scratch, or another
   * folder of the workspace, e.g. after a PM-root change); otherwise the project
   * was closed mid-flight and the call must not land in whatever is open now.
   */
  function projectFor(conversationId: string): string | null {
    const current = requireProject()
    const home = homeOf.get(conversationId)
    if (home === undefined || home === current || home === SCRATCH_PROJECT_KEY) {
      return home ?? current
    }
    return getWorkspaceRoots().includes(home) ? home : null
  }

  function dropped(channel: string, conversationId: string): null {
    console.warn(
      `[chat-db] ${channel} dropped — conversation ${conversationId} belongs to a project that is no longer open`
    )
    return null
  }

  ipcMain.handle('chat:createConversation', (_event, input: CreateConversationInput) => {
    const projectKey = requireProject()
    const conversation = createConversation(projectKey, input)
    pin(projectKey, [conversation.id])
    return conversation
  })

  ipcMain.handle('chat:getConversation', (_event, id: string) => {
    const projectKey = projectFor(id)
    if (!projectKey) return null
    const conversation = getConversation(projectKey, id)
    if (conversation) pin(projectKey, [id])
    return conversation
  })

  ipcMain.handle('chat:listConversations', () => {
    const projectKey = requireProject()
    const conversations = getAllConversations(projectKey)
    pin(
      projectKey,
      conversations.map((c) => c.id)
    )
    return conversations
  })

  ipcMain.handle('chat:listConversationSummaries', () => {
    const projectKey = requireProject()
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
    homeOf.delete(id)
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

  ipcMain.handle('chat:searchMessages', (_event, query: string) => {
    return searchMessages(requireProject(), query)
  })

  ipcMain.handle('chat:pruneConversations', (_event, maxCount: number) => {
    return pruneConversations(requireProject(), maxCount)
  })

  /**
   * Move live welcome-chat conversations into the project just opened, so the
   * thread continues there instead of writing into a db without its row. Ids
   * not in the scratch db (or already in the project) are left alone. Returns
   * the ids moved.
   */
  ipcMain.handle('chat:adoptScratchConversations', (_event, ids: string[]) => {
    const projectKey = getProjectPath()
    if (!projectKey) return []
    const moved = adoptConversations(SCRATCH_PROJECT_KEY, projectKey, ids)
    pin(projectKey, moved)
    return moved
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
