// =============================================================================
// Project Lifecycle Manager
// =============================================================================
// Central coordinator for project open/close transitions. Stores register
// cleanup and initialization callbacks so the app store doesn't need to know
// about every project-scoped store. Each store owns its own teardown logic,
// co-located with the state it manages.
//
// Usage:
//   In a store's setup or init:
//     const lifecycle = useProjectLifecycle()
//     lifecycle.onProjectClose(() => { /* clear project state */ })
//     lifecycle.onProjectOpen((project) => { /* init for new project */ })
//
//   In app store openProject/closeProject:
//     lifecycle.emitClose()
//     lifecycle.emitOpen(project)
// =============================================================================

import type { Project } from '../types'

type CloseCallback = () => void | Promise<void>
type OpenCallback = (project: Project) => void | Promise<void>

const closeCallbacks: CloseCallback[] = []
const openCallbacks: OpenCallback[] = []

/**
 * Register a callback to run when the current project is being closed.
 * Called before `currentProject` is set to null and before the main process
 * tears down watchers. Callbacks run in registration order.
 */
function onProjectClose(cb: CloseCallback): void {
  closeCallbacks.push(cb)
}

/**
 * Register a callback to run after a new project has been set.
 * Called after `currentProject` is updated and the main process has
 * initialized watchers. Callbacks run in registration order.
 */
function onProjectOpen(cb: OpenCallback): void {
  openCallbacks.push(cb)
}

/**
 * Emit the close event — runs all registered close callbacks.
 * Async callbacks are awaited sequentially to ensure orderly teardown
 * (e.g. terminal kill before PTY registry clear).
 *
 * Each callback is isolated: one store throwing must not strand the stores
 * registered after it (a half-torn-down app is exactly the stale-state bug this
 * registry exists to prevent). Failures are logged with the callback's index so
 * the offending store is identifiable.
 */
async function emitClose(): Promise<void> {
  for (let i = 0; i < closeCallbacks.length; i++) {
    try {
      await closeCallbacks[i]()
    } catch (err) {
      console.error(`[projectLifecycle] close callback #${i} threw; continuing teardown`, err)
    }
  }
}

/**
 * Emit the open event — runs all registered open callbacks.
 * Isolated per-callback for the same reason as {@link emitClose}.
 */
async function emitOpen(project: Project): Promise<void> {
  for (let i = 0; i < openCallbacks.length; i++) {
    try {
      await openCallbacks[i](project)
    } catch (err) {
      console.error(`[projectLifecycle] open callback #${i} threw; continuing init`, err)
    }
  }
}

interface ProjectLifecycle {
  onProjectClose: (cb: CloseCallback) => void
  onProjectOpen: (cb: OpenCallback) => void
  emitClose: () => Promise<void>
  emitOpen: (project: Project) => Promise<void>
}

export function useProjectLifecycle(): ProjectLifecycle {
  return {
    onProjectClose,
    onProjectOpen,
    emitClose,
    emitOpen
  }
}
