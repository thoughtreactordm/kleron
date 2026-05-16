import { ipcMain } from 'electron'
import {
  claudeStreamSessionService,
  type StreamSessionStartOpts
} from '../services/ClaudeStreamSession'

export function registerClaudeStreamHandlers(): void {
  ipcMain.handle('claudeStream:start', (_event, opts: StreamSessionStartOpts) => {
    return claudeStreamSessionService.start(opts)
  })

  ipcMain.handle('claudeStream:sendUser', (_event, conversationId: string, text: string) => {
    return claudeStreamSessionService.sendUser(conversationId, text)
  })

  ipcMain.handle('claudeStream:interrupt', (_event, conversationId: string) => {
    claudeStreamSessionService.interrupt(conversationId)
  })

  ipcMain.handle('claudeStream:end', (_event, conversationId: string) => {
    claudeStreamSessionService.stop(conversationId)
  })

  ipcMain.handle('claudeStream:isAlive', (_event, conversationId: string) => {
    return claudeStreamSessionService.isAlive(conversationId)
  })
}
