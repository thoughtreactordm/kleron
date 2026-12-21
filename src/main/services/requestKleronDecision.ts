// requestKleronDecision — the one owner-side flow for a blocking permission /
// interaction card: claim the broker slot, emit the synthetic
// `agent:permission-request`, await the user, and drop the card if the wait
// fails. Shared by the Kleron MCP bridge (CLI brands), the in-process
// http-agentic loop, and the Antigravity and Kiro native permission steps.

import type { PermissionRequest, StreamEvent } from '../../shared/streamEvents'
import type { PermissionDecision } from './ClaudeStreamSession'
import {
  InteractionBusyError,
  InteractionDetachedError,
  kleronMcpInteractionBroker
} from './KleronMcpInteractionBroker'
import { settingsService } from './SettingsService'
import { broadcast } from './windowBroadcast'

export interface KleronDecisionRequest extends Pick<
  PermissionRequest,
  'description' | 'toolUseId' | 'options'
> {
  toolName: string
  toolInput: Record<string, unknown>
  message: string
}

/** How long a permission card may wait — one user-facing knob for every caller. */
export function interactionTimeoutMinutes(): number {
  try {
    return settingsService.get('agents.mcp.interactionTimeoutMinutes')
  } catch {
    // settings not readable (early boot or tests): use the default timeout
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
    // settings not readable (early boot or tests): use the default ack window
    return 45
  }
}

/**
 * A gated run's answer to a Kleron tool's own permission card: allow. The
 * run's policy gate decided the call before the tool ran, Kleron's own tools
 * included, and no card may override it. A run has no window either: the card
 * went to a conversation nothing renders, and the call waited on it for good.
 */
export async function gatedRunDecision(): Promise<PermissionDecision> {
  return { requestId: 'gated-run', behavior: 'allow' }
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
  /** The owner gave up (its turn ended): cancel this interaction and drop its card. */
  nativeApproval?: boolean
  signal?: AbortSignal
}): Promise<PermissionDecision> {
  const { conversationId, request, signal } = opts
  signal?.throwIfAborted()
  const requestId = kleronMcpInteractionBroker.nextRequestId(opts.nativeApproval)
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
  const { message, ...card } = request
  opts.emit({
    type: 'agent:permission-request',
    message,
    permission: { requestId, ...card }
  })
  const abort = (): void => void kleronMcpInteractionBroker.cancel(requestId, 'Cancelled')
  signal?.addEventListener('abort', abort, { once: true })
  try {
    return await pending
  } catch (err) {
    if (!(err instanceof InteractionDetachedError)) dropCard()
    throw err
  } finally {
    signal?.removeEventListener('abort', abort)
  }
}

/**
 * Raise a question card the agent already ended its turn on, whose answer it
 * reads from its next user turn (agy's native `ask_question`). Nothing awaits
 * the decision: the broker reports it `detached`, so the renderer sends the
 * answers as that turn. Aborting `signal` (the user sent something else, or
 * the session ended) drops the card. False when the conversation already has
 * a live card, which then stays the one shown.
 */
export function raiseTurnQuestion(opts: {
  conversationId: string
  emit: (partial: Omit<StreamEvent, 'agentId' | 'timestamp'>) => void
  request: KleronDecisionRequest
  signal?: AbortSignal
}): boolean {
  const { conversationId, request, signal } = opts
  if (signal?.aborted) return false
  const requestId = kleronMcpInteractionBroker.nextRequestId()
  const dropCard = (): void => {
    broadcast('kleronMcp:interaction-cancelled', { conversationId, requestId })
  }
  try {
    kleronMcpInteractionBroker
      .wait({
        requestId,
        conversationId,
        toolName: request.toolName,
        timeoutMinutes: interactionTimeoutMinutes(),
        deliverAsTurn: true,
        onDetachedExpiry: dropCard
      })
      .catch(() => {
        // Expected: a cancel or the hard timeout rejects it, and both drop the card elsewhere.
      })
  } catch (err) {
    if (err instanceof InteractionBusyError) return false
    throw err
  }
  const { message, ...card } = request
  opts.emit({ type: 'agent:permission-request', message, permission: { requestId, ...card } })
  signal?.addEventListener(
    'abort',
    () => {
      if (kleronMcpInteractionBroker.cancel(requestId)) dropCard()
    },
    { once: true }
  )
  return true
}
