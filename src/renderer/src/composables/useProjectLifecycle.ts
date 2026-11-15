// =============================================================================
// Space Lifecycle Manager
// =============================================================================
// Central coordinator for the renderer's live spaces (WS35-11, spec-hub H2 and
// H21). Stores register callbacks so the app store doesn't need to know about
// every project-scoped store. Each store owns its own handling, co-located
// with the state it manages, and keeps that state per space (see spaceScope).
//
// A space is live from its open to its close. Moving between live spaces is a
// leave and a show, never a close: the space left keeps running.
//
//   open(project, id)   a space became live. It is already the shown space.
//   leave(id)           the shown space is about to stop being shown.
//                       `shownSpaceId` and `currentProject` still name it.
//   show(next, prev)    the shown space changed (next is null when none is).
//   close(id)           a space ended. It is no longer the shown one.
//
// Order for opening B while A is shown: leave(A), show(B, A), open(B).
// Switching to a live B: leave(A), show(B, A). Closing the shown A:
// leave(A), show(null, A), close(A).
//
// Usage, in a store's setup or init:
//   const lifecycle = useProjectLifecycle()
//   lifecycle.onSpaceOpen((project, id) => { /* load the space's state */ })
//   lifecycle.onSpaceClose((id) => { /* drop the space's state */ })
// =============================================================================

import { getCurrentScope, onScopeDispose } from 'vue'
import type { SpaceId } from '@shared/spaces'
import type { Project } from '../types'

type OpenCallback = (project: Project, spaceId: SpaceId) => void | Promise<void>
type SpaceCallback = (spaceId: SpaceId) => void | Promise<void>
type ShowCallback = (next: SpaceId | null, prev: SpaceId | null) => void | Promise<void>

const openCallbacks: OpenCallback[] = []
const leaveCallbacks: SpaceCallback[] = []
const showCallbacks: ShowCallback[] = []
const closeCallbacks: SpaceCallback[] = []

/**
 * Run callbacks in registration order, awaiting each (e.g. terminal kill
 * before PTY registry clear). Each is isolated: one store throwing must not
 * strand the stores registered after it, since a half-updated app is exactly
 * the stale-state bug this registry exists to prevent.
 */
async function run<A extends unknown[]>(
  phase: string,
  callbacks: ((...args: A) => void | Promise<void>)[],
  ...args: A
): Promise<void> {
  for (let i = 0; i < callbacks.length; i++) {
    try {
      await callbacks[i](...args)
    } catch (err) {
      console.error(`[spaceLifecycle] ${phase} callback #${i} threw; continuing`, err)
    }
  }
}

interface ProjectLifecycle {
  /** A space became live. Main has opened it and it is the shown space. */
  onSpaceOpen: (cb: OpenCallback) => void
  /** The shown space is about to stop being shown; the stores still show it. */
  onSpaceLeave: (cb: SpaceCallback) => void
  /** The shown space changed. `next` is null when no space is shown. */
  onSpaceShow: (cb: ShowCallback) => void
  /** A space ended. It is never the shown space by now. */
  onSpaceClose: (cb: SpaceCallback) => void
  emitOpen: (project: Project, spaceId: SpaceId) => Promise<void>
  emitLeave: (spaceId: SpaceId) => Promise<void>
  emitShow: (next: SpaceId | null, prev: SpaceId | null) => Promise<void>
  emitClose: (spaceId: SpaceId) => Promise<void>
}

/**
 * Add a callback. One added inside an effect scope (a store's setup) leaves
 * with it: the app never disposes its pinia, but each test's fresh pinia must
 * not leave the last test's stores answering, and switching the active pinia
 * under the new ones.
 */
function register<C>(list: C[], cb: C): void {
  list.push(cb)
  if (!getCurrentScope()) return
  onScopeDispose(() => {
    const i = list.indexOf(cb)
    if (i >= 0) list.splice(i, 1)
  })
}

const lifecycle: ProjectLifecycle = {
  onSpaceOpen: (cb) => register(openCallbacks, cb),
  onSpaceLeave: (cb) => register(leaveCallbacks, cb),
  onSpaceShow: (cb) => register(showCallbacks, cb),
  onSpaceClose: (cb) => register(closeCallbacks, cb),
  emitOpen: (project, id) => run('open', openCallbacks, project, id),
  emitLeave: (id) => run('leave', leaveCallbacks, id),
  emitShow: (next, prev) => run('show', showCallbacks, next, prev),
  emitClose: (id) => run('close', closeCallbacks, id)
}

export function useProjectLifecycle(): ProjectLifecycle {
  return lifecycle
}
