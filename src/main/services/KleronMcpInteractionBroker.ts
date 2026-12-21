// KleronMcpInteractionBroker — pending-interaction registry for BLOCKING
// Kleron MCP tools (kleron_ask_user, kleron_propose_plan, gated domain tools)
// and native agent permission steps (Antigravity, Kiro) that share their slot.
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
//
// Detach: the tool call and the interaction have different lifetimes. An MCP
// client abandons a tool call after ~60s (the SDK's default request timeout,
// which agent CLIs do not override), while a human takes minutes to answer a
// planning question. So callers on that transport pass `ackSeconds`: when it
// elapses the tool call is released with InteractionDetachedError, but the
// interaction STAYS pending — card live, slot claimed, hard timeout still
// armed. resolve() then reports `detached`, and the caller delivers the
// answer as a fresh user turn instead of down the dead tool call.

import type { PermissionDecision } from './ClaudeStreamSession'
import { INTERACTION_BUSY_MESSAGE, INTERACTION_DETACHED_MESSAGE } from '../../shared/streamEvents'

export const KLERON_MCP_REQUEST_PREFIX = 'kleron-mcp:'

/** Thrown synchronously by wait() when the conversation already has a live interaction. */
export class InteractionBusyError extends Error {
  readonly code = 'INTERACTION_BUSY' as const
  constructor() {
    super(INTERACTION_BUSY_MESSAGE)
    this.name = 'InteractionBusyError'
  }
}

/**
 * Thrown by wait() when `ackSeconds` elapses before the user answers. The
 * interaction is NOT over — only this tool call is. Callers must surface it as
 * a non-error tool result (INTERACTION_DETACHED_MESSAGE) and must not
 * broadcast a cancel, or the card the user is still reading would vanish.
 */
export class InteractionDetachedError extends Error {
  readonly code = 'INTERACTION_DETACHED' as const
  constructor() {
    super(INTERACTION_DETACHED_MESSAGE)
    this.name = 'InteractionDetachedError'
  }
}

/** How a decision reached (or failed to reach) the agent. */
export type InteractionDelivery =
  /** Handed to a live tool call — the agent has it and the turn continues. */
  | 'delivered'
  /** Interaction was live but its tool call had already been released. */
  | 'detached'
  /** No such interaction: hard timeout, cancelled, or already answered. */
  | 'unknown'

/** Fallback when the settings key is unavailable (e.g. unit tests). */
const DEFAULT_TIMEOUT_MINUTES = 30

const STREAM_DEBUG = process.env.KLERON_STREAM_DEBUG === '1'

interface PendingInteraction {
  requestId: string
  conversationId: string
  /** Issuing MCP session; absent for in-process interactions (keyed by conversation only). */
  sessionToken?: string
  toolName: string
  resolve(decision: PermissionDecision): void
  reject(err: Error): void
  timeout: ReturnType<typeof setTimeout>
  /** Ack timer that releases the tool call; cleared once it fires or resolves. */
  ackTimer: ReturnType<typeof setTimeout> | null
  /** True once the tool call has been released but the card is still live. */
  detached: boolean
}

export class KleronMcpInteractionBroker {
  private pending = new Map<string, PendingInteraction>()
  private seq = 0

  /** Native approvals expire with their turn and must never resume as user text. */
  static isNativeApproval(id: string): boolean {
    return id.startsWith(KLERON_MCP_REQUEST_PREFIX + 'native:')
  }

