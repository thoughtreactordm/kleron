/**
 * Error-handling contract for Kleron.
 * ----------------------------------------------------------------------------
 *
 * This codebase historically grew three undocumented error-handling patterns:
 * try-catch-and-rethrow, a silent `.catch()` returning a default, and
 * fire-and-forget side effects. Without a documented intent it was impossible
 * to tell an *accidental* empty catch from a *deliberate* one. This module is
 * the single source of truth for that intent. Classify every failure into one
 * of the four buckets below and route it through the matching helper so the
 * intent is legible at the call site.
 *
 * NOTE: `src/shared/` must stay framework-agnostic. This module deliberately
 * imports nothing from Vue / Nuxt UI. Helpers that need to reach the user do so
 * by *logging* and leaving the actual toast to the renderer call site (which
 * owns `useToast()`). Keep this file pure TypeScript.
 *
 * ── The four buckets ───────────────────────────────────────────────────────
 *
 * 1. VALIDATION ERRORS → throw → user-facing.
 *    The input is wrong and the user can fix it. Throw a normal `Error`; the
 *    nearest UI boundary catches it and surfaces a toast. Do not swallow.
 *
 * 2. TRANSIENT FAILURES → silent fallback, preserve last-known value.
 *    A poll/refresh that will run again shortly (e.g. a git status poll). On
 *    failure, keep the previous value and do NOT flash the UI — a momentary
 *    blip should never clear the user's tree or branch label. Use
 *    `swallowTransient(fallback, context)` as the `.catch()` handler so the
 *    silence is documented, not accidental.
 *
 *    A failure that will happen again on every poll is NOT transient (e.g. a
 *    repo git refuses to read). Staying silent there hides a broken feature
 *    and floods the logs, so: probe cheaply, report it once (log + toast +
 *    inline state), skip the expensive work while it persists, and clear
 *    everything when the probe succeeds again. See `gitHealth.ts`.
 *
 * 3. CRITICAL STATE WRITES → surface to the user on failure.
 *    A persistence write whose loss the user must know about (DB writes,
 *    conversation persistence). A failure here is NOT discardable: a bare
 *    `console.error` hides data loss. Route through `reportCritical(context,
 *    err)` to get a normalized, logged error, then raise a user-facing toast
 *    at the call site (the renderer owns the toast; shared code cannot).
 *
 * 4. FIRE-AND-FORGET → genuinely discardable side effects only.
 *    A best-effort side effect whose failure changes nothing the user cares
 *    about (e.g. caching a `lastConversationId` UI hint). Log-only is fine
 *    here; an empty `.catch(() => {})` is acceptable *because the loss is
 *    immaterial*. Do not use this bucket for anything in bucket 3.
 *
 * If you are unsure whether a write is bucket 3 or bucket 4, ask: "if this
 * silently fails, has the user lost something they would be upset to lose?" If
 * yes, it is critical (bucket 3).
 */

/**
 * Normalized error shape returned by {@link reportCritical}. The renderer pairs
 * this with a `useToast()` call to surface the failure; shared code only
 * produces the normalized data and logs it.
 */
export interface CriticalError {
  /** Short call-site context, e.g. `'chat-persist: agent message'`. */
  context: string
  /** Human-readable message extracted from the underlying error. */
  message: string
  /** The original thrown value, preserved for debugging. */
  cause: unknown
}

/** Extract a readable message from an unknown thrown value. */
export function errorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : String(err)
  // A rejection that crossed ipcRenderer.invoke arrives wrapped as
  // `Error invoking remote method 'channel': Error: <real message>`. The
  // wrapper means nothing to the user, so keep only the real message.
  return message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '')
}

/**
 * Bucket 3 — critical state write failed. Logs the failure (so it is never
 * truly silent) and returns a normalized {@link CriticalError} the caller
 * surfaces to the user (e.g. `toast.add({ color: 'error', ... })`).
 *
 * This intentionally does NOT raise the toast itself: `src/shared` is
 * framework-agnostic and must not import Nuxt UI / Vue. The toast belongs at
 * the renderer call site.
 */
export function reportCritical(context: string, err: unknown): CriticalError {
  const message = errorMessage(err)
  // Always log — a critical failure must leave a trace even if the call site
  // forgets to surface it.
  console.error(`[critical] ${context}:`, err)
  return { context, message, cause: err }
}

/**
 * Bucket 2 — transient failure. Returns a `.catch()` handler that logs at debug
 * level and resolves to `fallback`, preserving the last-known value without
 * flashing the UI. Usage:
 *
 * ```ts
 * const branches = await window.api.gitBranches().catch(swallowTransient({ local: [], remote: [] }, 'git branches'))
 * ```
 */
export function swallowTransient<T>(fallback: T, context: string): (err: unknown) => T {
  return (err: unknown): T => {
    // Debug-level: transient failures are expected noise, not actionable.
    console.debug(`[transient] ${context}:`, errorMessage(err))
    return fallback
  }
}
