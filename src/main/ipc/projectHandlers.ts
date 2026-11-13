// =============================================================================
// Project IPC — project:getStartupProject, project:setPath, dialog:openFolder.
// Owns the validation + side-effects (git init/clear, file-watcher start/stop,
// chat-db close, preview-session teardown) of switching the active project.
// =============================================================================
// Extracted verbatim from src/main/index.ts. The active project value now lives
// in services/projectState; mutation still flows exclusively through these
// handlers. Channel strings, validation order, and async teardown are unchanged.
// =============================================================================

import { app, ipcMain, dialog } from 'electron'
import { findSpaceIcon } from '../services/spaceIcon'
import fs from 'fs'
import path from 'path'
import {
  getCurrentProjectPath,
  setCurrentProjectPath,
  getWorkspace,
  getWorkspaceRoots,
  getPmRoot,
  isPmRootAvailable,
  addFolder,
  removeFolder,
  renameFolder,
  renameWorkspace,
  restoreWorkspace,
  setActiveRepo,
  setPmRoot,
  saveWorkspaceAs,
  openWorkspaceFile,
  assertWithinWorkspace
} from '../services/projectState'
import { initProjectRepo, isGitWorkTree } from '../git/WorktreeService'
import {
  persistCurrentWorkspace,
  restorableWorkspace,
  workspacesEnabled,
  repointPersistedWorkspace
} from '../services/workspacePersistence'
import {
  claimProject,
  releaseProject,
  isClaimedByOther,
  listClaimedByOthers
} from '../services/ProjectClaimRegistry'
import { getMainWindow } from '../window/WindowManager'
import { WORKSPACE_FILE_NAME, type ActiveRepo } from '../../shared/workspace'
import { getPreviewSessionManager } from '../preview/PreviewSessionManager'
import { closeChatDatabase } from '../services/ChatDatabase'
import { kanbanWatcher } from '../services/KanbanWatcher'
import { workstreamWatcher } from '../services/WorkstreamWatcher'
import { wikiWatcher } from '../services/WikiWatcher'
import { proseConfigService } from '../services/ProseConfigService'
import { maybeAutoInitKanban } from './kanbanHandlers'
import { maybeAutoInitWiki } from './wikiHandlers'
import { pruneStaleBindings } from '../services/TaskWorktreeService'
import { syncUserServerProjectRoot } from './lspHandlers'
import type { FileWatcherService } from '../services/FileWatcherService'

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
  ipcMain.handle('project:getStartupProject', () => getCurrentProjectPath())

  // A space's own app icon for its Spaces strip tile (WS35). Reads only the
  // fixed candidate names in spaceIcon.ts, never an arbitrary path.
  ipcMain.handle('project:spaceIcon', (_event, dir: string) => findSpaceIcon(dir))

  // Which projects are open in OTHER live instances — the welcome screen badges
  // and disables these so a user never clicks into an already-open project.
  ipcMain.handle('project:getClaimedByOthers', () => listClaimedByOthers())
  ipcMain.handle('project:isClaimed', (_event, projectPath: string) =>
    isClaimedByOther(projectPath)
  )

  // Forced isolation (WS24-12): with FAFO disallowed a chat needs a worktree,
  // and worktrees need git. The renderer asks on open and offers to initialize.
  // With no workspace roots (mid-switch, or every folder claimed elsewhere) the
  // answer is unknown, not "not a repo": `false` would block sends and offer
  // `git init` for a project that may well be a repo. Never throws for that,
  // like `git:status`; the write (`project:initGit`) keeps the assertion.
  ipcMain.handle(
    'project:gitState',
    async (_event, dir: string): Promise<{ isRepo: boolean | null }> => {
      if (getWorkspaceRoots().length === 0) return { isRepo: null }
      return { isRepo: await isGitWorkTree(assertWithinWorkspace(dir)) }
    }
  )
  ipcMain.handle('project:initGit', async (_event, dir: string) => {
    const resolved = assertWithinWorkspace(dir)
    if (await isGitWorkTree(resolved)) return
    await initProjectRepo(resolved)
  })

  ipcMain.handle('project:setPath', async (_event, pathOrNull: string | null) => {
    if (pathOrNull) {
      let resolved: string
      try {
        resolved = fs.realpathSync(path.resolve(pathOrNull))
      } catch {
        throw new Error('Invalid project path: cannot resolve')
      }
      try {
        if (!fs.statSync(resolved).isDirectory()) throw new Error()
      } catch {
        throw new Error('Invalid project path: not a directory')
      }
      if (resolved === path.parse(resolved).root) {
        throw new Error('Cannot use a filesystem root as project path')
      }
      const entries = fs.readdirSync(resolved)
      if (entries.length > 50_000) {
        throw new Error('Directory has too many entries (limit: 50,000)')
      }
    }

    const currentProjectPath = getCurrentProjectPath()
    // Every root the outgoing workspace claimed — a multi-folder workspace may be
    // open, so switching away has to release all N, not just the PM root.
    const outgoingRoots = getWorkspace()?.folders.map((f) => f.path) ?? []

    // Claim the target before committing the switch. If a live OTHER instance
    // already owns it, refuse and leave the current project fully intact — the
    // renderer surfaces this without half-opening.
    if (pathOrNull && pathOrNull !== currentProjectPath) {
      if (!claimProject(pathOrNull)) {
        return { ok: false as const, reason: 'claimed' as const }
      }
    }

    // Close the chat database and stop every dev server before switching: the
    // outgoing workspace's previews may run in any of its folders, not just the
    // PM root (WS18-8 C6).
    if (currentProjectPath && currentProjectPath !== pathOrNull) {
      closeChatDatabase(currentProjectPath)
      await getPreviewSessionManager()
        .stopDevServersOutside([])
        .catch(() => {})
    }
    // Release every outgoing root so another instance may take it — but keep the
    // one we just (re)claimed as the new single-folder target. Close each one's
    // chat.db too: a conversation pinned to an earlier PM root may have opened it.
    for (const root of outgoingRoots) {
      if (root === pathOrNull) continue
      closeChatDatabase(root)
      releaseProject(root)
    }
    // Restore a persisted multi-folder workspace for this PM root if one exists
    // (WS19-16) — the renderer's startup openProject routes through here, so this
    // is where reopening the last project rehydrates its added folders. Falls
    // back to the implicit single-folder workspace otherwise.
    const persisted = pathOrNull ? restorableWorkspace(pathOrNull) : null
    if (pathOrNull && persisted) {
      restoreWorkspace(pathOrNull, persisted, claimProject)
      // Prune any folders that went missing/contested since the snapshot.
      persistCurrentWorkspace()
    } else {
      setCurrentProjectPath(pathOrNull)
    }
    // Re-scope user-defined language servers (.kleron/lsp.json) to the new
    // project — handles both open (re-arm + reload) and close (null → drop).
    syncUserServerProjectRoot(pathOrNull)
    // getGit() re-points itself through the active repo (WS19-13); setting the
    // workspace above is the whole re-point. No explicit init/clear needed.
    if (pathOrNull) {
      // Watch every workspace root (a single-folder open is one root); the four
      // PM watchers stay pinned to the PM root — the primary-root bet (WS19-10).
      fileWatcherService.start(getWorkspaceRoots())
      kanbanWatcher.start(pathOrNull)
      workstreamWatcher.start(pathOrNull)
      wikiWatcher.start(pathOrNull)
      proseConfigService.start(pathOrNull)
      maybeAutoInitKanban()
      maybeAutoInitWiki()
      // Drop bindings whose worktree no longer exists in the opened project.
      void pruneStaleBindings(pathOrNull)
    } else {
      fileWatcherService.stop()
      kanbanWatcher.stop()
      workstreamWatcher.stop()
      wikiWatcher.stop()
      proseConfigService.stop()
    }
    return { ok: true as const }
  })

  // ── Workspace registry (WS19-8) ──────────────────────────────────────────
  // The renderer reads the active workspace and drives multi-folder changes
  // through these. Single-folder open still flows through project:setPath above,
  // which builds an implicit one-folder workspace — so these are dormant until
  // the multi-folder UI (WS19-16) starts calling them.

  function broadcastWorkspaceChanged(): void {
    getMainWindow()?.webContents.send('workspace:changed')
  }

  ipcMain.handle('workspace:get', () => getWorkspace())

  ipcMain.handle('workspace:addFolder', (_event, folderPath: string) => {
    if (!workspacesEnabled()) return { ok: false as const, reason: 'disabled' as const }
    if (isClaimedByOther(folderPath)) {
      return { ok: false as const, reason: 'claimed' as const }
    }
    const result = addFolder(folderPath)
    if (result.ok) {
      claimProject(folderPath)
      // Reconcile watchers: start() adds just the one new root, leaving the
      // existing folders' watchers untouched (WS19-10).
      fileWatcherService.start(getWorkspaceRoots())
      persistCurrentWorkspace()
      broadcastWorkspaceChanged()
    }
    return result
  })

  ipcMain.handle('workspace:removeFolder', (_event, folderId: string) => {
    const folder = getWorkspace()?.folders.find((f) => f.id === folderId)
    const result = removeFolder(folderId)
    if (result.ok && folder) {
      releaseProject(folder.path)
      // Reconcile watchers: start() stops only the removed root's watcher (WS19-10).
      fileWatcherService.start(getWorkspaceRoots())
      void getPreviewSessionManager().stopDevServersOutside(getWorkspaceRoots())
      persistCurrentWorkspace()
      broadcastWorkspaceChanged()
    }
    return result
  })

  ipcMain.handle('workspace:rename', (_event, folderId: string, name: string) => {
    const ok = renameFolder(folderId, name)
    if (ok) {
      persistCurrentWorkspace()
      broadcastWorkspaceChanged()
    }
    return { ok }
  })

  ipcMain.handle('workspace:renameWorkspace', (_event, name: string) => {
    const ok = renameWorkspace(name)
    if (ok) {
      persistCurrentWorkspace()
      broadcastWorkspaceChanged()
    }
    return { ok }
  })

  ipcMain.handle('workspace:setActiveRepo', (_event, activeRepo: ActiveRepo) => {
    if (!setActiveRepo(activeRepo)) return
    // Persist the folder active-repo so it re-selects on reboot; a worktree
    // active-repo is transient and deliberately not persisted (WS19-13).
    persistCurrentWorkspace()
    // getGit() re-points through getActiveRepoPath() on its next call; the
    // broadcast tells the renderer git store to clear and re-refresh (WS19-13).
    broadcastWorkspaceChanged()
  })

  ipcMain.handle('workspace:setPmRoot', (_event, folderId: string) => {
    const oldPm = getPmRoot()
    if (!setPmRoot(folderId)) return { ok: false as const }
    const newPm = getPmRoot()
    if (oldPm && oldPm !== newPm) closeChatDatabase(oldPm)
    if (newPm) {
      kanbanWatcher.start(newPm)
      workstreamWatcher.start(newPm)
      wikiWatcher.start(newPm)
      proseConfigService.start(newPm)
      maybeAutoInitKanban()
      maybeAutoInitWiki()
      // Move the persisted snapshot + boot pointer to the new PM root so the
      // next cold start opens and restores the workspace under the right anchor.
      repointPersistedWorkspace(oldPm, newPm)
    }
    broadcastWorkspaceChanged()
    return { ok: true as const }
  })

  ipcMain.handle('workspace:saveAs', (_event, filePath: string) => {
    if (!workspacesEnabled()) return { ok: false }
    const ok = saveWorkspaceAs(filePath)
    if (ok) broadcastWorkspaceChanged()
    return { ok }
  })

  ipcMain.handle('workspace:open', (_event, filePath: string) => {
    if (!workspacesEnabled()) return { ok: false, unavailable: [] }
    // Roots the replaced workspace claimed. openWorkspaceFile atomically claims
    // the new file's folders (contested ones come back `available: false` and
    // are reported in `result.unavailable` — the workspace still opens).
    const outgoingRoots = getWorkspace()?.folders.map((f) => f.path) ?? []
    const result = openWorkspaceFile(filePath, claimProject)
    if (result.ok) {
      // Drop claims the outgoing workspace held that the new one didn't re-assert.
      const keptRoots = new Set(getWorkspace()?.folders.map((f) => f.path))
      for (const root of outgoingRoots) {
        if (keptRoots.has(root)) continue
        closeChatDatabase(root)
        releaseProject(root)
      }
      void getPreviewSessionManager().stopDevServersOutside(getWorkspaceRoots())
      // Only stand up git + the PM watchers when this window actually owns the
      // PM root; a claimed PM root opens purely as disabled roots for the toast.
      if (isPmRootAvailable()) {
        const pmRoot = getPmRoot()
        // getGit() re-points through the active repo lazily (WS19-13).
        if (pmRoot) {
          // Every available root gets a file watcher; the PM watchers stay on
          // the PM root alone (WS19-10).
          fileWatcherService.start(getWorkspaceRoots())
          kanbanWatcher.start(pmRoot)
          workstreamWatcher.start(pmRoot)
          wikiWatcher.start(pmRoot)
          proseConfigService.start(pmRoot)
          maybeAutoInitKanban()
          maybeAutoInitWiki()
          // Persist so this opened workspace also survives a reboot (WS19-16).
          persistCurrentWorkspace()
        }
      }
      broadcastWorkspaceChanged()
    }
    return result
  })

  ipcMain.handle('dialog:openFolder', async (_e, opts?: OpenFolderOptions) => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory'],
      title: opts?.title ?? 'Open Project Folder',
      defaultPath: opts?.defaultPath ?? dialogDefaultPath()
    })
    if (result.canceled || result.filePaths.length === 0) return null
    lastPickedFolder = result.filePaths[0]
    // Return the picked path only. The actual open — claim, watchers, git,
    // chat-db scope — is committed through `project:setPath` when the renderer
    // calls `openProject`, so the claim gate can refuse an already-open project
    // before any side-effects run.
    return result.filePaths[0]
  })

  // Workspace-file save/open dialogs (WS19-16). The dialog just returns a path;
  // the actual serialize/load runs through workspace:saveAs / workspace:open, so
  // the renderer can record the recent workspace and surface the outcome.
  ipcMain.handle('dialog:saveWorkspace', async () => {
    const pmRoot = getPmRoot()
    const result = await dialog.showSaveDialog({
      title: 'Save Workspace As',
      defaultPath: pmRoot ? path.join(pmRoot, WORKSPACE_FILE_NAME) : WORKSPACE_FILE_NAME,
      filters: [{ name: 'Kleron Workspace', extensions: ['json'] }]
    })
    if (result.canceled || !result.filePath) return null
    return result.filePath
  })

  ipcMain.handle('dialog:openWorkspace', async () => {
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
