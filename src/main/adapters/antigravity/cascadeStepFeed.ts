/**
 * The push-updated view of one cascade's trajectory that the protocol's
 * consume loop reads instead of polling (WS21-30, WS21-29).
 *
 * `StreamAgentStateUpdates` frames (`[LIVE 2026-10-02]`, PROTOCOL.md E9)
 * carry FULL step objects at absolute indices, re-sent as a step changes,
 * plus the run status and `fullyIdle`. So the stream is a wake signal and a
 * step cache: `CascadeStreamCache.apply` merges each frame, `from(cursor)`
 * hands the consume loop the same contiguous run of steps a poll would, and
 * `nextChange` is what the loop awaits instead of a fixed poll delay.
 *
 * The unary read stays the source of truth: the loop re-syncs from it when
 * the stream has been silent for a while, when a frame leaves a gap, and
 * after a reconnect (the server does not replay frames). A stream that will
 * not open, or drops more than `maxReopens` times, hands the leg back to
 * plain polling. Nothing here knows about events or stall budgets.
 */
import type { CascadeAgentStateUpdate, CascadeStep } from './AntigravityCascadeClient'
import { readCascadeContextWindow, type CascadeContextWindow } from './cascadeUsage'

export const RUN_STATUS_IDLE = 'CASCADE_RUN_STATUS_IDLE'
export const RUN_STATUS_RUNNING = 'CASCADE_RUN_STATUS_RUNNING'

export type StepFeedMode = 'stream' | 'poll'

export class CascadeStreamCache {
  private readonly steps = new Map<number, CascadeStep>()
  private waiters: Array<() => void> = []
  /** The run status the last frame reported, if any. */
  status: string | undefined
  /** True only when the last frame said so; proto3 omits the field while false. */
  fullyIdle = false
  /**
   * Whether any frame reported RUNNING. The idle snapshot that opens every
   * subscription is not evidence a turn finished; idle AFTER running is.
   */
  sawRunning = false
  totalLength: number | undefined
  /** The last `contextWindowUsage` a frame carried: a new object when the figures change. */
  contextWindow: CascadeContextWindow | undefined
  framesSeen = 0
  lastFrameAt = 0

  constructor(private readonly now: () => number = Date.now) {}

  /** Merge one frame's `update`. */
  apply(update: CascadeAgentStateUpdate): void {
    this.framesSeen++
    this.lastFrameAt = this.now()
    if (typeof update.status === 'string') {
      this.status = update.status
      if (update.status === RUN_STATUS_RUNNING) this.sawRunning = true
      // `fullyIdle` is omitted while false, so a status without it means not idle.
      this.fullyIdle = update.fullyIdle === true
    } else if (update.fullyIdle === true) {
      this.fullyIdle = true
    }
    const contextWindow = readCascadeContextWindow(update.contextWindowUsage)
    // Identity is how the protocol knows there is something new to report, so
    // a frame repeating the same figures must not look like a new reading.
    if (
      contextWindow &&
      (contextWindow.usedTokens !== this.contextWindow?.usedTokens ||
        contextWindow.maxTokens !== this.contextWindow?.maxTokens)
    ) {
      this.contextWindow = contextWindow
    }
    const su = update.mainTrajectoryUpdate?.stepsUpdate
    if (su) {
      const indices = Array.isArray(su.indices) ? su.indices : []
      const steps = Array.isArray(su.steps) ? su.steps : []
      for (let i = 0; i < steps.length; i++) {
        const index = typeof indices[i] === 'number' ? indices[i] : undefined
        if (index === undefined) continue
        this.steps.set(index, steps[i])
      }
      if (typeof su.totalLength === 'number') this.totalLength = su.totalLength
    }
    this.wake()
  }

  /** Merge a unary `GetCascadeTrajectorySteps` read taken from `offset`. */
  mergeSnapshot(offset: number, steps: CascadeStep[]): void {
    for (let i = 0; i < steps.length; i++) this.steps.set(offset + i, steps[i])
    if (this.totalLength === undefined || offset + steps.length > this.totalLength) {
      this.totalLength = offset + steps.length
    }
    this.wake()
  }