  nextRequestId(nativeApproval = false): string {
    return `${KLERON_MCP_REQUEST_PREFIX}${nativeApproval ? 'native:' : ''}${++this.seq}-${Date.now().toString(36)}`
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
   *
   * Rejects with `InteractionDetachedError` when `ackSeconds` elapses first.
   * Pass it only on transports whose client imposes its own request timeout
   * (MCP over HTTP); in-process callers should omit it and block for the full
   * `timeoutMinutes`.
   */
  wait(opts: {
    requestId: string
    conversationId: string
    sessionToken?: string
    toolName: string
    timeoutMinutes?: number
    ackSeconds?: number
    /**
     * Called when the hard timeout fires on an already-detached interaction.
     * Nobody is awaiting the promise at that point, so the rejection reaches
     * no catch block — this is the only way the owner learns to drop the card.
     * Kept as a callback so the broker stays electron-free for unit tests.
     */
    onDetachedExpiry?: () => void
    /**
     * The agent already ended its turn on this question and reads the answer
     * from its next user turn (agy's native `ask_question`). The entry starts
     * detached: nothing awaits the promise, and `resolve()` reports `detached`
     * so the renderer sends the answer as that turn.
     */
    deliverAsTurn?: boolean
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
        const wasDetached = this.pending.get(opts.requestId)?.detached ?? false
        this.pending.delete(opts.requestId)
        reject(new Error(`No user response within ${timeoutMs / 60_000} minutes`))
        if (wasDetached) opts.onDetachedExpiry?.()
      }, timeoutMs)
      // Don't let a pending question keep the app process alive on quit.
      timeout.unref?.()

      // Release the tool call before the client gives up on it, keeping the
      // interaction itself alive. `entry` is looked up fresh so a resolve that
      // races the timer finds nothing to detach.
      let ackTimer: ReturnType<typeof setTimeout> | null = null
      if (!opts.deliverAsTurn && opts.ackSeconds && opts.ackSeconds > 0) {
        ackTimer = setTimeout(() => {
          const entry = this.pending.get(opts.requestId)
          if (!entry) return
          entry.ackTimer = null
          entry.detached = true
          if (STREAM_DEBUG) {
            console.log(
              `[KleronMcpBroker] detach ${JSON.stringify({
                conversationId: opts.conversationId,
                requestId: opts.requestId,
                toolName: opts.toolName,
                ackSeconds: opts.ackSeconds
              })}`
            )
          }
          reject(new InteractionDetachedError())
        }, opts.ackSeconds * 1000)
        ackTimer.unref?.()
      }

      this.pending.set(opts.requestId, {
        requestId: opts.requestId,
        conversationId: opts.conversationId,
        sessionToken: opts.sessionToken,
        toolName: opts.toolName,
        resolve,
        reject,
        timeout,
        ackTimer,
        detached: opts.deliverAsTurn === true
      })
    })
  }

  /**
   * Resolve a pending interaction with the renderer's decision.
   *
   * `detached` means the decision could not be handed to a tool call (the
   * agent's MCP client had already abandoned it) — the caller is responsible
   * for delivering it as a fresh user turn instead. `unknown` covers a
   * requestId that already timed out, was cancelled, or was answered; it also
   * needs out-of-band delivery, since a card the user could still click means
   * the agent is waiting on something we can no longer reach in-band.
   */
  resolve(decision: PermissionDecision, conversationId?: string): InteractionDelivery {
    const entry = this.pending.get(decision.requestId)
    if (
      !entry ||
      (KleronMcpInteractionBroker.isNativeApproval(decision.requestId) &&
        entry.conversationId !== conversationId)
    )
      return 'unknown'
    clearTimeout(entry.timeout)
    if (entry.ackTimer) clearTimeout(entry.ackTimer)
    this.pending.delete(decision.requestId)
    // A detached entry's promise already rejected; resolving it is a no-op, so
    // the delivery verdict is the only channel back to the renderer.
    entry.resolve(decision)
    return entry.detached ? 'detached' : 'delivered'
  }

  /** True when the interaction is live but its tool call has been released. */
  isDetached(requestId: string): boolean {
    return this.pending.get(requestId)?.detached ?? false
  }

  /** True if any interaction is pending for the conversation (used to suspend idle/exit cleanup). */
  hasPendingFor(conversationId: string): boolean {
    for (const entry of this.pending.values()) {
      if (entry.conversationId === conversationId) return true
    }
    return false
  }

  /** Cancel one pending interaction (its owner gave up on it). False when it wasn't pending. */
  cancel(requestId: string, reason = 'Cancelled'): boolean {
    return this.cancelWhere((e) => e.requestId === requestId, reason).length > 0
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
      if (entry.ackTimer) clearTimeout(entry.ackTimer)
      this.pending.delete(id)
      // No-op for a detached entry (already rejected) — the caller still gets
      // the id back so the card is dropped either way.
      entry.reject(new Error(reason))
      cancelled.push(id)
    }
    return cancelled
  }
}

export const kleronMcpInteractionBroker = new KleronMcpInteractionBroker()
