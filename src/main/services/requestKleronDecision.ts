// requestKleronDecision — the one owner-side flow for a blocking permission /
// interaction card: claim the broker slot, emit the synthetic
// `agent:permission-request`, await the user, and drop the card if the wait
// fails. Shared by the Kleron MCP bridge (CLI brands), the in-process
// http-agentic loop, and Antigravity's native permission step.

import type { StreamEvent } from '../../shared/streamEvents'
import type { PermissionDecision } from './ClaudeStreamSession'
import { InteractionDetachedError, kleronMcpInteractionBroker } from './KleronMcpInteractionBroker'
import { settingsService } from './SettingsService'
import { broadcast } from './windowBroadcast'

export interface KleronDecisionRequest {
  toolName: string
  toolInput: Record<string, unknown>
  message: string
}

/** How long a permission card may wait — one user-facing knob for every caller. */
export function interactionTimeoutMinutes(): number {
  try {
    return settingsService.get('agents.mcp.interactionTimeoutMinutes')
  } catch {
    return 30
  }
}

/**
 * Seconds a blocking tool call is held open before it is released back to the
 * agent. Every brand on the MCP transport reaches us through an MCP SDK client
 * that calls tools without RequestOptions, so the call is abandoned at the SDK
 * default of 60s — this must stay under that or the response lands in a
 * request nobody is reading and the user's answer is lost.
 */
function interactionAckSeconds(): number {
  try {
    return settingsService.get('agents.mcp.interactionAckSeconds')
  } catch {
    return 45
  }
}

/**
 * Emit a blocking permission/interaction card and await the user's decision.
 * Throws InteractionBusyError (no card) when the conversation already has a
 * live interaction. Throws on timeout/cancellation after broadcasting the
 * cancel so the renderer drops the dead card.
 *
 * `detachable` is for callers behind an MCP client's request timeout: once the
 * ack window elapses this throws InteractionDetachedError, the card stays up
 * and no cancel is broadcast, because the user is still reading it. The
 * answer then comes back through the broker's `resolve()` reporting
 * `detached`, and the renderer replays it as a user turn. In-process callers
 * leave it off and block for the full interaction timeout — the answer then
 * arrives directly instead of as a replayed turn.
 */
export async function requestKleronDecision(opts: {
  conversationId: string
  /** The issuing MCP session, when one backs the interaction. */
  sessionToken?: string
  emit: (partial: Omit<StreamEvent, 'agentId' | 'timestamp'>) => void
  request: KleronDecisionRequest
  detachable?: boolean
}): Promise<PermissionDecision> {
  const { conversationId, request } = opts
  const requestId = kleronMcpInteractionBroker.nextRequestId()
  const dropCard = (): void => {
    broadcast('kleronMcp:interaction-cancelled', { conversationId, requestId })
  }
  // Claim the conversation slot BEFORE emitting the card. wait() throws
  // InteractionBusyError synchronously on conflict — no UI, no cancel broadcast.
  const pending = kleronMcpInteractionBroker.wait({
    requestId,
    conversationId,
    sessionToken: opts.sessionToken,
    toolName: request.toolName,
    timeoutMinutes: interactionTimeoutMinutes(),
    ackSeconds: opts.detachable ? interactionAckSeconds() : undefined,
    // Once detached, nothing is awaiting `pending` — the hard timeout would
    // otherwise leave a card on screen with no interaction behind it.
    onDetachedExpiry: dropCard
  })
  opts.emit({
    type: 'agent:permission-request',
    message: request.message,
    permission: { requestId, toolName: request.toolName, toolInput: request.toolInput }
  })
  try {
    return await pending
  } catch (err) {
    if (!(err instanceof InteractionDetachedError)) dropCard()
    throw err
  }
}
