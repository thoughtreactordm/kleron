import { app, dialog } from 'electron'
import { randomUUID } from 'crypto'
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
import { claimProject, claimHolder, isClaimedByOther } from '../services/ProjectClaimRegistry'
import { getMainWindow } from '../window/WindowManager'
import { WORKSPACE_FILE_NAME, type ActiveRepo } from '../../shared/workspace'
import { type SpaceId, type SpaceOpenInput } from '../../shared/spaces'
import { getPreviewSessionManager } from '../preview/PreviewSessionManager'
import {
  adoptConversations,
  closeChatDatabase,
  createMessage,
  updateConversation
} from '../services/ChatDatabase'
import { chatDbRouter, SCRATCH_PROJECT_KEY } from '../services/chatDbRouting'
import { ProjectCreatorService } from '../services/ProjectCreatorService'
import { settingsService } from '../services/SettingsService'
import { broadcast } from '../services/windowBroadcast'
import type { FileWatcherService } from '../services/FileWatcherService'
import type { ProjectCreateInput, ProjectOpenConfirmedPayload } from '../../shared/projectCreate'
import { getBlueprintService } from './blueprintHandlers'
import { recordSpaceOpen } from './spaceHandlers'
import { setProjectCreator } from '../kleron-tools/workspace'
import { handleIpc, onIpcMessage } from './typedIpc'
import { ipcRefused } from './ipcFailure'
import {
  attachSpaceFileWatcher,
  releaseUnlessLive,
  syncWatchers,
  endSpaceInMain,
  hideSpaceInMain,
  openSpaceInMain,
  showSpaceInMain,
  takeRestoreFailures,
  loadWaitingSpaces
} from './spaceLifecycle'

type OpenFolderOptions = { title?: string; defaultPath?: string }

/**
 * Where folder/workspace pickers open when the caller gives no path. Electron 44+ defaults
 * dialogs to Downloads, which is never where a project lives, so start from the last folder
 * picked this session, then the PM root, then home.
 */
let lastPickedFolder: string | null = null
function dialogDefaultPath(): string {
  return lastPickedFolder ?? getPmRoot() ?? app.getPath('home')
}

let projectCreatorInstance: ProjectCreatorService | null = null

export function getProjectCreatorService(): ProjectCreatorService {
  if (!projectCreatorInstance) {
    projectCreatorInstance = new ProjectCreatorService({
      blueprintService: getBlueprintService(),
      homeDir: () => app.getPath('home'),
      defaultBoardStorage: () => settingsService.get('kanban.defaultBoardStorage'),
      registerSpace: ({ name, path: targetPath }) =>
        recordSpaceOpen({
          kind: 'project',
          name,
          location: { type: 'local', path: targetPath }
        }),
      migrateChat: async ({ conversationId, targetProjectPath, handoffNote }) => {
        const moved = adoptConversations(SCRATCH_PROJECT_KEY, targetProjectPath, [conversationId])
        if (!moved.includes(conversationId)) {
          return { moved: false, error: `Conversation "${conversationId}" was not found in Hub.` }
        }
        updateConversation(targetProjectPath, conversationId, { cwd: targetProjectPath })
        createMessage(targetProjectPath, conversationId, {
          id: randomUUID(),
          role: 'system',
          content: handoffNote,
          timestamp: new Date().toISOString()
        })
        chatDbRouter.pin(targetProjectPath, [conversationId])
        return { moved: true }
      },
      emitOpenProject: (payload) => {
        const win = getMainWindow()
        if (!win || win.isDestroyed()) {
          throw new Error('The Kleron window is closed.')
        }
        broadcast('kleron:open-project', payload)
      }
    })
  }
  return projectCreatorInstance
}

