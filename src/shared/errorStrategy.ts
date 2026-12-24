/**
 * Error-handling buckets: validation throws; transient polls fall back via swallowTransient;
 * critical state writes go through reportCritical and the caller surfaces them; fire-and-forget
 * only where loss is immaterial. No Vue or Nuxt UI imports: toasts belong at the renderer call
 * site.
 */

/**
 * Normalized error shape returned by {@link reportCritical}. The renderer pairs
 * this with a `useToast()` call to surface the failure; shared code only
 * produces the normalized data and logs it.
 */
export interface CriticalError {
  /** Short call-site context, e.g. `'chat-persist: agent message'`. */
  context: string
  message: string
  cause: unknown
}

export function errorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : String(err)
  // A rejection that crossed ipcRenderer.invoke arrives wrapped as
  // `Error invoking remote method 'channel': Error: <real message>`. The
  // wrapper means nothing to the user, so keep only the real message.
  return message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '')
}

/**
 * Logs the failure so it is never silent, and returns a normalized CriticalError for the caller to
 * surface. Toasts are not raised here: src/shared must not import Nuxt UI or Vue.
 */
export function reportCritical(context: string, err: unknown): CriticalError {
  const message = errorMessage(err)
  // Always log — a critical failure must leave a trace even if the call site
  // forgets to surface it.
  console.error(`[critical] ${context}:`, err)
  return { context, message, cause: err }
}

/**
 * Returns a `.catch()` handler that logs at debug and resolves to `fallback`, keeping the
 * last-known value so a momentary blip does not flash the UI. Use it for polls that run again
 * shortly; a failure that repeats on every poll is not transient (see gitHealth.ts).
 */
export function swallowTransient<T>(fallback: T, context: string): (err: unknown) => T {
  return (err: unknown): T => {
    // Debug-level: transient failures are expected noise, not actionable.
    console.debug(`[transient] ${context}:`, errorMessage(err))
    return fallback
  }
}
