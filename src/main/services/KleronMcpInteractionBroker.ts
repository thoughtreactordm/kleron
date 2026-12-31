// One live interaction per conversation: wait() refuses a second one and must run before the card
// emits; callers that queue await whenFree() first. With `ackSeconds`, the tool call detaches
// before client timeout while the card stays pending and resolve() reports `detached`.

import type { PermissionDecision } from './ClaudeStreamSession'
import { KLERON_MCP_REQUEST_PREFIX } from '../../shared/permissions'
import { INTERACTION_BUSY_MESSAGE, INTERACTION_DETACHED_MESSAGE } from '../../shared/streamEvents'

/** Thrown synchronously by wait() when the conversation already has a live interaction. */
export class InteractionBusyError extends Error {
  readonly code = 'INTERACTION_BUSY' as const
  constructor() {
    super(INTERACTION_BUSY_MESSAGE)
    this.name = 'InteractionBusyError'
  }
}

/**
 * Thrown by wait() when `ackSeconds` elapses first. Only the tool call is over, not the
 * interaction. Surface it as a non-error tool result (INTERACTION_DETACHED_MESSAGE) and never
 * broadcast a cancel, or the card the user is still reading vanishes.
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

interface SlotWaiter {
  conversationId: string
  wake(): void
  reject(err: Error): void
}

export class KleronMcpInteractionBroker {
  private pending = new Map<string, PendingInteraction>()
  private slotWaiters = new Set<SlotWaiter>()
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
   * Must be called before emitting the permission card. Throws InteractionBusyError synchronously
   * if the conversation already has one pending; see whenFree() to queue. Rejects with
   * InteractionDetachedError when ackSeconds elapses; pass ackSeconds only over MCP HTTP.
   */
  wait(opts: {
    requestId: string
    conversationId: string
    sessionToken?: string
    toolName: string
    timeoutMinutes?: number
    ackSeconds?: number
    /**
     * Called when the hard timeout fires on a detached interaction. Nobody awaits the promise by
     * then, so this is the only way the owner learns to drop the card. A callback keeps the broker
     * electron-free for unit tests.
     */
    onDetachedExpiry?: () => void
    /**
     * The agent already ended its turn on this question and reads the answer from its next user
     * turn (agy's native `ask_question`). The entry starts detached, and resolve() reports
     * `detached` so the answer is sent as that turn.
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
        this.wakeSlotWaiters(opts.conversationId)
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
   * Resolves a pending interaction with the renderer's decision. `detached` means the tool call
   * was already abandoned, so deliver the decision as a fresh user turn. `unknown` means it timed
   * out, was cancelled or was answered, and also needs out-of-band delivery.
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
    this.wakeSlotWaiters(entry.conversationId)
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

  /**
   * Resolves when the conversation's live interaction ends. Every waiter wakes, in arrival order,
   * so re-check hasPendingFor() and claim the slot with no await in between. Rejects when `signal`
   * aborts or the conversation's interactions are cancelled.
   */
  whenFree(conversationId: string, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(new Error('Cancelled'))
    if (!this.hasPendingFor(conversationId)) return Promise.resolve()
    return new Promise<void>((resolve, reject) => {
      const done = (): void => {
        this.slotWaiters.delete(waiter)
        signal?.removeEventListener('abort', onAbort)
      }
      const waiter: SlotWaiter = {
        conversationId,
        wake: () => {
          done()
          resolve()
        },
        reject: (err) => {
          done()
          reject(err)
        }
      }
      const onAbort = (): void => waiter.reject(new Error('Cancelled'))
      this.slotWaiters.add(waiter)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  /** Call after settling the interaction, so its card is dropped before the next one is raised. */
  private wakeSlotWaiters(conversationId: string): void {
    for (const waiter of [...this.slotWaiters]) {
      if (waiter.conversationId === conversationId) waiter.wake()
    }
  }

  /** Cancel one pending interaction (its owner gave up on it). False when it wasn't pending. */
  cancel(requestId: string, reason = 'Cancelled'): boolean {
    return this.cancelWhere((e) => e.requestId === requestId, reason).length > 0
  }

  /** Cancel all pending interactions for a conversation (process exit, interrupt, chat end). */
  cancelByConversation(conversationId: string, reason = 'Cancelled by user'): string[] {
    this.rejectSlotWaiters((w) => w.conversationId === conversationId, reason)
    return this.cancelWhere((e) => e.conversationId === conversationId, reason)
  }

  /** Cancel all pending interactions issued under a session token. */
  cancelBySessionToken(sessionToken: string, reason = 'Cancelled by user'): string[] {
    return this.cancelWhere((e) => e.sessionToken === sessionToken, reason)
  }

  cancelAll(reason = 'Shutting down'): string[] {
    this.rejectSlotWaiters(() => true, reason)
    return this.cancelWhere(() => true, reason)
  }

  /** Must run before the slot is freed, or a queued caller would raise its card after the cancel. */
  private rejectSlotWaiters(predicate: (waiter: SlotWaiter) => boolean, reason: string): void {
    for (const waiter of [...this.slotWaiters]) {
      if (predicate(waiter)) waiter.reject(new Error(reason))
    }
  }

  private pendingIdsFor(conversationId: string): string[] {
    const ids: string[] = []
    for (const entry of this.pending.values()) {
      if (entry.conversationId === conversationId) ids.push(entry.requestId)
    }
    return ids
  }

  /** Ends live interactions only; queued callers are in `slotWaiters`. */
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
      this.wakeSlotWaiters(entry.conversationId)
      cancelled.push(id)
    }
    return cancelled
  }
}

export const kleronMcpInteractionBroker = new KleronMcpInteractionBroker()
