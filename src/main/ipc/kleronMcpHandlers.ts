import { ipcMain } from 'electron'
import { kleronMcpService, type IssueSessionOpts } from '../services/KleronMcpService'

export function registerKleronMcpHandlers(): void {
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
