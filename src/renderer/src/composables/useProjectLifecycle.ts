// Coordinates live spaces. Stores register open, leave, show and close callbacks and keep state
// per space. Switching to a live space is a leave and a show, never a close. Opening B while A is
// shown runs leave(A), show(B, A), open(B).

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
 * Runs callbacks in registration order, awaiting each (e.g. terminal kill before PTY registry
 * clear). Each is isolated, since one store throwing must not strand the stores registered after
 * it.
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
 * Adds a callback. One added inside an effect scope (a store's setup) is removed with that scope,
 * so a test's fresh pinia does not inherit the last test's stores still answering.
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
