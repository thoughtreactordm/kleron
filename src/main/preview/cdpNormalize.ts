// CDP mixes clocks: `Runtime.Timestamp` is epoch ms, Network `MonotonicTime` is seconds from an
// arbitrary origin and only good for durations, and `wallTime` (epoch seconds) appears only on
// `requestWillBeSent`. CDP line numbers are 0-based.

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

/**
 * Converts CDP's 0-based line to the 1-based line editors use. Line 0 becomes 1, and a negative or
 * missing line gives undefined.
 */
export function oneBasedLine(line: number | undefined): number | undefined {
  return typeof line === 'number' && line >= 0 ? line + 1 : undefined
}
