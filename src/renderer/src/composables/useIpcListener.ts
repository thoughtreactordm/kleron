import { onScopeDispose } from 'vue'

/**
 * Subscribes to a preload event feed (`window.api.onX`) for the lifetime of the
 * calling component, composable or effect scope, and unsubscribes when that
 * scope is disposed. Replaces the hand-rolled `let off; onMounted(() => off =
 * window.api.onX(…)); onUnmounted(() => off?.())` pair.
 *
 * Subscribes immediately rather than on mount: every caller only refreshes
 * state from the event, so the earlier start loses nothing, and it works in
 * composables and effect scopes that never mount. Stores and module-level
 * singletons live for the whole session and keep their own subscriptions.
 *
 * @example useIpcListener(window.api.onWikiChanged, onlyShown(() => void load()))
 */
export function useIpcListener<A extends unknown[]>(
  subscribe: (handler: (...args: A) => void) => () => void,
  handler: (...args: A) => void
): void {
  const off = subscribe(handler)
  onScopeDispose(off)
}
