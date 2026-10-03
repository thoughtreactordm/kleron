/**
 * Observation point for every Connect-RPC exchange `AntigravityServerManager`
 * makes (WS21-31). A tap sees the request body before it is sent and the
 * parsed response or the error afterwards. It never alters the call, and a
 * tap that throws is ignored, so installing one cannot break a turn.
 *
 * The live harness installs `CascadeFixtureRecorder.tap` to write `.ndjson`
 * fixtures that `FakeCascadeServer` replays in `npm test`.
 */
export interface CascadeWireEvent {
  /** 'client': request about to be sent. 'server': response or error received. */
  dir: 'client' | 'server'
  /** Milliseconds since the tap was installed. */
  t: number
  /**
   * Pairs a 'server' event with its 'client' event. Calls overlap (the
   * protocol polls while a session watcher reads the same trajectory), so
   * order alone cannot pair them.
   */
  seq: number
  method: string
  /** Request body (dir 'client') or parsed response JSON (dir 'server' with `ok`). */
  body?: unknown
  /** Only on dir 'server'. */
  ok?: boolean
  /** Error message, only on dir 'server' with `ok: false`. */
  error?: string
}

export type CascadeWireTap = (event: CascadeWireEvent) => void

/** Calls `tap` and swallows anything it throws: observation must never fail the call. */
export function emitWireEvent(tap: CascadeWireTap | null, event: CascadeWireEvent): void {
  if (!tap) return
  try {
    tap(event)
  } catch {
    // A broken recorder is the recorder's problem, not the turn's.
  }
}
