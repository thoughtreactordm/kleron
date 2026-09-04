// =============================================================================
// Project IPC — project:getStartupProject, project:setPath, dialog:openFolder.
// Owns the validation + side-effects (git init/clear, file-watcher start/stop,
// chat-db close, preview-session teardown) of switching the active project.
// =============================================================================
// Extracted verbatim from src/main/index.ts. The active project value now lives
// in services/projectState; mutation still flows exclusively through these
// handlers. Channel strings, validation order, and async teardown are unchanged.
// =============================================================================

import { ipcMain, dialog } from 'electron'
import fs from 'fs'
import path from 'path'
import {
  getCurrentProjectPath,
  setCurrentProjectPath,
  getWorkspace,
  getPmRoot,
  getActiveRepoPath,
  addFolder,
  removeFolder,
  setActiveRepo,
  setPmRoot,
  saveWorkspaceAs,
  openWorkspaceFile
} from '../services/projectState'
import {
  claimProject,
  releaseProject,
  isClaimedByOther,
  listClaimedByOthers
} from '../services/ProjectClaimRegistry'
import { getMainWindow } from '../window/WindowManager'
import type { ActiveRepo } from '../../shared/workspace'
import { getPreviewSessionManager } from '../preview/PreviewSessionManager'
import { closeChatDatabase } from '../services/ChatDatabase'
import { initGit, clearGit } from '../git/gitService'
import { kanbanWatcher } from '../services/KanbanWatcher'
import { loopWatcher } from '../services/loop/LoopWatcher'
import { workstreamWatcher } from '../services/WorkstreamWatcher'
import { wikiWatcher } from '../services/WikiWatcher'
import { maybeAutoInitKanban } from './kanbanHandlers'
import { pruneStaleBindings } from '../services/TaskWorktreeService'
import { syncUserServerProjectRoot } from './lspHandlers'
import type { FileWatcherService } from '../services/FileWatcherService'

export function registerProjectHandlers(fileWatcherService: FileWatcherService): void {
  ipcMain.handle('project:getStartupProject', () => getCurrentProjectPath())

  // Which projects are open in OTHER live instances — the welcome screen badges
  // and disables these so a user never clicks into an already-open project.
  ipcMain.handle('project:getClaimedByOthers', () => listClaimedByOthers())
  ipcMain.handle('project:isClaimed', (_event, projectPath: string) =>
    isClaimedByOther(projectPath)
  )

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

    // Claim the target before committing the switch. If a live OTHER instance
    // already owns it, refuse and leave the current project fully intact — the
    // renderer surfaces this without half-opening.
    if (pathOrNull && pathOrNull !== currentProjectPath) {
      if (!claimProject(pathOrNull)) {
        return { ok: false as const, reason: 'claimed' as const }
      }
    }

    // Close chat database and stop preview sessions for the old project before
    // switching, then release its claim so another instance may take it.
    if (currentProjectPath && currentProjectPath !== pathOrNull) {
      closeChatDatabase(currentProjectPath)
      await getPreviewSessionManager()
        .stopByProjectRoot(currentProjectPath)
        .catch(() => {})
      releaseProject(currentProjectPath)
    }
    setCurrentProjectPath(pathOrNull)
    // Re-scope user-defined language servers (.kleron/lsp.json) to the new
    // project — handles both open (re-arm + reload) and close (null → drop).
    syncUserServerProjectRoot(pathOrNull)
    if (pathOrNull) {
      initGit(pathOrNull)
    } else {
      clearGit()
    }
    if (pathOrNull) {
      fileWatcherService.start(pathOrNull)
      kanbanWatcher.start(pathOrNull)
      workstreamWatcher.start(pathOrNull)
      wikiWatcher.start(pathOrNull)
      loopWatcher.start(pathOrNull)
      maybeAutoInitKanban()
      // Drop bindings whose worktree no longer exists in the opened project.
      void pruneStaleBindings(pathOrNull)
    } else {
      fileWatcherService.stop()
      kanbanWatcher.stop()
      workstreamWatcher.stop()
      wikiWatcher.stop()
      loopWatcher.stop()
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
    if (isClaimedByOther(folderPath)) {
      return { ok: false as const, reason: 'claimed' as const }
    }
    const result = addFolder(folderPath)
    if (result.ok) {
      claimProject(folderPath)
      broadcastWorkspaceChanged()
    }
    return result
  })

  ipcMain.handle('workspace:removeFolder', (_event, folderId: string) => {
    const folder = getWorkspace()?.folders.find((f) => f.id === folderId)
    const result = removeFolder(folderId)
    if (result.ok && folder) {
      releaseProject(folder.path)
      broadcastWorkspaceChanged()
    }
    return result
  })

  ipcMain.handle('workspace:setActiveRepo', (_event, activeRepo: ActiveRepo) => {
    if (!setActiveRepo(activeRepo)) return
    const repoPath = getActiveRepoPath()
    if (repoPath) initGit(repoPath)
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
      loopWatcher.start(newPm)
      maybeAutoInitKanban()
    }
    broadcastWorkspaceChanged()
    return { ok: true as const }
  })

  ipcMain.handle('workspace:saveAs', (_event, filePath: string) => {
    const ok = saveWorkspaceAs(filePath)
    if (ok) broadcastWorkspaceChanged()
    return { ok }
  })

  ipcMain.handle('workspace:open', (_event, filePath: string) => {
    const result = openWorkspaceFile(filePath)
    if (result.ok) {
      const repoPath = getActiveRepoPath()
      const pmRoot = getPmRoot()
      if (repoPath) initGit(repoPath)
      if (pmRoot) {
        fileWatcherService.start(pmRoot)
        kanbanWatcher.start(pmRoot)
        workstreamWatcher.start(pmRoot)
        wikiWatcher.start(pmRoot)
        loopWatcher.start(pmRoot)
        maybeAutoInitKanban()
      }
      broadcastWorkspaceChanged()
    }
    return result
  })

  ipcMain.handle('dialog:openFolder', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory'],
      title: 'Open Project Folder'
    })
    if (result.canceled || result.filePaths.length === 0) return null
    // Return the picked path only. The actual open — claim, watchers, git,
    // chat-db scope — is committed through `project:setPath` when the renderer
    // calls `openProject`, so the claim gate can refuse an already-open project
    // before any side-effects run.
    return result.filePaths[0]
  })
}
