// =============================================================================
// Workspace persistence (WS19-16)
// =============================================================================
// Multi-folder workspaces live in memory (projectState). Without this, every
// reboot rebuilds a bare single-folder workspace from the remembered project
// path and the user's added folders vanish. Here we snapshot the current
// workspace to the app store (keyed by the PM-root absolute path) on each
// mutation, and read it back when that PM root is opened — see the restore call
// in space:open (openSpaceInMain) and at boot in index.ts.
//
// Kept out of projectState so that module stays electron-free and unit-testable
// (main-process tests can't transitively import electron-bound modules).
// =============================================================================

import { findLocalPathKey, sameLocalPath } from '@shared/platform'
import { store } from '../store'
import { settingsService } from './SettingsService'
import { getWorkspace } from './projectState'
import type { PersistedWorkspace, Workspace } from '../../shared/workspace'

function allWorkspaces(): Record<string, PersistedWorkspace> {
  return { ...(store.get('workspaces') ?? {}) }
}

/**
 * Snapshot a workspace (the visible one by default) to the store, keyed by its PM-root path. A
 * single-folder workspace has nothing worth restoring, so its entry (if any) is
 * dropped instead — that keeps the map to genuine multi-folder workspaces and
 * lets a fresh single-folder open fall through to the default path.
 *
 * A worktree active repo is transient (it reverts in one click and never enters
 * the workspace file — WS19-13), so it is never persisted; restore lands on the
 * PM root's folder instead.
 */
export function persistCurrentWorkspace(ws: Workspace | null = getWorkspace()): void {
  if (!ws) return
  const pmFolder = ws.folders.find((f) => f.id === ws.pmRootId)
  if (!pmFolder) return

  const map = allWorkspaces()
  const existingKey = findLocalPathKey(map, pmFolder.path)
  if (ws.folders.length <= 1) {
    if (existingKey) {
      delete map[existingKey]
      store.set('workspaces', map)
    }
    return
  }

  const activeFolder =
    ws.activeRepo.kind === 'folder'
      ? ws.folders.find((f) => f.id === ws.activeRepo.folderId)
      : undefined

  map[existingKey ?? pmFolder.path] = {
    name: ws.name,
    folders: ws.folders.map((f) => ({ path: f.path, name: f.name })),
    activeFolderPath: activeFolder ? activeFolder.path : null
  }
  store.set('workspaces', map)
}

/** The persisted snapshot for a PM root, or null when none is stored. */
export function loadPersistedWorkspace(pmRootPath: string): PersistedWorkspace | null {
  const map = allWorkspaces()
  const key = findLocalPathKey(map, pmRootPath)
  return key ? map[key] : null
}

/**
 * Multi-folder workspaces are allowed (WS24-10, `workspaces.enabled`). When off,
 * adding folders and opening or saving workspace files is refused, and a reopen
 * lands on the PM root alone. An already-open multi-root workspace keeps working.
 */
export function workspacesEnabled(): boolean {
  return settingsService.get('workspaces.enabled') !== false
}

/**
 * The multi-folder snapshot to restore when opening `pmRootPath`, or null to
 * open it as a single folder. The snapshot itself is kept while the flag is off,
 * so turning it back on brings the folders back on the next open.
 */
export function restorableWorkspace(pmRootPath: string): PersistedWorkspace | null {
  if (!workspacesEnabled()) return null
  const persisted = loadPersistedWorkspace(pmRootPath)
  return persisted && persisted.folders.length > 1 ? persisted : null
}

/**
 * The PM root changed: drop the snapshot under the old key so it doesn't linger
 * as a stale phantom workspace, then re-persist under the new PM root. Also
 * re-point the `activeProject` boot pointer at the new PM root so the next cold
 * start opens (and restores) the right anchor.
 */
export function repointPersistedWorkspace(oldPmRoot: string | null, newPmRoot: string): void {
  if (oldPmRoot && !sameLocalPath(oldPmRoot, newPmRoot)) {
    const map = allWorkspaces()
    const oldKey = findLocalPathKey(map, oldPmRoot)
    if (oldKey) {
      delete map[oldKey]
      store.set('workspaces', map)
    }
  }
  store.set('activeProject', newPmRoot)
  persistCurrentWorkspace()
}

/** Forget a workspace's snapshot (e.g. when its PM root is removed from disk). */
export function forgetPersistedWorkspace(pmRootPath: string): void {
  const map = allWorkspaces()
  const key = findLocalPathKey(map, pmRootPath)
  if (key) {
    delete map[key]
    store.set('workspaces', map)
  }
}
