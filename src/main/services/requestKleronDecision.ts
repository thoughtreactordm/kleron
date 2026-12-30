// The one flow for a blocking permission or interaction card: claim the slot, emit the request,
// await the user, and drop the card if the wait fails.
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'
import type { PermissionRequest, StreamEvent } from '../../shared/streamEvents'

const decisionDrops = createRepeatCollapser(60_000)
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

export function interactionTimeoutMinutes(): number {
  try {
    return settingsService.get('agents.mcp.interactionTimeoutMinutes')
  } catch (err) {
    const { report, repeats } = decisionDrops('settings-timeout', Date.now())
    if (report) {
      recordDiagnostic({
        level: 'debug',
        tag: 'mcp:interaction',
        msg: 'interaction timeout setting unreadable; using the default',
        data: { ...(repeats ? { repeats } : {}), error: serializeError(err) }
      })
    }
    return 30
  }
}

/**
 * MCP SDK clients abandon a call after 60 s. This must stay under that, or the user's answer
 * lands in a request nobody is reading.
 */
function interactionAckSeconds(): number {
  try {
    return settingsService.get('agents.mcp.interactionAckSeconds')
  } catch (err) {
    const { report, repeats } = decisionDrops('settings-ack', Date.now())
    if (report) {
      recordDiagnostic({
        level: 'debug',
        tag: 'mcp:interaction',
        msg: 'interaction ack setting unreadable; using the default',
        data: { ...(repeats ? { repeats } : {}), error: serializeError(err) }
      })
    }
    return 45
  }
}

/**
 * The run's policy gate already decided this call. A run has no window either, so a card would
 * wait forever.
 */
export async function gatedRunDecision(): Promise<PermissionDecision> {
  return { requestId: 'gated-run', behavior: 'allow' }
}

/** A delegate can outlive its chat's session. Nobody would see its card, so it is refused at once. */
export const SESSION_GONE_DECISION: PermissionDecision = {
  requestId: 'session-gone',
  behavior: 'deny',
  message: "The chat's session ended, so nobody could approve this."
}

/**
 * `detachable` (MCP HTTP callers) throws InteractionDetachedError after the ack window while
 * keeping the card live to replay as a user turn. `queue` waits for an active card instead of
 * throwing InteractionBusyError — use only when the caller has no client timeout.
 */
export async function requestKleronDecision(opts: {
  conversationId: string

  sessionToken?: string
  emit: (partial: Omit<StreamEvent, 'agentId' | 'timestamp'>) => void
  request: KleronDecisionRequest
  detachable?: boolean
  nativeApproval?: boolean
  queue?: boolean
  signal?: AbortSignal
}): Promise<PermissionDecision> {
  const { conversationId, request, signal } = opts
  signal?.throwIfAborted()
  while (opts.queue && kleronMcpInteractionBroker.hasPendingFor(conversationId)) {
    await kleronMcpInteractionBroker.whenFree(conversationId, signal)
    signal?.throwIfAborted()
  }
  const requestId = kleronMcpInteractionBroker.nextRequestId(opts.nativeApproval)
  const dropCard = (): void => {
    broadcast('kleronMcp:interaction-cancelled', { conversationId, requestId })
  }

  // Claim the conversation slot BEFORE emitting the card. wait() throws InteractionBusyError
  // synchronously on conflict — no UI, no cancel broadcast.
  const pending = kleronMcpInteractionBroker.wait({
    requestId,
    conversationId,
    sessionToken: opts.sessionToken,
    toolName: request.toolName,
    timeoutMinutes: interactionTimeoutMinutes(),
    ackSeconds: opts.detachable ? interactionAckSeconds() : undefined,

    // Once detached, nothing is awaiting `pending` — the hard timeout would otherwise leave a card
    // on screen with no interaction behind it.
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
 * Raises a question card the agent already ended its turn on; its answer comes back as the next
 * user turn. Nothing awaits it, so the card reports `detached`. Aborting `signal` drops the card.
 * False when the conversation already has a live card.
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
