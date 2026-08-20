import { ipcMain } from 'electron'
import { kleronMcpService, type IssueSessionOpts } from '../services/KleronMcpService'
import {
  KleronMcpInteractionBroker,
  kleronMcpInteractionBroker
} from '../services/KleronMcpInteractionBroker'

export function registerKleronMcpHandlers(): void {
  /**
   * True when the card is live but its tool call has already been released, so
   * the decision will have to be replayed as a user turn. Asked BEFORE
   * resolving, by callers whose transcript echo has to run pre-resolve (plan
   * approval) — after the fact is too late to choose between echoing and
   * resuming without double-posting.
   */
  ipcMain.handle('kleronMcp:isInteractionDetached', (_event, requestId: string) => {
    if (!requestId || !KleronMcpInteractionBroker.owns(requestId)) return false
    return kleronMcpInteractionBroker.isDetached(requestId)
  })

  ipcMain.handle('kleronMcp:issueSession', (_event, opts: IssueSessionOpts) => {
    return kleronMcpService.issueSession(opts)
  })

  ipcMain.handle('kleronMcp:bindTerminal', (_event, sessionToken: string, terminalId: string) => {
    kleronMcpService.bindTerminal(sessionToken, terminalId)
  })

  ipcMain.handle('kleronMcp:revokeByConversation', (_event, conversationId: string) => {
    kleronMcpService.revokeByConversation(conversationId)
  })

  ipcMain.handle('kleronMcp:status', () => {
    return kleronMcpService.status()
  })

  ipcMain.handle('kleronMcp:restart', () => {
    return kleronMcpService.restart()
  })
}
