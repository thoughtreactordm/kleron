// Space lifecycle: opens, shows, hides, suspends and closes a live space, and brings the last
// live set back at boot.
import fs from 'fs'
import path from 'path'
import {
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
  type BuiltWorkspace
} from '../services/projectState'
import {
  persistCurrentWorkspace,
  restorableWorkspace,
  workspacesEnabled
} from '../services/workspacePersistence'
import { claimProject, releaseProject, claimHolder } from '../services/ProjectClaimRegistry'
import { getDiagnosticsLog } from '../diagnostics/mainDiagnostics'
import type { DiagLevel } from '../../shared/diagnostics'
import { hasLocalPath } from '@shared/platform'
import { errorMessage } from '../../shared/errorStrategy'
import { serializeError } from '../../shared/diagnostics'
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
import { languageServerManager } from '../services/LanguageServerManager'
import { widgetBackendManager } from '../services/widgets/WidgetBackendManager'
import type { FileWatcherService } from '../services/FileWatcherService'

let fileWatcher: FileWatcherService | null = null

export function attachSpaceFileWatcher(service: FileWatcherService): void {
  fileWatcher = service
}

export function takeRestoreFailures(): SpaceRestoreFailure[] {
  const taken = restoreFailures
  restoreFailures = []
  return taken
}

let lspSpaceId: SpaceId | null = null

let restoring = false

let restoreFailures: SpaceRestoreFailure[] = []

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
    recordSpace('error', 'space:persist-failed', 'saving live spaces failed', null, {
      error: serializeError(err)
    })
  }
}

function broadcastLiveSpaces(): void {
  persistLiveSpaces()
  broadcast('space:live-changed', listLiveSpaces())
}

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

export function syncWatchers(): void {
  fileWatcher?.start(getLiveRoots())
  for (const root of syncPmWatchers(getLivePmRoots())) {
    maybeAutoInitKanban(root)
    maybeAutoInitWiki(root)
  }
}

function pointLspAtVisible(): void {
  const id = getVisibleSpaceId()
  syncUserServerProjectRoot(id ? getPmRoot() : null)
  lspSpaceId = id
}

function spaceRoot(id: SpaceId | null | undefined): string | null {
  const entry = id ? getSpaceEntry(id) : undefined
  return entry ? localPath(entry) : null
}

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

export function releaseUnlessLive(root: string): void {
  if (!hasLocalPath(getLiveRoots(), root)) releaseProject(root)
}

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

  if (restored || (input.kind === 'workspace' && pm?.available)) persistCurrentWorkspace(workspace)

  if (input.kind === 'project') void pruneStaleBindings(input.path)
  syncWatchers()
  broadcastLiveSpaces()
  return { ok: true, spaceId: entry.id, unavailable: built.unavailable }
}

export function showSpaceInMain(id: SpaceId): SpaceLifecycleResult {
  return recordLifecycle('space:show', id, spaceRoot(id), showSpaceUnlogged(id))
}

function showSpaceUnlogged(id: SpaceId): SpaceLifecycleResult {
  if (!showSpace(id)) return { ok: false, reason: 'unknown' }

  if (lspSpaceId !== id) pointLspAtVisible()
  languageServerManager.setVisibleSpace(id)

  fileWatcher?.catchUpGitPoll()
  broadcastLiveSpaces()
  return { ok: true }
}

export function hideSpaceInMain(id?: SpaceId): SpaceLifecycleResult {
  const hidden = id ?? getVisibleSpaceId()
  const root = spaceRoot(hidden)
  if (id !== undefined && !isSpaceLive(id)) {
    return recordLifecycle('space:hide', hidden, root, { ok: false, reason: 'unknown' })
  }
  hideSpace(id)
  recordLifecycle('space:hide', hidden, root, { ok: true })

  languageServerManager.setVisibleSpace(getVisibleSpaceId())
  broadcastLiveSpaces()
  return { ok: true }
}

async function closeSpaceInMain(id: SpaceId): Promise<SpaceLifecycleResult> {
  const released = closeSpace(id, releaseProject)
  if (!released) return { ok: false, reason: 'unknown' }

  agentSessionService.stopWhere((conv) => chatDbRouter.projectFor(conv) === null)
  languageServerManager.closeSpace(id)
  widgetBackendManager.stopForSpace(id).catch((err) => {
    recordSpace('warn', 'space:close', 'could not stop widget backends', id, {
      error: serializeError(err)
    })
  })

  for (const root of released) closeChatDatabase(root)
  await getPreviewSessionManager()
    .stopDevServersOutside(getLiveRoots())
    .catch((err) => {
      recordSpace('warn', 'space:close', 'could not stop dev servers', id, {
        error: serializeError(err)
      })
    })
  syncWatchers()
  if (lspSpaceId === id) pointLspAtVisible()
  broadcastLiveSpaces()
  return { ok: true }
}

export async function endSpaceInMain(id: SpaceId, suspend: boolean): Promise<SpaceLifecycleResult> {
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

  id?: SpaceId
}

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
    const entry = getSpaceEntry(id)
    const at = entry ? localPath(entry) : null
    if (!entry || !at) continue
    if (id === saved.visible) visible = targets.length
    targets.push({ kind: entry.kind, path: at, name: entry.name, id })
  }
  return { targets, visible }
}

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
        recordSpace(
          'error',
          'space:restore',
          'reopening a space at launch failed',
          target.id,
          {
            error: serializeError(err)
          },
          target.path
        )
        fail('unavailable', undefined, errorMessage(err))
      }
    })
    if (shown) showSpaceInMain(shown)
  } finally {
    restoring = false
  }
  persistLiveSpaces()
}
