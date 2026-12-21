// requestKleronDecision — the one owner-side flow for a blocking permission /
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'
import type { PermissionRequest, StreamEvent } from '../../shared/streamEvents'

const decisionDrops = createRepeatCollapser(60_000)
import type { PermissionDecision } from './ClaudeStreamSession'
import { InteractionDetachedError, kleronMcpInteractionBroker } from './KleronMcpInteractionBroker'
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

  signal?: AbortSignal
}): Promise<PermissionDecision> {
  const { conversationId, request, signal } = opts
  signal?.throwIfAborted()
  const requestId = kleronMcpInteractionBroker.nextRequestId()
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
