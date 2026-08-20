// KleronMcpInteractionBroker — pending-interaction registry for BLOCKING
// Kleron MCP tools (kleron_ask_user, kleron_propose_plan, gated domain tools).
//
// A blocking tool call holds its MCP HTTP response open while the renderer
// shows the existing permission/questionnaire card. The renderer answers via
// the same `claudeStream:respondToPermission` IPC it already uses for Claude's
// native control protocol; requestIds carrying the `kleron-mcp:` prefix are
// routed here instead of to the Claude CLI stdin.
//
// Admission: one unanswered interaction per conversation. A second wait() for
// the same conversation is refused (not queued) so parallel tool-calling
// cannot stack live cards or hold N MCP responses open. Callers must invoke
// wait() BEFORE emitting the permission card — a refused call never surfaces
// UI. Queue was considered; a queued MCP response would sit open for the
// earlier question's duration plus its own, against interactionTimeoutMinutes.

import type { PermissionDecision } from './ClaudeStreamSession'
import { INTERACTION_BUSY_MESSAGE } from '../../shared/streamEvents'

export const KLERON_MCP_REQUEST_PREFIX = 'kleron-mcp:'

/** Thrown synchronously by wait() when the conversation already has a live interaction. */
export class InteractionBusyError extends Error {
  readonly code = 'INTERACTION_BUSY' as const
  constructor() {
    super(INTERACTION_BUSY_MESSAGE)
    this.name = 'InteractionBusyError'
  }
}

/** Fallback when the settings key is unavailable (e.g. unit tests). */
const DEFAULT_TIMEOUT_MINUTES = 30

const STREAM_DEBUG = process.env.KLERON_STREAM_DEBUG === '1'

interface PendingInteraction {
  requestId: string
  conversationId: string
  sessionToken: string
  toolName: string
  resolve(decision: PermissionDecision): void
  reject(err: Error): void
  timeout: ReturnType<typeof setTimeout>
}

export class KleronMcpInteractionBroker {
  private pending = new Map<string, PendingInteraction>()
  private seq = 0

  nextRequestId(): string {
    return `${KLERON_MCP_REQUEST_PREFIX}${++this.seq}-${Date.now().toString(36)}`
  }

  /** True when a requestId belongs to this broker rather than the Claude CLI. */
  static owns(requestId: string): boolean {
    return requestId.startsWith(KLERON_MCP_REQUEST_PREFIX)
  }

  /**
   * Register a blocking interaction and await the user's decision. The caller
   * is responsible for emitting the synthetic `agent:permission-request`
   * StreamEvent that surfaces the card — and MUST call this first so a refused
   * call never emits.
   *
   * Throws `InteractionBusyError` synchronously when this conversation already
   * has a pending interaction. Does not queue: the model gets an in-band tool
   * error and can re-ask after the current card is answered.
   */
  wait(opts: {
    requestId: string
    conversationId: string
    sessionToken: string
    toolName: string
    timeoutMinutes?: number
  }): Promise<PermissionDecision> {
    if (this.hasPendingFor(opts.conversationId)) {
      if (STREAM_DEBUG) {
        console.log(
          `[KleronMcpBroker] refuse ${JSON.stringify({
            conversationId: opts.conversationId,
            requestId: opts.requestId,
            toolName: opts.toolName,
            pending: this.pendingIdsFor(opts.conversationId)
          })}`
        )
      }
      throw new InteractionBusyError()
    }
    if (STREAM_DEBUG) {
      console.log(
        `[KleronMcpBroker] admit ${JSON.stringify({
          conversationId: opts.conversationId,
          requestId: opts.requestId,
          toolName: opts.toolName
        })}`
      )
    }
    const timeoutMs = (opts.timeoutMinutes ?? DEFAULT_TIMEOUT_MINUTES) * 60_000
    return new Promise<PermissionDecision>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(opts.requestId)
        reject(new Error(`No user response within ${timeoutMs / 60_000} minutes`))
      }, timeoutMs)
      // Don't let a pending question keep the app process alive on quit.
      timeout.unref?.()
      this.pending.set(opts.requestId, {
        requestId: opts.requestId,
        conversationId: opts.conversationId,
        sessionToken: opts.sessionToken,
        toolName: opts.toolName,
        resolve,
        reject,
        timeout
      })
    })
  }

  /**
   * Resolve a pending interaction with the renderer's decision.
   * Returns false when the requestId is unknown (already timed out/cancelled).
   */
  resolve(decision: PermissionDecision): boolean {
    const entry = this.pending.get(decision.requestId)
    if (!entry) return false
    clearTimeout(entry.timeout)
    this.pending.delete(decision.requestId)
    entry.resolve(decision)
    return true
  }

  /** True if any interaction is pending for the conversation (used to suspend idle/exit cleanup). */
  hasPendingFor(conversationId: string): boolean {
    for (const entry of this.pending.values()) {
      if (entry.conversationId === conversationId) return true
    }
    return false
  }

  /** Cancel all pending interactions for a conversation (process exit, interrupt, chat end). */
  cancelByConversation(conversationId: string, reason = 'Cancelled by user'): string[] {
    return this.cancelWhere((e) => e.conversationId === conversationId, reason)
  }

  /** Cancel all pending interactions issued under a session token. */
  cancelBySessionToken(sessionToken: string, reason = 'Cancelled by user'): string[] {
    return this.cancelWhere((e) => e.sessionToken === sessionToken, reason)
  }

  cancelAll(reason = 'Shutting down'): string[] {
    return this.cancelWhere(() => true, reason)
  }

  private pendingIdsFor(conversationId: string): string[] {
    const ids: string[] = []
    for (const entry of this.pending.values()) {
      if (entry.conversationId === conversationId) ids.push(entry.requestId)
    }
    return ids
  }

  /**
   * Refuse-mode means only the active interaction lives in `pending`. If a
   * queue is added later, queued entries must also live here (or in a map
   * this walks) so interrupt/revoke cannot strand a held-open MCP response.
   */
  private cancelWhere(predicate: (entry: PendingInteraction) => boolean, reason: string): string[] {
    const cancelled: string[] = []
    for (const [id, entry] of this.pending) {
      if (!predicate(entry)) continue
      clearTimeout(entry.timeout)
      this.pending.delete(id)
      entry.reject(new Error(reason))
      cancelled.push(id)
    }
    return cancelled
  }
}

export const kleronMcpInteractionBroker = new KleronMcpInteractionBroker()
