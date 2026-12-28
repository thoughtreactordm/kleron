import { kleronMcpService, type IssueSessionOpts } from '../services/KleronMcpService'
import {
  KleronMcpInteractionBroker,
  kleronMcpInteractionBroker
} from '../services/KleronMcpInteractionBroker'
import { handleIpc } from './typedIpc'

export function registerKleronMcpHandlers(): void {
  /**
   * True when the card is live but its tool call was already released, so the decision must be
   * replayed as a user turn. Ask BEFORE resolving, since callers that echo the transcript
   * pre-resolve (plan approval) must choose between echoing and resuming without double-posting.
   */
  handleIpc('kleronMcp:isInteractionDetached', (_event, requestId: string) => {
    if (!requestId || !KleronMcpInteractionBroker.owns(requestId)) return false
    return kleronMcpInteractionBroker.isDetached(requestId)
  })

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