export function registerProjectHandlers(fileWatcherService: FileWatcherService): void {
  attachSpaceFileWatcher(fileWatcherService)
  setProjectCreator(getProjectCreatorService)
  handleIpc('project:getStartupProject', () => getCurrentProjectPath())

  handleIpc('project:spaceIcon', (_event, dir: string) => findSpaceIcon(dir))

  handleIpc('project:claimHolder', (_event, projectPath: string) => claimHolder(projectPath))

  handleIpc('project:create', (_event, input: ProjectCreateInput) =>
    getProjectCreatorService().createProject(input)
  )

  onIpcMessage('project:open-confirmed', (_event, payload: ProjectOpenConfirmedPayload) => {
    getProjectCreatorService().confirmProjectOpen(payload)
  })

  // With no workspace roots (mid-switch, or every folder claimed elsewhere) the answer is unknown,
  // not false: `false` would block sends and offer `git init` for a project that may well be a
  // repo.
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

  handleIpc('space:list', () => listLiveSpaces())
  handleIpc('space:open', (_event, input: SpaceOpenInput) => openSpaceInMain(input))
  handleIpc('space:show', (_event, id: SpaceId) => showSpaceInMain(id))

  onIpcMessage('space:window-ready', () => void loadWaitingSpaces())

  handleIpc('space:takeRestoreFailures', () => takeRestoreFailures())
  handleIpc('space:hide', (_event, id?: SpaceId) => hideSpaceInMain(id))

  handleIpc('space:suspend', (_event, id: SpaceId) => endSpaceInMain(id, true))
  handleIpc('space:close', (_event, id: SpaceId) => endSpaceInMain(id, false))

  function broadcastWorkspaceChanged(): void {
    getMainWindow()?.webContents.send('workspace:changed')
  }

  handleIpc('workspace:get', () => getWorkspace())

  handleIpc('workspace:addFolder', (_event, folderPath: string) => {
    if (!workspacesEnabled()) {
      return ipcRefused(
        'workspace',
        'workspace:addFolder',
        { ok: false as const, reason: 'disabled' as const },
        'workspaces are disabled'
      )
    }
    if (isClaimedByOther(folderPath)) {
      return ipcRefused(
        'workspace',
        'workspace:addFolder',
        { ok: false as const, reason: 'claimed' as const },
        'folder is claimed by another Kleron instance',
        { folderPath }
      )
    }
    const result = addFolder(folderPath)
    if (result.ok) {
      claimProject(folderPath)

      void syncWatchers()
      persistCurrentWorkspace()
      broadcastWorkspaceChanged()
      return result
    }
    return ipcRefused(
      'workspace',
      'workspace:addFolder',
      result,
      `folder could not be added (${result.reason ?? 'refused'})`,
      { folderPath, reason: result.reason ?? null }
    )
  })

  handleIpc('workspace:removeFolder', (_event, folderId: string) => {
    const folder = getWorkspace()?.folders.find((f) => f.id === folderId)
    const result = removeFolder(folderId)
    if (!result.ok) {
      return ipcRefused(
        'workspace',
        'workspace:removeFolder',
        result,
        `folder could not be removed (${result.reason ?? 'refused'})`,
        { folderId, reason: result.reason ?? null }
      )
    }
    if (result.ok && folder) {
      releaseUnlessLive(folder.path)

      void syncWatchers()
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
      return { ok }
    }
    return ipcRefused('workspace', 'workspace:rename', { ok }, 'folder could not be renamed', {
      folderId
    })
  })

  handleIpc('workspace:renameWorkspace', (_event, name: string) => {
    const ok = renameWorkspace(name)
    if (ok) {
      persistCurrentWorkspace()
      broadcastWorkspaceChanged()
      return { ok }
    }
    return ipcRefused(
      'workspace',
      'workspace:renameWorkspace',
      { ok },
      'workspace could not be renamed'
    )
  })

  handleIpc('workspace:setActiveRepo', (_event, activeRepo: ActiveRepo) => {
    if (!setActiveRepo(activeRepo)) return

    persistCurrentWorkspace()

    broadcastWorkspaceChanged()
  })

  handleIpc('workspace:setPmRoot', (_event, folderId: string) => {
    const oldPm = getPmRoot()
    if (!setPmRoot(folderId)) {
      return ipcRefused(
        'workspace',
        'workspace:setPmRoot',
        { ok: false as const },
        'folder could not be made the PM root',
        { folderId }
      )
    }
    const newPm = getPmRoot()
    if (oldPm && newPm && !sameLocalPath(oldPm, newPm)) closeChatDatabase(oldPm)
    else if (oldPm && !newPm) closeChatDatabase(oldPm)

    void syncWatchers()
    if (newPm) {
      repointPersistedWorkspace(oldPm, newPm)
    }
    broadcastWorkspaceChanged()
    return { ok: true as const }
  })

  handleIpc('workspace:saveAs', (_event, filePath: string) => {
    if (!workspacesEnabled()) {
      return ipcRefused('workspace', 'workspace:saveAs', { ok: false }, 'workspaces are disabled', {
        filePath
      })
    }
    const ok = saveWorkspaceAs(filePath)
    if (ok) {
      broadcastWorkspaceChanged()
      return { ok }
    }
    return ipcRefused('workspace', 'workspace:saveAs', { ok }, 'workspace could not be saved', {
      filePath
    })
  })

  handleIpc('dialog:openFolder', async (_e, opts?: OpenFolderOptions) => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory', 'createDirectory'],
      title: opts?.title ?? 'Open Project Folder',
      defaultPath: opts?.defaultPath ?? dialogDefaultPath()
    })
    if (result.canceled || result.filePaths.length === 0) return null
    lastPickedFolder = result.filePaths[0]

    // Return the picked path only. `space:open` does the actual open, so the claim gate can refuse
    // an already-open project before any side effects run.
    return result.filePaths[0]
  })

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
