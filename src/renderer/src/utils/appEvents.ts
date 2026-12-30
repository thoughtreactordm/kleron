// Typed event bus for cross-store notifications: a lower store announces without importing a
// higher one, which would close a value cycle. Queries belong in a lower store (see
// `stores/chat/routing.ts`). Listeners are per Pinia instance, so a new Pinia never hears earlier
// stores.

import { getActivePinia, type Pinia } from 'pinia'
import type { CutOff } from '@shared/autoContinue'
import type { BackgroundTask, SubagentStep } from '@shared/streamEvents'

export interface AppEventMap {
  /** A worktree bound to a chat was removed: unbind it from the conversation. */
  'worktree:conversation-unbound': { convId: string }
  /** Open (or focus) a panel through the layout store's placement ladder. */
  'layout:open-panel': { panelId: string }
  /** A conversation is about to be deleted; nothing has moved yet. */
  'chat:conversation-deleting': { convId: string; wasFocused: boolean }
  /** A conversation was deleted: its views must close and the chat zone must not empty. */
  'chat:conversation-deleted': { convId: string }
  /** A turn ended before it finished, and its marker is in the thread. */
  'chat:turn-cut-off': { convId: string; markerId: string; cutOff: CutOff }
  /** A subagent run reached a transition worth persisting. */
  'chat:subagent-run-changed': {
    convId: string
    taskId: string
    task: BackgroundTask
    steps: SubagentStep[]
  }
}

export type AppEventType = keyof AppEventMap
type Listener<K extends AppEventType> = (payload: AppEventMap[K]) => void | Promise<void>
type Listeners = Map<AppEventType, Set<Listener<AppEventType>>>

const byPinia = new WeakMap<Pinia, Listeners>()
// Only before Pinia is installed (module init, plain unit tests).
const unscoped: Listeners = new Map()

function listeners(): Listeners {
  const pinia = getActivePinia()
  if (!pinia) return unscoped
  let map = byPinia.get(pinia)
  if (!map) {
    map = new Map()
    byPinia.set(pinia, map)
  }
  return map
}

/** Listen for an event. Returns the unsubscribe function. */
export function onAppEvent<K extends AppEventType>(type: K, listener: Listener<K>): () => void {
  const map = listeners()
  let set = map.get(type)
  if (!set) {
    set = new Set()
    map.set(type, set)
  }
  set.add(listener as Listener<AppEventType>)
  return () => {
    set.delete(listener as Listener<AppEventType>)
  }
}

/**
 * Notify every listener, in registration order. Resolves once async listeners
 * settle; rejects with the first failure after all of them have run.
 */
export async function emitAppEvent<K extends AppEventType>(
  type: K,
  payload: AppEventMap[K]
): Promise<void> {
  const set = listeners().get(type)
  if (!set || set.size === 0) return
  const results = await Promise.allSettled([...set].map(async (listener) => listener(payload)))
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
  if (failed) throw failed.reason
}
