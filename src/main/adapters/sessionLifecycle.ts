/**
 * Lifecycle pieces every chat session class shares (`ClaudeStreamSession`,
 * `PerTurnCliSession`, `AcpChatSession`, `HttpAgenticSession`): the registry of
 * live sessions by conversation, and the idle timer that reaps a quiet one.
 * Electron-free, so the ACP sessions stay reachable from vitest.
 */

/** What every session entry carries. */
export interface SessionEntryBase {
  /** Set once the session is over (stopped, exited, crashed). */
  dead: boolean
  /** Reaps the session after the idle timeout (`SessionRegistry.idleTimer`). */
  idle: IdleTimer
}

/** Live sessions by conversation id. */
export class SessionRegistry<E extends SessionEntryBase> extends Map<string, E> {
  isAlive(conversationId: string): boolean {
    const entry = this.get(conversationId)
    return !!entry && !entry.dead
  }

  /** A snapshot of the ids, safe to iterate while stopping sessions. */
  ids(): string[] {
    return Array.from(this.keys())
  }

  /**
   * An idle timer for `conversationId`'s entry. It arms and fires only while
   * the live entry under that id is the one holding it, so a timer left on a
   * replaced or stopped session never reaps its successor.
   */
  idleTimer(conversationId: string, opts: Omit<IdleTimerOpts, 'alive'>): IdleTimer {
    const timer: IdleTimer = new IdleTimer({
      ...opts,
      alive: () => {
        const entry = this.get(conversationId)
        return !!entry && !entry.dead && entry.idle === timer
      }
    })
    return timer
  }

  /** Drop `conversationId` only while it is still `entry`'s: a newer session may own it now. */
  deleteIfCurrent(conversationId: string, entry: E): boolean {
    return this.get(conversationId) === entry && this.delete(conversationId)
  }
}

export interface IdleTimerOpts {
  /** Read on every arm, so a settings change applies from the next one. */
  timeoutMs: () => number
  /** False once the session is gone or replaced: the timer neither arms nor fires. */
  alive: () => boolean
  /** True while quiet is expected (a turn or a user prompt pending): re-arm instead. */
  busy?: () => boolean
  /** Called when `busy` deferred an expiry. */
  onDeferred?: () => void
  onExpire: () => void
}

/** Expires a session after `timeoutMs` without activity; `reset` on activity. */
export class IdleTimer {
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly opts: IdleTimerOpts) {}

  reset(): void {
    this.clear()
    if (!this.opts.alive()) return
    this.timer = setTimeout(() => {
      this.timer = null
      if (!this.opts.alive()) return
      if (this.opts.busy?.()) {
        this.opts.onDeferred?.()
        this.reset()
        return
      }
      this.opts.onExpire()
    }, this.opts.timeoutMs())
    this.timer.unref?.()
  }

  clear(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }
}
