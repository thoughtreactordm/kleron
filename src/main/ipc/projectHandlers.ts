// =============================================================================
// Project IPC — the space lifecycle channels (space:open / show / hide /
// suspend / close, WS35-9; the renderer drives it per space since WS35-11), the
// workspace:* folder mutations and the folder/workspace dialogs. The lifecycle
// itself, and the boot restore, live in spaceLifecycle.ts.
// =============================================================================

import { app, dialog } from 'electron'
import { sameLocalPath } from '@shared/platform'
import { findSpaceIcon } from '../services/spaceIcon'
import path from 'path'
import {
  getCurrentProjectPath,
  getWorkspace,
  getWorkspaceRoots,
  getLiveRoots,
  getPmRoot,
  listLiveSpaces,
  addFolder,
  removeFolder,
  renameFolder,
  renameWorkspace,
  setActiveRepo,
  setPmRoot,
  saveWorkspaceAs,
  assertWithinWorkspace
} from '../services/projectState'
import { initProjectRepo, isGitWorkTree } from '../git/WorktreeService'
import {
  persistCurrentWorkspace,
  workspacesEnabled,
  repointPersistedWorkspace
} from '../services/workspacePersistence'
import {
  claimProject,
  claimHolder,
  isClaimedByOther,
  listClaimedByOthers
} from '../services/ProjectClaimRegistry'
import { getMainWindow } from '../window/WindowManager'
import { WORKSPACE_FILE_NAME, type ActiveRepo } from '../../shared/workspace'
import { type SpaceId, type SpaceOpenInput } from '../../shared/spaces'
import { getPreviewSessionManager } from '../preview/PreviewSessionManager'
import { closeChatDatabase } from '../services/ChatDatabase'
import type { FileWatcherService } from '../services/FileWatcherService'
import { handleIpc } from './typedIpc'
import {
  attachSpaceFileWatcher,
  releaseUnlessLive,
  syncWatchers,
  endSpaceInMain,
  hideSpaceInMain,
  openSpaceInMain,
  showSpaceInMain,
  takeRestoreFailures
} from './spaceLifecycle'

/** `dialog:openFolder` options. Callers other than Open Project pass their own title. */
type OpenFolderOptions = { title?: string; defaultPath?: string }

/**
 * Where folder/workspace pickers open when the caller gives no path. Electron
 * 44+ defaults dialogs to Downloads, which is never where a project lives, so
 * start from the last folder picked this session, then the PM root, then home.
 */
let lastPickedFolder: string | null = null
function dialogDefaultPath(): string {
  return lastPickedFolder ?? getPmRoot() ?? app.getPath('home')
}

