// Test helpers for the live-space contexts in projectState (WS35-9).
import {
  buildSingleFolderWorkspace,
  closeSpace,
  getVisibleSpaceId,
  listLiveSpaces,
  openSpace,
  showSpace
} from '../projectState'
import type { Workspace } from '../../../shared/workspace'

let seq = 0

/** Open `workspace` as a new live space and show it. Returns its id. */
export function showWorkspace(workspace: Workspace): string {
  const id = `space-${++seq}`
  openSpace(id, workspace.filePath ? 'workspace' : 'project', workspace)
  showSpace(id)
  return id
}

/**
 * Close every live space, then show `folder` as a single-folder project space.
 * A null folder leaves nothing live. The stand-in for the old single-workspace
 * `setSingleFolderWorkspace`.
 */
export function showOnlyFolder(folder: string | null): string | null {
  closeAllSpaces()
  return folder ? showWorkspace(buildSingleFolderWorkspace(folder)!) : null
}

export function closeAllSpaces(): void {
  for (const s of listLiveSpaces()) closeSpace(s.id, () => {})
  if (getVisibleSpaceId()) throw new Error('a space is still visible')
}
