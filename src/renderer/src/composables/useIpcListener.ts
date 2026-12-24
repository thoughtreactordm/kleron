import { onScopeDispose } from 'vue'

/**
 * Subscribes to a preload event feed for the calling scope and unsubscribes when that scope is
 * disposed. Subscribes immediately rather than on mount, since every caller only refreshes state
 * from the event; stores and singletons keep their own subscriptions.
 */
export function useIpcListener<A extends unknown[]>(
  subscribe: (handler: (...args: A) => void) => () => void,
  handler: (...args: A) => void
): void {
  const off = subscribe(handler)
  onScopeDispose(off)
}