export function registerProjectHandlers(fileWatcherService: FileWatcherService): void {
  attachSpaceFileWatcher(fileWatcherService)
  handleIpc('project:getStartupProject', () => getCurrentProjectPath())

  // A space's own app icon for its Spaces strip tile (WS35). Reads only the
  // fixed candidate names in spaceIcon.ts, never an arbitrary path.
  handleIpc('project:spaceIcon', (_event, dir: string) => findSpaceIcon(dir))

  // Which projects are open in OTHER live instances — the welcome screen badges
  // and disables these so a user never clicks into an already-open project.
  handleIpc('project:getClaimedByOthers', () => listClaimedByOthers())
  // The live other instance holding a project, or null (H28): a refusal names it.
  handleIpc('project:claimHolder', (_event, projectPath: string) => claimHolder(projectPath))

  // Forced isolation (WS24-12): with FAFO disallowed a chat needs a worktree,
  // and worktrees need git. The renderer asks on open and offers to initialize.
  // With no workspace roots (mid-switch, or every folder claimed elsewhere) the
  // answer is unknown, not "not a repo": `false` would block sends and offer
  // `git init` for a project that may well be a repo. Never throws for that,
  // like `git:status`; the write (`project:initGit`) keeps the assertion.
  handleIpc(
    'project:gitState',
    async (_event, dir: string): Promise<{ isRepo: boolean | null }> => {
      if (getWorkspaceRoots().length === 0) return { isRepo: null }
      return { isRepo: await isGitWorkTree(assertWithinWorkspace(dir)) }
    }
  )
  handleIpc('project:initGit', async (_event, dir: string) => {
    const resolved = assertWithinWorkspace(dir)
    if (await isGitWorkTree(resolved)) return
    await initProjectRepo(resolved)
  })

  // ── Space lifecycle IPC (WS35-9) ─────────────────────────────────────────
  // The renderer opens and shows spaces through these, and a switch between
  // live spaces is a show (WS35-11). Suspend and Close build on them.
  handleIpc('space:list', () => listLiveSpaces())
  handleIpc('space:open', (_event, input: SpaceOpenInput) => openSpaceInMain(input))
  handleIpc('space:show', (_event, id: SpaceId) => showSpaceInMain(id))
  // Once: the main window's boot reads it for its one notice (H26), and a reload doesn't repeat it.
  handleIpc('space:takeRestoreFailures', () => takeRestoreFailures())
  handleIpc('space:hide', (_event, id?: SpaceId) => hideSpaceInMain(id))
  // Suspend and Close end a space the same way. Only the registry's
  // `suspended` flag (the dimmed tile, H24) tells them apart.
  handleIpc('space:suspend', (_event, id: SpaceId) => endSpaceInMain(id, true))
  handleIpc('space:close', (_event, id: SpaceId) => endSpaceInMain(id, false))

  // ── Workspace registry (WS19-8) ──────────────────────────────────────────
  // The renderer reads the active workspace and drives multi-folder changes
  // through these. A single-folder open goes through space:open above, which
  // builds an implicit one-folder workspace.

  function broadcastWorkspaceChanged(): void {
    getMainWindow()?.webContents.send('workspace:changed')
  }

  handleIpc('workspace:get', () => getWorkspace())

  handleIpc('workspace:addFolder', (_event, folderPath: string) => {
    if (!workspacesEnabled()) return { ok: false as const, reason: 'disabled' as const }
    if (isClaimedByOther(folderPath)) {
      return { ok: false as const, reason: 'claimed' as const }
    }
    const result = addFolder(folderPath)
    if (result.ok) {
      claimProject(folderPath)
      // Reconcile watchers: just the one new root starts, leaving the existing
      // folders' watchers untouched (WS19-10).
      syncWatchers()
      persistCurrentWorkspace()
      broadcastWorkspaceChanged()
    }
    return result
  })

  handleIpc('workspace:removeFolder', (_event, folderId: string) => {
    const folder = getWorkspace()?.folders.find((f) => f.id === folderId)
    const result = removeFolder(folderId)
    if (result.ok && folder) {
      releaseUnlessLive(folder.path)
      // Reconcile watchers: only the removed root's watcher stops (WS19-10),
      // unless another live space still owns that folder.
      syncWatchers()
      void getPreviewSessionManager().stopDevServersOutside(getLiveRoots())
      persistCurrentWorkspace()
      broadcastWorkspaceChanged()
    }
    return result
  })

  handleIpc('workspace:rename', (_event, folderId: string, name: string) => {
    const ok = renameFolder(folderId, name)
    if (ok) {
      persistCurrentWorkspace()
      broadcastWorkspaceChanged()
    }
    return { ok }
  })

  handleIpc('workspace:renameWorkspace', (_event, name: string) => {
    const ok = renameWorkspace(name)
    if (ok) {
      persistCurrentWorkspace()
      broadcastWorkspaceChanged()
    }
    return { ok }
  })

  handleIpc('workspace:setActiveRepo', (_event, activeRepo: ActiveRepo) => {
    if (!setActiveRepo(activeRepo)) return
    // Persist the folder active-repo so it re-selects on reboot; a worktree
    // active-repo is transient and deliberately not persisted (WS19-13).
    persistCurrentWorkspace()
    // getGit() re-points through getActiveRepoPath() on its next call; the
    // broadcast tells the renderer git store to clear and re-refresh (WS19-13).
    broadcastWorkspaceChanged()
  })

  handleIpc('workspace:setPmRoot', (_event, folderId: string) => {
    const oldPm = getPmRoot()
    if (!setPmRoot(folderId)) return { ok: false as const }
    const newPm = getPmRoot()
    if (oldPm && newPm && !sameLocalPath(oldPm, newPm)) closeChatDatabase(oldPm)
    else if (oldPm && !newPm) closeChatDatabase(oldPm)
    // The PM watchers move from the old PM root to the new one.
    syncWatchers()
    if (newPm) {
      // Move the persisted snapshot + boot pointer to the new PM root so the
      // next cold start opens and restores the workspace under the right anchor.
      repointPersistedWorkspace(oldPm, newPm)
    }
    broadcastWorkspaceChanged()
    return { ok: true as const }
  })

  handleIpc('workspace:saveAs', (_event, filePath: string) => {
    if (!workspacesEnabled()) return { ok: false }
    const ok = saveWorkspaceAs(filePath)
    if (ok) broadcastWorkspaceChanged()
    return { ok }
  })

  handleIpc('dialog:openFolder', async (_e, opts?: OpenFolderOptions) => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory'],
      title: opts?.title ?? 'Open Project Folder',
      defaultPath: opts?.defaultPath ?? dialogDefaultPath()
    })
    if (result.canceled || result.filePaths.length === 0) return null
    lastPickedFolder = result.filePaths[0]
    // Return the picked path only. The actual open — claim, watchers, git,
    // chat-db scope — is committed through `space:open` when the renderer
    // calls `openProject`, so the claim gate can refuse an already-open project
    // before any side-effects run.
    return result.filePaths[0]
  })

  // Workspace-file save/open dialogs (WS19-16). The dialog just returns a path;
  // the actual serialize/load runs through workspace:saveAs / space:open, so
  // the renderer can record the recent workspace and surface the outcome.
  handleIpc('dialog:saveWorkspace', async () => {
    const pmRoot = getPmRoot()
    const result = await dialog.showSaveDialog({
      title: 'Save Workspace As',
      defaultPath: pmRoot ? path.join(pmRoot, WORKSPACE_FILE_NAME) : WORKSPACE_FILE_NAME,
      filters: [{ name: 'Kleron Workspace', extensions: ['json'] }]
    })
    if (result.canceled || !result.filePath) return null
    return result.filePath
  })

  handleIpc('dialog:openWorkspace', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Open Workspace',
      defaultPath: dialogDefaultPath(),
      properties: ['openFile'],
      filters: [{ name: 'Kleron Workspace', extensions: ['json'] }]
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })
}
