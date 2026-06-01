// ---------------------------------------------------------------------------
// Pure presentation helpers for AgentRunCard. Extracted so the formatting rules
// (cost precision, human duration) are unit-testable without mounting a
// component — there is no Vue component-test harness in this repo.
// ---------------------------------------------------------------------------

/** Format an accumulated session cost as a compact USD string, e.g. `$0.0123`. */
export function formatCost(costUsd: number): string {
  if (!Number.isFinite(costUsd) || costUsd <= 0) return '$0.00'
  // Sub-cent costs are common per-turn; show 4 dp so they don't read as $0.00.
  const dp = costUsd < 1 ? 4 : 2
  return `$${costUsd.toFixed(dp)}`
}

/**
 * Human duration between two ISO timestamps, e.g. `2m 13s`, `45s`, `1h 4m`.
 * Pass `endIso = now` for a live (still-running) run. Returns `—` when the
 * span can't be computed (missing/invalid timestamps).
 */
export function formatDuration(startIso?: string, endIso?: string): string {
  if (!startIso || !endIso) return '—'
  const start = Date.parse(startIso)
  const end = Date.parse(endIso)
  if (Number.isNaN(start) || Number.isNaN(end)) return '—'
  let secs = Math.max(0, Math.round((end - start) / 1000))

  const hours = Math.floor(secs / 3600)
  secs -= hours * 3600
  const mins = Math.floor(secs / 60)
  secs -= mins * 60

  if (hours > 0) return `${hours}h ${mins}m`
  if (mins > 0) return `${mins}m ${secs}s`
  return `${secs}s`
}