  /** Clear pre-send run state so an idle transition from before the send cannot end the new turn. */
  resetRunState(): void {
    this.sawRunning = false
    this.fullyIdle = false
  }

  /** The contiguous run of cached steps starting at `cursor`; stops at the first gap. */
  from(cursor: number): CascadeStep[] {
    const out: CascadeStep[] = []
    for (let i = cursor; ; i++) {
      const step = this.steps.get(i)
      if (!step) break
      out.push(step)
    }
    return out
  }

  /** True when the server reports more steps than the cache holds contiguously from `cursor`. */
  hasGapFrom(cursor: number): boolean {
    if (this.totalLength === undefined) return false
    return cursor + this.from(cursor).length < this.totalLength
  }

  /**
   * Resolve true on the next `apply`/`mergeSnapshot`, false when `timeoutMs`
   * elapses first or the signal aborts.
   */
  nextChange(timeoutMs: number, signal?: AbortSignal): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      if (signal?.aborted) {
        resolve(false)
        return
      }
      const done = (changed: boolean): void => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        this.waiters = this.waiters.filter((w) => w !== wake)
        resolve(changed)
      }
      const wake = (): void => done(true)
      const onAbort = (): void => done(false)
      this.waiters.push(wake)
      signal?.addEventListener('abort', onAbort, { once: true })
      // Declared after `done` but only read once a callback fires, so no TDZ.
      const timer = setTimeout(() => done(false), Math.max(0, timeoutMs))
    })
  }

  /** Wake every `nextChange` waiter. Called on data, and by a subscription on a lifecycle change. */
  wake(): void {
    const waiters = this.waiters
    this.waiters = []
    for (const w of waiters) w()
  }
}

export type StreamState = 'opening' | 'open' | 'ended' | 'failed'

/**
 * One subscription's lifecycle around a `CascadeStreamCache`. `open` resolves
 * once the first frame lands (the server's idle snapshot) or the stream
 * fails; `state` tracks it after that. `close` aborts the subscription.
 */
export class CascadeStreamSubscription {
  state: StreamState = 'opening'
  error: string | null = null
  private readonly controller = new AbortController()
  private readonly firstFrame: Promise<void>

  constructor(
    readonly cache: CascadeStreamCache,
    subscribe: (
      onUpdate: (update: CascadeAgentStateUpdate) => void,
      signal: AbortSignal
    ) => Promise<void>,
    parentSignal?: AbortSignal
  ) {
    let resolveFirst!: () => void
    this.firstFrame = new Promise<void>((r) => {
      resolveFirst = r
    })
    const onParentAbort = (): void => this.close()
    parentSignal?.addEventListener('abort', onParentAbort, { once: true })
    let subscription: Promise<void>
    try {
      subscription = subscribe((update) => {
        if (this.state === 'opening') this.state = 'open'
        cache.apply(update)
        resolveFirst()
      }, this.controller.signal)
    } catch (err) {
      // A client without stream support throws synchronously; that is a
      // failed subscription like any other, not an exception for the caller.
      subscription = Promise.reject(err)
    }
    subscription
      .then(() => {
        if (this.state !== 'failed') this.state = 'ended'
      })
      .catch((err: unknown) => {
        this.state = 'failed'
        this.error = err instanceof Error ? err.message : String(err)
      })
      .finally(() => {
        parentSignal?.removeEventListener('abort', onParentAbort)
        resolveFirst()
        // A waiter must see the end or failure, not sit out its timeout.
        cache.wake()
      })
  }

  /** Resolves true once a frame arrived, false if the stream failed or ended first, or `timeoutMs` passed. */
  async opened(timeoutMs: number): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<void>((r) => {
      timer = setTimeout(r, timeoutMs)
    })
    await Promise.race([this.firstFrame, timeout])
    if (timer) clearTimeout(timer)
    return this.state === 'open'
  }

  get healthy(): boolean {
    return this.state === 'open'
  }

  close(): void {
    this.controller.abort()
  }
}
