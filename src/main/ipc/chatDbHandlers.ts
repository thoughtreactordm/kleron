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

  ipcMain.handle('chat:createConversation', (_event, input: CreateConversationInput) => {
    return createConversation(requireProject(), input)
  })

  ipcMain.handle('chat:getConversation', (_event, id: string) => {
    return getConversation(requireProject(), id)
  })

  ipcMain.handle('chat:listConversations', () => {
    return getAllConversations(requireProject())
  })

  ipcMain.handle('chat:listConversationSummaries', () => {
    return getConversationSummaries(requireProject())
  })

  ipcMain.handle(
    'chat:updateConversation',
    (_event, { id, input }: { id: string; input: UpdateConversationInput }) => {
      updateConversation(requireProject(), id, input)
    }
  )

  ipcMain.handle('chat:deleteConversation', (_event, id: string) => {
    deleteConversation(requireProject(), id)
  })

  ipcMain.handle(
    'chat:addMessage',
    (_event, { conversationId, input }: { conversationId: string; input: CreateMessageInput }) => {
      return createMessage(requireProject(), conversationId, input)
    }
  )

  // With `options` → paged envelope ({ messages, hasMore, nextBeforeSortOrder });
  // without → the full ascending history (legacy shape, unchanged).
  ipcMain.handle(
    'chat:getMessages',
    (_event, conversationId: string, options?: ChatMessagesPageOptions) => {
      return options
        ? getMessagesByConversation(requireProject(), conversationId, options)
        : getMessagesByConversation(requireProject(), conversationId)
    }
  )

  ipcMain.handle('chat:deleteMessage', (_event, messageId: string) => {
    deleteMessage(requireProject(), messageId)
  })

  ipcMain.handle('chat:searchMessages', (_event, query: string) => {
    return searchMessages(requireProject(), query)
  })

  ipcMain.handle('chat:pruneConversations', (_event, maxCount: number) => {
    return pruneConversations(requireProject(), maxCount)
  })

  ipcMain.handle('chat:upsertAgentRun', (_event, input: UpsertAgentRunInput) => {
    upsertAgentRun(requireProject(), input)
  })

  ipcMain.handle('chat:listAgentRuns', () => {
    return getAllAgentRuns(requireProject())
  })

  ipcMain.handle('chat:deleteAgentRun', (_event, conversationId: string, model: string) => {
    deleteAgentRun(requireProject(), conversationId, model)
  })

  ipcMain.handle('chat:upsertSubagentRun', (_event, input: UpsertSubagentRunInput) => {
    upsertSubagentRun(requireProject(), input)
  })

  ipcMain.handle('chat:listSubagentRuns', (_event, conversationId: string) => {
    return getSubagentRuns(requireProject(), conversationId)
  })

  ipcMain.handle('chat:countSubagentRuns', () => {
    return countSubagentRuns(requireProject())
  })
}
