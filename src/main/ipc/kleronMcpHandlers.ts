import { kleronMcpService, type IssueSessionOpts } from '../services/KleronMcpService'
import { handleIpc } from './typedIpc'

export function registerKleronMcpHandlers(): void {
  handleIpc('kleronMcp:issueSession', (_event, opts: IssueSessionOpts) => {
    return kleronMcpService.issueSession(opts)
  })

  handleIpc('kleronMcp:bindTerminal', (_event, sessionToken: string, terminalId: string) => {
    kleronMcpService.bindTerminal(sessionToken, terminalId)
  })

  handleIpc('kleronMcp:revokeByConversation', (_event, conversationId: string) => {
    kleronMcpService.revokeByConversation(conversationId)
  })

  handleIpc('kleronMcp:status', () => {
    return kleronMcpService.status()
  })

  handleIpc('kleronMcp:restart', () => {
    return kleronMcpService.restart()
  })
}
