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
  getAllAgentRuns
} from '../services/ChatDatabase'
import type {
  CreateConversationInput,
  UpdateConversationInput,
  CreateMessageInput,
  UpsertAgentRunInput
} from '../../shared/chatDb'

export function registerChatDbHandlers(getProjectPath: () => string | null): void {
  function requireProject(): string {
    const p = getProjectPath()
    if (!p) throw new Error('No project is open')
    return p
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

  ipcMain.handle('chat:getMessages', (_event, conversationId: string) => {
    return getMessagesByConversation(requireProject(), conversationId)
  })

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
}
