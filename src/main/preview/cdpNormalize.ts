// ---------------------------------------------------------------------------
// cdpNormalize — CDP clock and line-number conversions (WS18-10 E2, E8).
// ---------------------------------------------------------------------------
//
// CDP mixes clocks: Runtime events carry `Runtime.Timestamp` (ms since epoch),
// while Network events carry `MonotonicTime` (seconds since an arbitrary
// origin) plus, on `requestWillBeSent` only, `wallTime` (seconds since epoch).
// Monotonic values are only good for durations. Line numbers are 0-based.
// Electron-free so the conversions are unit tested (cdpNormalize.test.ts).

/** `Runtime.Timestamp` is already epoch milliseconds. */
export function runtimeTimestampMs(timestamp: number): number {
  return Math.round(timestamp)
}

/**
 * Absolute start time of a network request in epoch ms. Uses `wallTime`;
 * falls back to `now` when it is missing (it never is on current Chromium).
 */
export function networkWallTimeMs(wallTime: number | undefined, now: number): number {
  return typeof wallTime === 'number' ? Math.round(wallTime * 1000) : now
}

/** Milliseconds between two Network `MonotonicTime` values (seconds). */
export function monotonicDurationMs(startSeconds: number, endSeconds: number): number {
  return Math.max(0, Math.round((endSeconds - startSeconds) * 1000))
}

/** CDP's 0-based line to the 1-based line people and editors use. Keeps line 0. */
export function oneBasedLine(line: number | undefined): number | undefined {
  return typeof line === 'number' && line >= 0 ? line + 1 : undefined
}
