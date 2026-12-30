import type { ClaudePermissionMode } from '../services/ClaudeStreamSession'
import type { PermissionDecision } from '@shared/permissions'
import type { AgentImageBlock } from '@shared/agentImages'
import type { SessionStopReason } from '@shared/sessionStop'
import { delegateJobService } from '../services/delegate'
import { rerunDelegates } from '../kleron-tools/rerunDelegates'
import { agentSessionService, type AgentSessionStartOpts } from '../services/AgentSessionService'
import {
  KleronMcpInteractionBroker,
  kleronMcpInteractionBroker
} from '../services/KleronMcpInteractionBroker'
import { stopDelegatesFor } from '../services/sessionStop'
import { handleIpc } from './typedIpc'
import { httpAgenticSession } from '../adapters/http-agentic/session'
import { createChatEventNotifier } from '../services/chatEventNotifier'
import { chatDbRouter } from '../services/chatDbRouting'
import { getConversation } from '../services/ChatDatabase'
import { noWindowOpen, notify } from '../services/notifications'

// The `claudeStream:*` channels are retained as stable aliases — they now
// delegate to the brand-agnostic AgentSessionService facade (which routes
// Claude → stream session, Codex → exec-resume) so the renderer is untouched.
export function registerClaudeStreamHandlers(): void {
  // Wired here rather than inside the service: it needs `notify()` and the
  // window count, which would put `electron` in that module's graph (R1-3).
  agentSessionService.setChatEventNotifier(
    createChatEventNotifier({
      router: chatDbRouter,
      // A hidden window still has a live renderer, which raises the event
      // itself; only with no window at all is main the last process that can.
      hasRenderer: () => !noWindowOpen(),
      agentOf: (conversationId) => agentSessionService.getAgent(conversationId),
      readConversation: getConversation,
      notify: (req) => {
        notify(req)
      }
    })
  )
  agentSessionService.ensureTapped()

  handleIpc('claudeStream:start', (_event, opts: AgentSessionStartOpts) => {
    return agentSessionService.start(opts)
  })

  handleIpc(
    'claudeStream:sendUser',
    (
      _event,
      conversationId: string,
      text: string,
      images?: AgentImageBlock[],
      messageId?: string
    ) => {
      return agentSessionService.sendUser(conversationId, text, images, messageId)
    }
  )

  handleIpc('claudeStream:lostResume', (_event, conversationId: string) => {
    return agentSessionService.lostResume(conversationId)
  })

  handleIpc(
    'claudeStream:interrupt',
    (_event, conversationId: string, opts?: { endCommands?: boolean }) => {
      agentSessionService.interrupt(conversationId, { endCommands: opts?.endCommands === true })
    }
  )

  handleIpc(
    'claudeStream:setPermissionMode',
    (_event, conversationId: string, mode: ClaudePermissionMode) => {
      return agentSessionService.setPermissionMode(conversationId, mode)
    }
  )

  handleIpc(
    'claudeStream:respondToPermission',
    (_event, conversationId: string, decision: PermissionDecision) => {
      // Kleron MCP bridge interactions (kleron_ask_user etc.) reuse this
      // channel — route by requestId prefix instead of the Claude CLI stdin.
      if (decision?.requestId && KleronMcpInteractionBroker.owns(decision.requestId)) {
        if (KleronMcpInteractionBroker.isNativeApproval(decision.requestId)) {
          return {
            delivered: kleronMcpInteractionBroker.resolve(decision, conversationId) === 'delivered',
            needsResume: false
          }
        }
        const delivery = kleronMcpInteractionBroker.resolve(decision)
        // Anything but a live hand-off means the agent's tool call is gone (its MCP client timed
        // out at 60s), or the agent ended its turn on a native question and reads the answer from
        // its next prompt (agy's ask_question). The renderer replays the decision as a user turn.
        return { delivered: delivery === 'delivered', needsResume: delivery !== 'delivered' }
      }
      // Claude's native control protocol writes to stdin, which has no such
      // timeout — the CLI is still holding the turn open.
      const written = agentSessionService.respondToPermission(conversationId, decision)
      return { delivered: written, needsResume: false }
    }
  )

  handleIpc('claudeStream:end', (_event, conversationId: string, reason: SessionStopReason) => {
    agentSessionService.stop(conversationId, reason)
  })

  handleIpc(
    'claudeStream:settleDelegates',
    (_event, conversationId: string, reason: SessionStopReason) => {
      stopDelegatesFor(conversationId, reason)
    }
  )

  // The user asked for exactly this, so it ignores `agents.delegator.onStop`.
  handleIpc('claudeStream:stopDelegates', (_event, conversationId: string) => {
    const why = "Cancelled because you stopped this chat's delegates."
    return delegateJobService.cancelAll(conversationId, 'all', why).cancelled.length
  })

  handleIpc('claudeStream:stopDelegate', (_event, conversationId: string, jobId: string) => {
    return delegateJobService.cancel(
      conversationId,
      jobId,
      'Cancelled because you stopped this delegate.'
    )
  })

  handleIpc('claudeStream:stopTask', (_event, conversationId: string, taskId: string) =>
    agentSessionService.stopTask(conversationId, taskId)
  )

  handleIpc('claudeStream:delegateTasks', (_event, conversationId: string) => {
    return delegateJobService.tasks(conversationId)
  })

  handleIpc('claudeStream:rerunDelegates', (_event, conversationId: string, jobIds: string[]) => {
    return rerunDelegates(conversationId, jobIds)
  })

  handleIpc('claudeStream:isAlive', (_event, conversationId: string) => {
    return agentSessionService.isAlive(conversationId)
  })

  // The brand and model a conversation's LIVE session runs, or null when it has
  // none. The renderer compares it with the composer's agent before reusing the
  // session, so a model change always reaches the next turn.
  handleIpc('claudeStream:getAgent', (_event, conversationId: string) => {
    if (!agentSessionService.isAlive(conversationId)) return null
    return agentSessionService.getAgent(conversationId) ?? null
  })

  handleIpc('claudeStream:getActiveTurn', (_event, conversationId: string) => {
    return agentSessionService.getActiveTurn(conversationId)
  })

  handleIpc('chat:compact', (_event, payload: { conversationId: string; focus?: string }) => {
    return agentSessionService.compact(payload.conversationId, payload.focus)
  })

  handleIpc(
    'chat:updateCompactionCheckpoint',
    (_event, payload: { conversationId: string; checkpointId: string; summary: string }) => {
      if (!payload.summary.trim()) return { ok: false, error: 'A summary cannot be empty.' }
      return httpAgenticSession.updateCheckpoint(
        payload.conversationId,
        payload.checkpointId,
        payload.summary
      )
        ? { ok: true }
        : { ok: false, error: 'That checkpoint is gone, or its chat belongs to a closed space.' }
    }
  )
}
