/**
 * The `/events` stream: one SSE connection, many `on()` subscriptions
 * (spec-kleron-remote §3.3, D8).
 *
 * `EventSource` can't carry an `Authorization` header, so this parses SSE off a
 * `fetch` body itself. That is not a workaround to regret — it is also what
 * gives the shim `Last-Event-ID` on reconnect, which is how a phone coming out
 * of doze catches up instead of reloading everything (D3).
 */
import type { RemoteConnectionStatus } from './types'

/** A frame as the gateway writes it (`RemoteEventFrame`). */
interface Frame {
  seq: number
  channel: string
  args: unknown[]
}

type Listener = (...args: unknown[]) => void

/** Backoff between reconnects, in ms. Capped so a phone left on a train keeps trying. */
const BACKOFF_MS = [500, 1_000, 2_000, 5_000, 10_000, 30_000]

export class RemoteEventStream {
  private listeners = new Map<string, Set<Listener>>()
  private controller: AbortController | null = null
  private lastSeq = 0
  private attempt = 0
  private stopped = false
  private status: RemoteConnectionStatus = { state: 'offline', error: null, replayed: 0 }

  constructor(
    private readonly config: {
      baseUrl: string
      token: string
      onStatus(status: RemoteConnectionStatus): void
      /** Injected in tests; `globalThis.fetch` otherwise. */
      fetch?: typeof fetch
    }
  ) {}

  // ── Subscriptions ─────────────────────────────────────────────────────────

  on(channel: string, listener: Listener): void {
    let set = this.listeners.get(channel)
    if (!set) {
      set = new Set()
      this.listeners.set(channel, set)
    }
    set.add(listener)
  }

  off(channel: string, listener: Listener): void {
    const set = this.listeners.get(channel)
    if (!set) return
    set.delete(listener)
    // Dropped when empty so a channel nothing listens to stops being a key.
    // The connection itself stays open: the renderer subscribes and
    // unsubscribes constantly as panels mount, and reconnecting for each one
    // would cost a round trip and a replay every time.
    if (set.size === 0) this.listeners.delete(channel)
  }

  /** Live subscriptions, by channel. For tests and the dev status panel. */
  subscriptionCount(): number {
    let total = 0
    for (const set of this.listeners.values()) total += set.size
    return total
  }

  // ── The connection ────────────────────────────────────────────────────────

  start(): void {
    if (this.controller) return
    this.stopped = false
    void this.connect()
  }

  stop(): void {
    this.stopped = true
    this.controller?.abort()
    this.controller = null
    this.setStatus({ state: 'offline', error: null })
  }

  private setStatus(patch: Partial<RemoteConnectionStatus>): void {
    this.status = { ...this.status, ...patch }
    this.config.onStatus(this.status)
  }

  private async connect(): Promise<void> {
    const doFetch = this.config.fetch ?? globalThis.fetch
    while (!this.stopped) {
      const controller = new AbortController()
      this.controller = controller
      this.setStatus({ state: 'connecting' })
      try {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${this.config.token}`,
          Accept: 'text/event-stream'
        }
        // Sent from the second attempt on: on the first there is nothing to
        // resume, and `0` would ask the gateway to replay its whole ring.
        if (this.lastSeq > 0) headers['Last-Event-ID'] = String(this.lastSeq)

        const res = await doFetch(`${this.config.baseUrl}/events`, {
          headers,
          signal: controller.signal
        })
        if (!res.ok || !res.body) {
          throw new Error(res.status === 401 ? 'This device is not paired' : `HTTP ${res.status}`)
        }
        this.attempt = 0
        this.setStatus({ state: 'live', error: null })
        await this.read(res.body)
        // The stream ended cleanly: the desktop stopped, or the device was
        // disconnected. Either way, retry — a revoked token fails at the 401
        // above and the banner says so.
        throw new Error('The desktop closed the connection')
      } catch (err) {
        if (controller.signal.aborted) return
        const message = err instanceof Error ? err.message : String(err)
        this.setStatus({ state: 'offline', error: message })
        await this.pause()
      }
    }
  }

  private async pause(): Promise<void> {
    const wait = BACKOFF_MS[Math.min(this.attempt, BACKOFF_MS.length - 1)]
    this.attempt += 1
    await new Promise((resolve) => setTimeout(resolve, wait))
  }

  /** Parse SSE off the body and dispatch each frame. */
  private async read(body: ReadableStream<Uint8Array>): Promise<void> {
    const reader = body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      buffer += decoder.decode(value, { stream: true })
      // A frame ends at a blank line; anything after the last one is a partial
      // frame and stays in the buffer until the rest of it arrives.
      const parts = buffer.split('\n\n')
      buffer = parts.pop() ?? ''
      for (const part of parts) this.dispatch(part)
    }
  }

  private dispatch(block: string): void {
    for (const line of block.split('\n')) {
      // ': keep-alive' and ': connected' are SSE comments, and carry nothing.
      if (!line.startsWith('data: ')) continue
      let frame: Frame
      try {
        frame = JSON.parse(line.slice(6)) as Frame
      } catch {
        // A truncated frame is a bug in the gateway or a proxy rewriting the
        // body; either way the next one is probably fine, so carry on.
        console.warn('[remote-client] dropped an unparseable frame')
        continue
      }
      if (frame.seq > this.lastSeq) this.lastSeq = frame.seq
      const set = this.listeners.get(frame.channel)
      if (!set) continue
      // A copy: a listener that unsubscribes while being called is ordinary in
      // the renderer's stores, and would otherwise mutate the set mid-iteration.
      for (const listener of [...set]) {
        try {
          listener(...frame.args)
        } catch (err) {
          // One store throwing must not stop the others hearing the event.
          console.error('[remote-client] listener failed', { channel: frame.channel, error: err })
        }
      }
    }
  }
}
