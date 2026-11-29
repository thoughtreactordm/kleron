// =============================================================================
// Project IPC — the space lifecycle (space:open / show / hide / suspend / close,
// WS35-9; the renderer drives it per space since WS35-11), the workspace:*
// folder mutations and the folder/workspace dialogs.
// Owns the side-effects (claims, the file and PM watchers, chat-db close,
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
  getLivePmRoots,
  getVisibleSpaceId,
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
  claimHolder,
  isClaimedByOther,
  listClaimedByOthers
} from '../services/ProjectClaimRegistry'
import { getMainWindow } from '../window/WindowManager'
import { getDiagnosticsLog } from '../diagnostics/mainDiagnostics'
import type { DiagLevel } from '../../shared/diagnostics'
import { errorMessage } from '../../shared/errorStrategy'
import { WORKSPACE_FILE_NAME, type ActiveRepo } from '../../shared/workspace'
import {
  localPath,
  type ClaimHolder,
  type PersistedLiveSpaces,
  type SpaceId,
  type SpaceKind,
  type SpaceLifecycleResult,
  type SpaceOpenInput,
  type SpaceOpenResult,
  type SpaceRestoreFailure
} from '../../shared/spaces'
import {
  findSpaceId,
  getSpaceEntry,
  isSpaceSuspended,
  recordSpaceOpen,
  saveLiveSpaces,
  savedLiveSpaces,
  setSpaceSuspended
} from './spaceHandlers'
import { agentSessionService } from '../services/AgentSessionService'
import { chatDbRouter } from '../services/chatDbRouting'
import { broadcast } from '../services/windowBroadcast'
import { getPreviewSessionManager } from '../preview/PreviewSessionManager'
import { closeChatDatabase } from '../services/ChatDatabase'
import { syncPmWatchers } from '../services/pmWatchers'
import { maybeAutoInitKanban } from './kanbanHandlers'
import { maybeAutoInitWiki } from './wikiHandlers'
import { pruneStaleBindings } from '../services/TaskWorktreeService'
import { syncUserServerProjectRoot } from './lspHandlers'
import { languageServerManager } from '../services/LanguageServerService'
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
 * The live space the project's user language servers serve. They follow the
 * visible space (H23). Hiding leaves them on the hidden space, since hide
 * tears nothing down (H2). The servers themselves follow it through
 * `languageServerManager.setVisibleSpace` (WS35-14): a hidden space keeps them
 * for a grace period, then gives them up.
 */
let lspSpaceId: SpaceId | null = null

/** Set while boot restores the last live set, so the half-restored set isn't saved over it. */
let restoring = false

/** Spaces the boot restore couldn't bring back, until the renderer takes them for its notice. */
let restoreFailures: SpaceRestoreFailure[] = []

/** Save the live set for the next launch (H26). Every lifecycle change ends here. */
function persistLiveSpaces(): void {
  if (restoring) return
  const spaces = listLiveSpaces()
  const persisted: PersistedLiveSpaces = {
    ids: spaces.map((s) => s.id),
    visible: getVisibleSpaceId()
  }
  try {
    saveLiveSpaces(persisted)
  } catch (err) {
    console.error('[spaces] saving the live spaces for the next launch failed:', err)
  }
}

