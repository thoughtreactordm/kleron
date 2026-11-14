// =============================================================================
// Project IPC — the space lifecycle (space:open / show / hide / suspend / close,
// WS35-9), the project:setPath and workspace:open switches built on it, the
// workspace:* folder mutations and the folder/workspace dialogs.
// Owns the side-effects (claims, file-watcher start/stop, chat-db close,
// dev-server teardown) of opening and ending live spaces. Their bookkeeping
// lives in services/projectState.
// =============================================================================

import { app, ipcMain, dialog } from 'electron'
import { findSpaceIcon } from '../services/spaceIcon'
import fs from 'fs'
import path from 'path'
import {
  getCurrentProjectPath,
  getWorkspace,
  getWorkspaceRoots,
  getLiveRoots,
  getPmRoot,
  getVisibleSpaceId,
  isPmRootAvailable,
  isSpaceLive,
  listLiveSpaces,
  openSpace,
  showSpace,
  hideSpace,
  closeSpace,
  buildSingleFolderWorkspace,
  buildRestoredWorkspace,
  loadWorkspaceFile,
  addFolder,
  removeFolder,
  renameFolder,
  renameWorkspace,
  setActiveRepo,
  setPmRoot,
  saveWorkspaceAs,
  assertWithinWorkspace,
  type BuiltWorkspace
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
import type {
  SpaceId,
  SpaceLifecycleResult,
  SpaceOpenInput,
  SpaceOpenResult
} from '../../shared/spaces'
import { findSpaceId, recordSpaceOpen } from './spaceHandlers'
import { broadcast } from '../services/windowBroadcast'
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

// ── Space lifecycle (WS35-9, spec-hub P2) ───────────────────────────────────

let fileWatcher: FileWatcherService | null = null

/**
 * The live space the window-wide watchers (files, kanban, workstreams, wiki,
 * prose) and the project's user language servers serve. They follow the
 * visible space until WS35-10 runs them per space. Hiding leaves them on the
 * hidden space, since hide tears nothing down (H2).
 */
let watchedSpaceId: SpaceId | null = null

function broadcastLiveSpaces(): void {
  broadcast('space:live-changed', listLiveSpaces())
}

/** Throws when `p` can't be a project folder. */
function validateProjectPath(p: string): void {
  let resolved: string
  try {
    resolved = fs.realpathSync(path.resolve(p))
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
  if (fs.readdirSync(resolved).length > 50_000) {
    throw new Error('Directory has too many entries (limit: 50,000)')
  }
}

/** Point the window-wide watchers at the visible space, or stop them when none is. */
function pointWatchersAtVisible(): void {
  const id = getVisibleSpaceId()
  const pm = id ? getPmRoot() : null
  syncUserServerProjectRoot(pm)
  if (!id) {
    fileWatcher?.stop()
    kanbanWatcher.stop()
    workstreamWatcher.stop()
    wikiWatcher.stop()
    proseConfigService.stop()
    watchedSpaceId = null
    return
  }
  // Every available root gets a file watcher; the PM watchers stay on the PM
  // root alone (WS19-10), and only when this window owns it.
  fileWatcher?.start(getWorkspaceRoots())
  if (pm && isPmRootAvailable()) {
    kanbanWatcher.start(pm)
    workstreamWatcher.start(pm)
    wikiWatcher.start(pm)
    proseConfigService.start(pm)
    maybeAutoInitKanban()
    maybeAutoInitWiki()
  } else {
    kanbanWatcher.stop()
    workstreamWatcher.stop()
    wikiWatcher.stop()
    proseConfigService.stop()
  }
  watchedSpaceId = id
}

/** Release a claim unless another live space still holds that folder. */
function releaseUnlessLive(root: string): void {
  if (!getLiveRoots().includes(root)) releaseProject(root)
}

/**
 * Open a space in main: claim its folders (H28), build its workspace and add
 * its context, without making it visible. A space that is already live is
 * returned as is. A project folder restores its persisted multi-folder
 * workspace when one exists (WS19-16). Throws for a path that can't be a
 * project folder.
 */
export function openSpaceInMain(input: SpaceOpenInput): SpaceOpenResult {
  const location = { type: 'local' as const, path: input.path }
  const known = findSpaceId({ kind: input.kind, location })
  if (known && isSpaceLive(known)) return { ok: true, spaceId: known, unavailable: [] }

  let built: BuiltWorkspace
  let restored = false
  if (input.kind === 'project') {
    validateProjectPath(input.path)
    // Claim the PM root before building, so a refusal leaves nothing behind.
    if (!claimProject(input.path)) {
      return { ok: false, reason: 'claimed', unavailable: [input.path] }
    }
    const persisted = restorableWorkspace(input.path)
    restored = !!persisted
    built = persisted
      ? buildRestoredWorkspace(input.path, persisted, claimProject)
      : { workspace: buildSingleFolderWorkspace(input.path), unavailable: [] }
    if (!built.workspace) releaseUnlessLive(input.path)
  } else {
    if (!workspacesEnabled()) return { ok: false, reason: 'unavailable', unavailable: [] }
    // Contested folders come back `available: false` and the workspace still opens.
    built = loadWorkspaceFile(input.path, claimProject)
  }
  const workspace = built.workspace
  if (!workspace) return { ok: false, reason: 'unavailable', unavailable: built.unavailable }

  const entry = recordSpaceOpen({
    kind: input.kind,
    name: input.name ?? (input.kind === 'workspace' ? workspace.name : path.basename(input.path)),
    location
  })
  openSpace(entry.id, input.kind, workspace)
  const pm = workspace.folders.find((f) => f.id === workspace.pmRootId)
  // Prune folders that went missing or contested since the snapshot, and keep
  // an opened workspace file across a reboot too (WS19-16).
  if (restored || (input.kind === 'workspace' && pm?.available)) persistCurrentWorkspace(workspace)
  // Drop bindings whose worktree no longer exists in the opened project.
  if (input.kind === 'project') void pruneStaleBindings(input.path)
  broadcastLiveSpaces()
  return { ok: true, spaceId: entry.id, unavailable: built.unavailable }
}

/** Make a live space the visible one. Nothing else of any space changes (H2). */
export function showSpaceInMain(id: SpaceId): SpaceLifecycleResult {
  if (!showSpace(id)) return { ok: false, reason: 'unknown' }
  if (watchedSpaceId !== id) pointWatchersAtVisible()
  broadcastLiveSpaces()
  return { ok: true }
}

/** Leave the visible space for the Hub. Tears nothing down and keeps every claim (H2, H28). */
function hideSpaceInMain(id?: SpaceId): SpaceLifecycleResult {
  if (id !== undefined && !isSpaceLive(id)) return { ok: false, reason: 'unknown' }
  hideSpace(id)
  broadcastLiveSpaces()
  return { ok: true }
}

/**
 * End a live space: release its claims (H28), close its chat DBs and stop its
 * dev servers. What else Suspend and Close stop (agents, terminals, language
 * servers, H24) lands with their own card.
 */
async function closeSpaceInMain(id: SpaceId): Promise<SpaceLifecycleResult> {
  const released = closeSpace(id, releaseProject)
  if (!released) return { ok: false, reason: 'unknown' }
  // A conversation pinned to any of its roots may have opened that chat.db.
  for (const root of released) closeChatDatabase(root)
  await getPreviewSessionManager()
    .stopDevServersOutside(getLiveRoots())
    .catch(() => {})
  if (watchedSpaceId === id) pointWatchersAtVisible()
  broadcastLiveSpaces()
  return { ok: true }
}

export function registerProjectHandlers(fileWatcherService: FileWatcherService): void {
  fileWatcher = fileWatcherService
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

  // ── Space lifecycle IPC (WS35-9) ─────────────────────────────────────────
  // The calls the per-space renderer (WS35-11), Suspend and Close build on.
  ipcMain.handle('space:list', () => listLiveSpaces())
  ipcMain.handle('space:open', (_event, input: SpaceOpenInput) => openSpaceInMain(input))
  ipcMain.handle('space:show', (_event, id: SpaceId) => showSpaceInMain(id))
  ipcMain.handle('space:hide', (_event, id?: SpaceId) => hideSpaceInMain(id))
  // Suspend and Close end a space the same way in main for now. What tells
  // them apart (the dimmed tile, H24) lives in the renderer and its own card.
  ipcMain.handle('space:suspend', (_event, id: SpaceId) => closeSpaceInMain(id))
  ipcMain.handle('space:close', (_event, id: SpaceId) => closeSpaceInMain(id))

  // The renderer's switch, until WS35-11 keeps per-space store state: open the
  // target, then close the outgoing space and show the target, so a refused
  // claim leaves the current space intact. A null path closes the visible
  // space. Reopening the visible space is a no-op.
  ipcMain.handle('project:setPath', async (_event, pathOrNull: string | null) => {
    const outgoing = getVisibleSpaceId()
    if (!pathOrNull) {
      if (outgoing) await closeSpaceInMain(outgoing)
      return { ok: true as const }
    }
    if (outgoing && getCurrentProjectPath() === pathOrNull) return { ok: true as const }
    const opened = openSpaceInMain({ kind: 'project', path: pathOrNull })
    if (!opened.ok) return { ok: false as const, reason: 'claimed' as const }
    if (outgoing && outgoing !== opened.spaceId) await closeSpaceInMain(outgoing)
    showSpaceInMain(opened.spaceId)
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
      releaseUnlessLive(folder.path)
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

  // A workspace file's switch, like project:setPath: open, then close the
  // outgoing space and show this one. Claims the outgoing space shares with
  // the file's folders stay held (closeSpace releases only what no live space
  // holds).
  ipcMain.handle('workspace:open', async (_event, filePath: string) => {
    if (!workspacesEnabled()) return { ok: false, unavailable: [] }
    const outgoing = getVisibleSpaceId()
    const opened = openSpaceInMain({ kind: 'workspace', path: filePath })
    if (!opened.ok) return { ok: false, unavailable: opened.unavailable }
    if (outgoing && outgoing !== opened.spaceId) await closeSpaceInMain(outgoing)
    showSpaceInMain(opened.spaceId)
    broadcastWorkspaceChanged()
    return { ok: true, unavailable: opened.unavailable }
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
