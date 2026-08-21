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
import { getCurrentProjectPath, setCurrentProjectPath } from '../services/projectState'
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

    // Close chat database and stop preview sessions for the old project before switching
    const currentProjectPath = getCurrentProjectPath()
    if (currentProjectPath && currentProjectPath !== pathOrNull) {
      closeChatDatabase(currentProjectPath)
      await getPreviewSessionManager()
        .stopByProjectRoot(currentProjectPath)
        .catch(() => {})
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
  })

  ipcMain.handle('dialog:openFolder', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory'],
      title: 'Open Project Folder'
    })
    if (result.canceled || result.filePaths.length === 0) return null
    setCurrentProjectPath(result.filePaths[0])
    syncUserServerProjectRoot(result.filePaths[0])
    initGit(result.filePaths[0])

    fileWatcherService.start(result.filePaths[0])
    kanbanWatcher.start(result.filePaths[0])
    workstreamWatcher.start(result.filePaths[0])
    wikiWatcher.start(result.filePaths[0])
    loopWatcher.start(result.filePaths[0])
    maybeAutoInitKanban()
    void pruneStaleBindings(result.filePaths[0])

    return result.filePaths[0]
  })
}
