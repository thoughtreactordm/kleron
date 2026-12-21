// requestKleronDecision — the one owner-side flow for a blocking permission /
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

export async function gatedRunDecision(): Promise<PermissionDecision> {
  return { requestId: 'gated-run', behavior: 'allow' }
}

export async function requestKleronDecision(opts: {
  conversationId: string

  sessionToken?: string
  emit: (partial: Omit<StreamEvent, 'agentId' | 'timestamp'>) => void
  request: KleronDecisionRequest
  detachable?: boolean
  nativeApproval?: boolean
  signal?: AbortSignal
}): Promise<PermissionDecision> {
  const { conversationId, request, signal } = opts
  signal?.throwIfAborted()
  const requestId = kleronMcpInteractionBroker.nextRequestId(opts.nativeApproval)
  const dropCard = (): void => {
    broadcast('kleronMcp:interaction-cancelled', { conversationId, requestId })
  }

  const pending = kleronMcpInteractionBroker.wait({
    requestId,
    conversationId,
    sessionToken: opts.sessionToken,
    toolName: request.toolName,
    timeoutMinutes: interactionTimeoutMinutes(),
    ackSeconds: opts.detachable ? interactionAckSeconds() : undefined,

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
