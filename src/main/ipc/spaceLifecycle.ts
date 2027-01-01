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
  spacesOwningRoot,
  spacesWithPmRoot,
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
import { protectBoard, syncPmWatchers } from '../services/pmWatchers'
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

// Boot registers every space at once, but each one costs the main process about 0.1 s of watchers
// and git calls. So only the visible space starts its watchers before the window is up. The others
// wait in `waitingSpaces`, and the git work that isn't needed to draw waits in `afterWindow`.
/** Loads the rest anyway when the window never reports in (a broken or hidden window). */
const WINDOW_READY_FALLBACK_MS = 10_000
/** A stuck git call in one space must not hold up the next one. */
const SPACE_LOAD_CAP_MS = 2_000
const SPACE_LOAD_GAP_MS = 50

const waitingSpaces = new Set<SpaceId>()
let booting = false
let afterWindow: (() => Promise<unknown>)[] = []
let windowReadyFallback: ReturnType<typeof setTimeout> | null = null
let resolveSpacesLoaded: () => void = () => {}
const spacesLoadedPromise = new Promise<void>((resolve) => (resolveSpacesLoaded = resolve))

/** Resolves once every space brought back at boot is fully loaded. */
export function spacesLoaded(): Promise<void> {
  return spacesLoadedPromise
}

function onceWindowReady(task: () => Promise<unknown>): Promise<unknown> {
  if (!booting) return task()
  afterWindow.push(task)
  return Promise.resolve()
}

/** Auto-init comes after the heal, or it would write an empty board over a wiped one. */
async function settlePmRoot(root: string): Promise<void> {
  await protectBoard(root)
  maybeAutoInitKanban(root)
  maybeAutoInitWiki(root)
}

/** Watch every live root except those only waiting spaces own. Resolves once new ones settle. */
export function syncWatchers(): Promise<unknown> {
  const loaded = (ids: SpaceId[]): boolean => ids.some((id) => !waitingSpaces.has(id))
  fileWatcher?.start(getLiveRoots().filter((root) => loaded(spacesOwningRoot(root).spaceIds)))
  const started = syncPmWatchers(
    getLivePmRoots().filter((root) => loaded(spacesWithPmRoot(root).spaceIds))
  )
  return Promise.all(started.map((root) => onceWindowReady(() => settlePmRoot(root))))
}

function loadSpace(id: SpaceId): Promise<unknown> {
  if (!waitingSpaces.delete(id)) return Promise.resolve()
  const root = getSpaceEntry(id)?.kind === 'project' ? spaceRoot(id) : null
  return Promise.all([
    syncWatchers(),
    root ? onceWindowReady(async () => pruneStaleBindings(root)) : null
  ])
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** The window is up: load what boot left waiting, one space at a time. */
export async function loadWaitingSpaces(): Promise<void> {
  if (!booting) return
  booting = false
  if (windowReadyFallback) clearTimeout(windowReadyFallback)
  windowReadyFallback = null
  const startedAt = Date.now()
  const tasks = afterWindow
  afterWindow = []
  const load = async (id: SpaceId | null, work: () => Promise<unknown>): Promise<void> => {
    try {
      await Promise.race([work(), pause(SPACE_LOAD_CAP_MS)])
    } catch (err) {
      recordSpace('warn', 'space:load', 'loading a space after the window failed', id, {
        error: serializeError(err)
      })
    }
  }
  await load(getVisibleSpaceId(), () => Promise.all(tasks.map((task) => task())))
  const count = waitingSpaces.size
  for (;;) {
    const [next] = waitingSpaces
    if (!next) break
    await pause(SPACE_LOAD_GAP_MS)
    await load(next, () => loadSpace(next))
  }
  recordSpace('info', 'space:load', 'every space is loaded', null, {
    count,
    ms: Date.now() - startedAt
  })
  resolveSpacesLoaded()
}

/** Quit: start nothing more. */
export function dropWaitingSpaces(): void {
  booting = false
  if (windowReadyFallback) clearTimeout(windowReadyFallback)
  windowReadyFallback = null
  waitingSpaces.clear()
  afterWindow = []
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

  waitingSpaces.add(entry.id)
  if (!restoring) void loadSpace(entry.id)
  broadcastLiveSpaces()
  return { ok: true, spaceId: entry.id, unavailable: built.unavailable }
}

export function showSpaceInMain(id: SpaceId): SpaceLifecycleResult {
  return recordLifecycle('space:show', id, spaceRoot(id), showSpaceUnlogged(id))
}

function showSpaceUnlogged(id: SpaceId): SpaceLifecycleResult {
  if (!showSpace(id)) return { ok: false, reason: 'unknown' }
  void loadSpace(id)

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
  waitingSpaces.delete(id)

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
  void syncWatchers()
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
  booting = true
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
    windowReadyFallback = setTimeout(() => void loadWaitingSpaces(), WINDOW_READY_FALLBACK_MS)
  }
  persistLiveSpaces()
}
