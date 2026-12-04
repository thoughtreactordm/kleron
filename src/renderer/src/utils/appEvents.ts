// Typed event bus for cross-store notifications (WS47-6, spec-codebase-hardening B5).
//
// A store lower in the import graph tells a higher one something happened
// without importing it, which would close a value cycle (`npm run audit:cycles`).
// Use it for notifications only: a query that needs an answer belongs in a
// store lower down (see `stores/chat/routing.ts`).
//
// Listeners are kept per Pinia instance. Stores register in their setup, so a
// test that installs a fresh Pinia never hears an earlier test's stores.

import { getActivePinia, type Pinia } from 'pinia'
import type { BackgroundTask, SubagentStep } from '@shared/streamEvents'
import type { KanbanCard } from '@shared/kanban'

export interface AppEventMap {
  /** A worktree bound to a chat was removed: unbind it from the conversation. */
  'worktree:conversation-unbound': { convId: string }
  /** Open (or focus) a panel through the layout store's placement ladder. */
  'layout:open-panel': { panelId: string }
  /** A conversation is about to be deleted; nothing has moved yet. */
  'chat:conversation-deleting': { convId: string; wasFocused: boolean }
  /** A conversation was deleted: its views must close and the chat zone must not empty. */
  'chat:conversation-deleted': { convId: string }
  /** A subagent run reached a transition worth persisting. */
  'chat:subagent-run-changed': {
    convId: string
    taskId: string
    task: BackgroundTask
    steps: SubagentStep[]
  }
  /** The user moved a card into another column (a drag, the menu, the editor). */
  'kanban:card-moved': { card: KanbanCard; from: string }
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
