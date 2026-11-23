import { ipcMain } from 'electron'
import type { ClaudePermissionMode } from '../services/ClaudeStreamSession'
import type { PermissionDecision } from '@shared/permissions'
import type { AgentImageBlock } from '@shared/agentImages'
import { agentSessionService, type AgentSessionStartOpts } from '../services/AgentSessionService'
import {
  KleronMcpInteractionBroker,
  kleronMcpInteractionBroker
} from '../services/KleronMcpInteractionBroker'

// The `claudeStream:*` channels are retained as stable aliases — they now
// delegate to the brand-agnostic AgentSessionService facade (which routes
// Claude → stream session, Codex → exec-resume) so the renderer is untouched.
export function registerClaudeStreamHandlers(): void {
  agentSessionService.ensureTapped()

  ipcMain.handle('claudeStream:start', (_event, opts: AgentSessionStartOpts) => {
    return agentSessionService.start(opts)
  })

  ipcMain.handle(
    'claudeStream:sendUser',
    (_event, conversationId: string, text: string, images?: AgentImageBlock[]) => {
      return agentSessionService.sendUser(conversationId, text, images)
    }
  )

  ipcMain.handle('claudeStream:lostResume', (_event, conversationId: string) => {
    return agentSessionService.lostResume(conversationId)
  })

  ipcMain.handle(
    'claudeStream:interrupt',
    (_event, conversationId: string, opts?: { endCommands?: boolean }) => {
      agentSessionService.interrupt(conversationId, { endCommands: opts?.endCommands === true })
    }
  )

  ipcMain.handle(
    'claudeStream:setPermissionMode',
    (_event, conversationId: string, mode: ClaudePermissionMode) => {
      return agentSessionService.setPermissionMode(conversationId, mode)
    }
  )

  ipcMain.handle(
    'claudeStream:respondToPermission',
    (_event, conversationId: string, decision: PermissionDecision) => {
      console.log(
        '[ipc] respondToPermission reached',
        conversationId,
        decision?.requestId,
        decision?.behavior,
        decision?.optionId ?? ''
      )
      // Kleron MCP bridge interactions (kleron_ask_user etc.) reuse this
      // channel — route by requestId prefix instead of the Claude CLI stdin.
      if (decision?.requestId && KleronMcpInteractionBroker.owns(decision.requestId)) {
        const delivery = kleronMcpInteractionBroker.resolve(decision)
        // Anything but a live hand-off means the agent's tool call is gone
        // (its MCP client timed out at 60s). The renderer replays the decision
        // as a user turn so the answer isn't silently dropped.
        return { delivered: delivery === 'delivered', needsResume: delivery !== 'delivered' }
      }
      // Claude's native control protocol writes to stdin, which has no such
      // timeout — the CLI is still holding the turn open.
      const written = agentSessionService.respondToPermission(conversationId, decision)
      return { delivered: written, needsResume: false }
    }
  )

  ipcMain.handle('claudeStream:end', (_event, conversationId: string) => {
    agentSessionService.stop(conversationId)
  })

  ipcMain.handle('claudeStream:isAlive', (_event, conversationId: string) => {
    return agentSessionService.isAlive(conversationId)
  })

  // The brand and model a conversation's LIVE session runs, or null when it has
  // none. The renderer compares it with the composer's agent before reusing the
  // session, so a model change always reaches the next turn.
  ipcMain.handle('claudeStream:getAgent', (_event, conversationId: string) => {
    if (!agentSessionService.isAlive(conversationId)) return null
    return agentSessionService.getAgent(conversationId) ?? null
  })

  ipcMain.handle('claudeStream:getActiveTurn', (_event, conversationId: string) => {
    return agentSessionService.getActiveTurn(conversationId)
  })
}