function broadcastLiveSpaces(): void {
  persistLiveSpaces()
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

/**
 * Watch every live space's folders and PM roots, visible or not (WS35-10, H2).
 * The PM watchers run only on PM roots this window owns (WS19-10). A root that
 * starts watching gets its board and vault auto-initialized.
 */
function syncWatchers(): void {
  fileWatcher?.start(getLiveRoots())
  for (const root of syncPmWatchers(getLivePmRoots())) {
    maybeAutoInitKanban(root)
    maybeAutoInitWiki(root)
  }
}

/** Point the user language servers at the visible space, or stop them when none is. */
function pointLspAtVisible(): void {
  const id = getVisibleSpaceId()
  syncUserServerProjectRoot(id ? getPmRoot() : null)
  lspSpaceId = id
}

/** A space's folder on this machine, for its diagnostics lines. */
function spaceRoot(id: SpaceId | null | undefined): string | null {
  const entry = id ? getSpaceEntry(id) : undefined
  return entry ? localPath(entry) : null
}

/**
 * One `diagnostics.jsonl` line for a space lifecycle step (WS26-6), so QA can
 * follow opens, switches and closes from the log alone.
 */
function recordSpace(
  level: DiagLevel,
  tag: string,
  msg: string,
  id: SpaceId | null | undefined,
  data: Record<string, unknown> = {},
  root: string | null = spaceRoot(id)
): void {
  getDiagnosticsLog().record({
    src: 'main',
    level,
    tag,
    msg,
    data: { spaceId: id ?? null, root, ...data }
  })
}

/** Record a show / hide / suspend / close outcome. */
function recordLifecycle(
  tag: string,
  id: SpaceId | null | undefined,
  root: string | null,
  result: SpaceLifecycleResult
): SpaceLifecycleResult {
  if (result.ok) recordSpace('info', tag, 'ok', id, {}, root)
  else recordSpace('warn', tag, `refused: ${result.reason}`, id, { reason: result.reason }, root)
  return result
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
  const data = { kind: input.kind }
  let result: SpaceOpenResult
  try {
    result = openSpaceUnlogged(input)
  } catch (err) {
    recordSpace('warn', 'space:open', `failed: ${errorMessage(err)}`, null, data, input.path)
    throw err
  }
  if (result.ok) {
    const opened = { ...data, unavailable: result.unavailable }
    recordSpace('info', 'space:open', 'ok', result.spaceId, opened, input.path)
  } else {
    const refused = { ...data, reason: result.reason, unavailable: result.unavailable }
    const detail = result.holder ? { ...refused, holder: result.holder } : refused
    recordSpace('warn', 'space:open', `refused: ${result.reason}`, null, detail, input.path)
  }
  return result
}

function openSpaceUnlogged(input: SpaceOpenInput): SpaceOpenResult {
  const location = { type: 'local' as const, path: input.path }
  const known = findSpaceId({ kind: input.kind, location })
  if (known && isSpaceLive(known)) return { ok: true, spaceId: known, unavailable: [] }

  let built: BuiltWorkspace
  let restored = false
  if (input.kind === 'project') {
    validateProjectPath(input.path)
    // Claim the PM root before building, so a refusal leaves nothing behind.
    if (!claimProject(input.path)) {
      const holder = claimHolder(input.path) ?? undefined
      return { ok: false, reason: 'claimed', unavailable: [input.path], holder }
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
  syncWatchers()
  broadcastLiveSpaces()
  return { ok: true, spaceId: entry.id, unavailable: built.unavailable }
}

/** Make a live space the visible one. Nothing else of any space changes (H2). */
export function showSpaceInMain(id: SpaceId): SpaceLifecycleResult {
  return recordLifecycle('space:show', id, spaceRoot(id), showSpaceUnlogged(id))
}

function showSpaceUnlogged(id: SpaceId): SpaceLifecycleResult {
  if (!showSpace(id)) return { ok: false, reason: 'unknown' }
  // The registry is rescoped first, so a released space reattaches against its
  // own project's lsp.json.
  if (lspSpaceId !== id) pointLspAtVisible()
  languageServerManager.setVisibleSpace(id)
  broadcastLiveSpaces()
  return { ok: true }
}

/** Leave the visible space for the Hub. Tears nothing down and keeps every claim (H2, H28). */
function hideSpaceInMain(id?: SpaceId): SpaceLifecycleResult {
  // No id hides the visible space, so name it before it stops being visible.
  const hidden = id ?? getVisibleSpaceId()
  const root = spaceRoot(hidden)
  if (id !== undefined && !isSpaceLive(id)) {
    return recordLifecycle('space:hide', hidden, root, { ok: false, reason: 'unknown' })
  }
  hideSpace(id)
  recordLifecycle('space:hide', hidden, root, { ok: true })
  // Starts the hidden space's grace period. A Hub peek shorter than it keeps tsserver.
  languageServerManager.setVisibleSpace(getVisibleSpaceId())
  broadcastLiveSpaces()
  return { ok: true }
}

/**
 * End a live space (H24): release its claims (H28), end its chats' agent
 * sessions and their delegates, close its chat DBs, and stop its dev servers
 * and the language servers only it used. Its watchers stop with the resync.
 * The renderer kills its terminals and drops its state (WS35-15).
 */
async function closeSpaceInMain(id: SpaceId): Promise<SpaceLifecycleResult> {
  const released = closeSpace(id, releaseProject)
  if (!released) return { ok: false, reason: 'unknown' }
  // A chat whose db no live space owns any more was this space's (a chat in a
  // folder another live space shares keeps its db, so it keeps running). Before
  // the dbs close, though the router drops a late write either way.
  agentSessionService.stopWhere((conv) => chatDbRouter.projectFor(conv) === null)
  languageServerManager.closeSpace(id)
  // A conversation pinned to any of its roots may have opened that chat.db.
  for (const root of released) closeChatDatabase(root)
  await getPreviewSessionManager()
    .stopDevServersOutside(getLiveRoots())
    .catch((err) => {
      console.warn('[space:close] could not stop dev servers', { spaceId: id }, err)
    })
  syncWatchers()
  if (lspSpaceId === id) pointLspAtVisible()
  broadcastLiveSpaces()
  return { ok: true }
}

/**
 * Suspend or Close a space (H24). Both end it the same way in main. Suspend
 * then parks its registry entry, which keeps its tile in the strip, and Close
 * clears that, which drops it to Inactive. Closing a parked space that is no
 * longer live just clears it.
 */
async function endSpaceInMain(id: SpaceId, suspend: boolean): Promise<SpaceLifecycleResult> {
  const tag = suspend ? 'space:suspend' : 'space:close'
  const root = spaceRoot(id)
  try {
    return recordLifecycle(tag, id, root, await endSpaceUnlogged(id, suspend))
  } catch (err) {
    recordSpace('warn', tag, `failed: ${errorMessage(err)}`, id, {}, root)
    throw err
  }
}

async function endSpaceUnlogged(id: SpaceId, suspend: boolean): Promise<SpaceLifecycleResult> {
  const ended = await closeSpaceInMain(id)
  if (ended.ok) {
    setSpaceSuspended(id, suspend)
    return ended
  }
  if (suspend || !isSpaceSuspended(id)) return ended
  setSpaceSuspended(id, false)
  return { ok: true }
}

interface RestoreTarget {
  kind: SpaceKind
  path: string
  name: string
  /** The saved registry id; absent for the legacy `activeProject` target. */
  id?: SpaceId
}

/**
 * The spaces to bring back and the index of the visible one (-1 for none): the
 * saved live set, or, before any build saved one, the legacy `activeProject`.
 */
function restoreTargets(
  saved: PersistedLiveSpaces | null,
  activeProject: string | null
): { targets: RestoreTarget[]; visible: number } {
  if (!saved) {
    if (!activeProject) return { targets: [], visible: 0 }
    const target = {
      kind: 'project' as const,
      path: activeProject,
      name: path.basename(activeProject)
    }
    return { targets: [target], visible: 0 }
  }
  const targets: RestoreTarget[] = []
  let visible = -1
  for (const id of saved.ids) {
    // A space removed from the registry, or one not on this machine, has no folder to reopen.
    const entry = getSpaceEntry(id)
    const at = entry ? localPath(entry) : null
    if (!entry || !at) continue
    if (id === saved.visible) visible = targets.length
    targets.push({ kind: entry.kind, path: at, name: entry.name, id })
  }
  return { targets, visible }
}

/**
 * Bring back the spaces that were live at the last quit (H26), each with its
 * context, watchers, chat DB routing and claim, and show the one that was
 * visible. Language servers start for that one only; the renderer mounts its
 * grid alone, and the others mount on first visit. A space that can't come
 * back drops to Inactive and is kept for the renderer's one notice. With
 * `reopen` off nothing comes back, and the empty live set is saved.
 */
export function restoreLiveSpacesInMain(reopen: boolean): void {
  const { saved, activeProject } = savedLiveSpaces()
  const { targets, visible } = reopen
    ? restoreTargets(saved, activeProject)
    : { targets: [], visible: -1 }
  restoring = true
  let shown: SpaceId | null = null
  try {
    targets.forEach((target, i) => {
      const fail = (
        reason: SpaceRestoreFailure['reason'],
        holder?: ClaimHolder,
        error?: string
      ): void => {
        restoreFailures.push(
          holder ? { name: target.name, reason, holder } : { name: target.name, reason }
        )
        const detail = { name: target.name, reason, ...(holder ? { holder } : {}) }
        const msg = `not restored: ${reason}${error ? ` (${error})` : ''}`
        recordSpace('warn', 'space:restore', msg, target.id, detail, target.path)
      }
      if (!fs.existsSync(target.path)) return fail('missing')
      try {
        const opened = openSpaceInMain(target)
        if (!opened.ok) return fail(opened.reason, opened.holder)
        if (i === visible) shown = opened.spaceId
        const restored = { name: target.name, visible: i === visible }
        recordSpace('info', 'space:restore', 'restored', opened.spaceId, restored, target.path)
      } catch (err) {
        console.error('[spaces] reopening a space at launch failed:', target.path, err)
        fail('unavailable', undefined, errorMessage(err))
      }
    })
    if (shown) showSpaceInMain(shown)
  } finally {
    restoring = false
  }
  persistLiveSpaces()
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
  // The live other instance holding a project, or null (H28): a refusal names it.
  ipcMain.handle('project:claimHolder', (_event, projectPath: string) => claimHolder(projectPath))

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
  // The renderer opens and shows spaces through these, and a switch between
  // live spaces is a show (WS35-11). Suspend and Close build on them.
  ipcMain.handle('space:list', () => listLiveSpaces())
  ipcMain.handle('space:open', (_event, input: SpaceOpenInput) => openSpaceInMain(input))
  ipcMain.handle('space:show', (_event, id: SpaceId) => showSpaceInMain(id))
  // Once: the main window's boot reads it for its one notice (H26), and a reload doesn't repeat it.
  ipcMain.handle('space:takeRestoreFailures', () => {
    const taken = restoreFailures
    restoreFailures = []
    return taken
  })
  ipcMain.handle('space:hide', (_event, id?: SpaceId) => hideSpaceInMain(id))
  // Suspend and Close end a space the same way. Only the registry's
  // `suspended` flag (the dimmed tile, H24) tells them apart.
  ipcMain.handle('space:suspend', (_event, id: SpaceId) => endSpaceInMain(id, true))
  ipcMain.handle('space:close', (_event, id: SpaceId) => endSpaceInMain(id, false))

  // ── Workspace registry (WS19-8) ──────────────────────────────────────────
  // The renderer reads the active workspace and drives multi-folder changes
  // through these. A single-folder open goes through space:open above, which
  // builds an implicit one-folder workspace.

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
      // Reconcile watchers: just the one new root starts, leaving the existing
      // folders' watchers untouched (WS19-10).
      syncWatchers()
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
      // Reconcile watchers: only the removed root's watcher stops (WS19-10),
      // unless another live space still owns that folder.
      syncWatchers()
      void getPreviewSessionManager().stopDevServersOutside(getLiveRoots())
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

  ipcMain.handle('workspace:saveAs', (_event, filePath: string) => {
    if (!workspacesEnabled()) return { ok: false }
    const ok = saveWorkspaceAs(filePath)
    if (ok) broadcastWorkspaceChanged()
    return { ok }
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
    // chat-db scope — is committed through `space:open` when the renderer
    // calls `openProject`, so the claim gate can refuse an already-open project
    // before any side-effects run.
    return result.filePaths[0]
  })

  // Workspace-file save/open dialogs (WS19-16). The dialog just returns a path;
  // the actual serialize/load runs through workspace:saveAs / space:open, so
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
