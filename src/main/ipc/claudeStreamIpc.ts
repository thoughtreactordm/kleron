import { ipcMain } from 'electron'
import {
  claudeStreamSessionService,
  type StreamSessionStartOpts,
  type ClaudePermissionMode,
  type PermissionDecision
} from '../services/ClaudeStreamSession'
import {
  KleronMcpInteractionBroker,
  kleronMcpInteractionBroker
} from '../services/KleronMcpInteractionBroker'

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

  ipcMain.handle(
    'claudeStream:setPermissionMode',
    (_event, conversationId: string, mode: ClaudePermissionMode) => {
      return claudeStreamSessionService.setPermissionMode(conversationId, mode)
    }
  )

  ipcMain.handle(
    'claudeStream:respondToPermission',
    (_event, conversationId: string, decision: PermissionDecision) => {
      console.log(
        '[ipc] respondToPermission reached',
        conversationId,
        decision?.requestId,
        decision?.behavior
      )
      // Kleron MCP bridge interactions (kleron_ask_user etc.) reuse this
      // channel — route by requestId prefix instead of the Claude CLI stdin.
      if (decision?.requestId && KleronMcpInteractionBroker.owns(decision.requestId)) {
        return kleronMcpInteractionBroker.resolve(decision)
      }
      return claudeStreamSessionService.respondToPermission(conversationId, decision)
    }
  )

  ipcMain.handle('claudeStream:end', (_event, conversationId: string) => {
    claudeStreamSessionService.stop(conversationId)
  })

  ipcMain.handle('claudeStream:isAlive', (_event, conversationId: string) => {
    return claudeStreamSessionService.isAlive(conversationId)
  })
}
