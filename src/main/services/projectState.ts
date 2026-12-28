// The live spaces and their workspaces: one context per live space, plus a pointer to the
// visible one.
import { serializeError } from '@shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'
import path from 'path'
import { AsyncLocalStorage } from 'async_hooks'
import { foldPathCase, hasLocalPath, sameLocalPath, uniqueLocalPaths } from '@shared/platform'
import {
  isRealPathWithinRoot,
  isWithinProjectRoot,
  realpathOrAncestor
} from '../util/pathConfinement'
import { isIsolationWorktree } from '../util/resolveCwd'
import fs from 'fs'
import { ulid } from 'ulid'
import {
  UNTITLED_WORKSPACE_NAME,
  type ActiveRepo,
  type AddFolderResult,
  type PersistedWorkspace,
  type RemoveFolderResult,
  type Workspace,
  type WorkspaceFile,
  type WorkspaceFolder
} from '../../shared/workspace'
import type { LiveSpace, SpaceId, SpaceKind, SpaceTag } from '../../shared/spaces'

interface SpaceContext {
  id: SpaceId
  kind: SpaceKind
  workspace: Workspace
}

const spaces = new Map<SpaceId, SpaceContext>()
let visibleId: SpaceId | null = null

/**
 * The space one call stack resolves against, so a remote request need not move
 * the desktop's visible pointer. Never store it where it outlives the call:
 * `AsyncLocalStorage` follows async resources into callbacks serving the desk.
 */
const requestSpace = new AsyncLocalStorage<SpaceId>()

/** Resolve the accessors against `spaceId` for `fn`; nested calls take the innermost. */
export function runInSpace<T>(spaceId: SpaceId, fn: () => T): T {
  return requestSpace.run(spaceId, fn)
}

/** The space in force: a request's, else the visible one. */
function resolvedSpaceId(): SpaceId | null {
  return requestSpace.getStore() ?? visibleId
}

export type ClaimFn = (folderPath: string) => boolean

export interface BuiltWorkspace {
  workspace: Workspace | null
  unavailable: string[]
}

export function getWorkspace(): Workspace | null {
  const id = resolvedSpaceId()
  return id ? (spaces.get(id)?.workspace ?? null) : null
}

function folderById(id: string): WorkspaceFolder | undefined {
  return getWorkspace()?.folders.find((f) => f.id === id)
}

function ownedRoots(ws: Workspace): string[] {
  const roots = ws.folders.filter((f) => f.available).map((f) => f.path)
  if (ws.activeRepo.kind === 'worktree') roots.push(ws.activeRepo.path)
  return roots
}

function pmRootOf(ws: Workspace): string | null {
  return ws.folders.find((f) => f.id === ws.pmRootId)?.path ?? null
}

function hasPmRoot(ws: Workspace, pmRoot: string): boolean {
  const pm = pmRootOf(ws)
  return pm !== null && sameLocalPath(pm, pmRoot)
}

export function getPmRoot(): string | null {
  const ws = getWorkspace()
  return ws ? pmRootOf(ws) : null
}

export function getActiveRepoPath(): string | null {
  const ws = getWorkspace()
  if (!ws) return null
  const { activeRepo } = ws
  if (activeRepo.kind === 'worktree') return activeRepo.path
  return folderById(activeRepo.folderId)?.path ?? null
}

export function getWorkspaceRoots(): string[] {
  const ws = getWorkspace()
  return ws ? ownedRoots(ws) : []
}

export function isPmRootAvailable(): boolean {
  return folderById(getWorkspace()?.pmRootId ?? '')?.available ?? false
}

export function getCurrentProjectPath(): string | null {
  return getPmRoot()
}

/**
 * Opus ignores lone MCP tool descriptions and assumes a single root, so `kleron_workspace_info`
 * alone never gets called. This names the folders up front and points at the tool.
 */
export function getWorkspaceSteer(ws: Workspace | null = getWorkspace()): string | null {
  if (!ws || ws.folders.length <= 1) return null
  const { activeRepo } = ws
  const lines = ws.folders.map((f) => {
    const roles: string[] = []
    if (f.id === ws.pmRootId) roles.push('PM root')
    if (activeRepo.kind === 'folder' && f.id === activeRepo.folderId) roles.push('active repo')
    if (!f.available) roles.push('unavailable')
    return `- ${f.name}${roles.length ? ` (${roles.join(', ')})` : ''}: ${f.path}`
  })
  return (
    `This Kleron workspace spans ${ws.folders.length} folders — they are separate roots ` +
    `on disk, so do not assume a single directory:\n${lines.join('\n')}\n` +
    'Use absolute paths for files outside your working directory. Call the ' +
    "kleron_workspace_info tool for each folder's git branch, dirty state, and worktrees before " +
    'reading or editing files that may live outside the active repo.'
  )
}

/** The workspace of the live space owning `root`, preferring the visible space. */
export function workspaceOfLiveRoot(root: string): Workspace | null {
  const ordered = [...spaces.values()].sort(
    (a, b) => Number(b.id === visibleId) - Number(a.id === visibleId)
  )
  return ordered.find((ctx) => hasLocalPath(ownedRoots(ctx.workspace), root))?.workspace ?? null
}

/**
 * The other available folders of the workspace an interactive session in `cwd` belongs to.
 * Empty for bound sessions (`projectRoot`) and isolation worktrees, which stay in their checkout.
 */
export function getAdditionalWorkspaceDirs(opts: { cwd: string; projectRoot?: string }): string[] {
  if (opts.projectRoot || !opts.cwd || isIsolationWorktree(opts.cwd)) return []
  const folders = workspaceOfLiveRoot(opts.cwd)?.folders ?? []
  return uniqueLocalPaths(
    folders.filter((f) => f.available && !sameLocalPath(f.path, opts.cwd)).map((f) => f.path)
  )
}

export function getLiveRoots(): string[] {
  return uniqueLocalPaths([...spaces.values()].flatMap((ctx) => ownedRoots(ctx.workspace)))
}

export function pmRootOfLiveRoot(root: string): string | null {
  const ws = workspaceOfLiveRoot(root)
  return ws ? pmRootOf(ws) : null
}

export function getVisibleSpaceId(): SpaceId | null {
  return visibleId
}

export function isSpaceLive(id: SpaceId): boolean {
  return spaces.has(id)
}

export function getSpaceWorkspace(id: SpaceId): Workspace | null {
  return spaces.get(id)?.workspace ?? null
}

export function getSpacePmRoot(id: SpaceId): string | null {
  const ctx = spaces.get(id)
  return ctx ? pmRootOf(ctx.workspace) : null
}

/** A live space's owned roots: available folders plus its active worktree, empty when not live. */
export function getSpaceRoots(id: SpaceId): string[] {
  const ctx = spaces.get(id)
  return ctx ? ownedRoots(ctx.workspace) : []
}

export function spaceIdForPmRoot(pmRoot: string): SpaceId | null {
  for (const ctx of spaces.values()) if (hasPmRoot(ctx.workspace, pmRoot)) return ctx.id
  return null
}

export function getLivePmRoots(): string[] {
  const roots: string[] = []
  for (const { workspace } of spaces.values()) {
    const pm = workspace.folders.find((f) => f.id === workspace.pmRootId)
    if (pm?.available) roots.push(pm.path)
  }
  return uniqueLocalPaths(roots)
}

export function workspaceForPmRoot(pmRoot: string): Workspace | null {
  const visible = getWorkspace()
  if (visible && hasPmRoot(visible, pmRoot)) return visible
  for (const ctx of spaces.values()) if (hasPmRoot(ctx.workspace, pmRoot)) return ctx.workspace
  return null
}

export function spacesOwningRoot(root: string): SpaceTag {
  const spaceIds: SpaceId[] = []
  for (const ctx of spaces.values())
    if (hasLocalPath(ownedRoots(ctx.workspace), root)) spaceIds.push(ctx.id)
  return { spaceIds }
}

export function spacesWithPmRoot(pmRoot: string): SpaceTag {
  const spaceIds: SpaceId[] = []
  for (const ctx of spaces.values()) if (hasPmRoot(ctx.workspace, pmRoot)) spaceIds.push(ctx.id)
  return { spaceIds }
}

export function listLiveSpaces(): LiveSpace[] {
  return [...spaces.values()].map((ctx) => ({
    id: ctx.id,
    kind: ctx.kind,
    pmRoot: pmRootOf(ctx.workspace),
    visible: ctx.id === visibleId
  }))
}

export function openSpace(id: SpaceId, kind: SpaceKind, workspace: Workspace): void {
  if (spaces.has(id)) return
  spaces.set(id, { id, kind, workspace })
}

export function showSpace(id: SpaceId): boolean {
  if (!spaces.has(id)) return false
  visibleId = id
  return true
}

export function hideSpace(id?: SpaceId): void {
  if (id === undefined || id === visibleId) visibleId = null
}

export function closeSpace(id: SpaceId, release: (root: string) => void): string[] | null {
  const ctx = spaces.get(id)
  if (!ctx) return null
  spaces.delete(id)
  if (visibleId === id) visibleId = null
  const held = getLiveRoots()

  // Every folder, available or not: a folder this window couldn't claim isn't released by
  // `release` (the registry only drops this process's own claim).
  const roots = [...ctx.workspace.folders.map((f) => f.path)]
  if (ctx.workspace.activeRepo.kind === 'worktree') roots.push(ctx.workspace.activeRepo.path)
  const released = uniqueLocalPaths(roots).filter((r) => !hasLocalPath(held, r))
  for (const root of released) release(root)
  return released
}

export function buildSingleFolderWorkspace(
  folderPath: string,
  claim: ClaimFn = () => true
): Workspace | null {
  if (!claim(folderPath)) return null
  const folder: WorkspaceFolder = {
    id: ulid(),
    path: folderPath,
    name: path.basename(folderPath),
    available: true
  }
  return {
    id: ulid(),
    name: UNTITLED_WORKSPACE_NAME,
    filePath: null,
    folders: [folder],
    pmRootId: folder.id,
    activeRepo: { kind: 'folder', folderId: folder.id }
  }
}

export function buildRestoredWorkspace(
  pmRootPath: string,
  snapshot: PersistedWorkspace,
  claim: ClaimFn = () => true
): BuiltWorkspace {
  const unavailable: string[] = []
  const folders: WorkspaceFolder[] = []
  for (const entry of snapshot.folders) {
    const abs = path.resolve(entry.path)
    if (!fs.existsSync(abs)) {
      unavailable.push(abs)
      continue
    }
    const available = claim(abs)
    if (!available) unavailable.push(abs)
    folders.push({ id: ulid(), path: abs, name: entry.name || path.basename(abs), available })
  }
  if (folders.length === 0) return { workspace: null, unavailable }
  const pmAbs = path.resolve(pmRootPath)
  const pmFolder = folders.find((f) => sameLocalPath(f.path, pmAbs)) ?? folders[0]
  const activeFolder = snapshot.activeFolderPath
    ? folders.find((f) => sameLocalPath(f.path, path.resolve(snapshot.activeFolderPath!)))
    : undefined
  const active = activeFolder ?? pmFolder
  return {
    workspace: {
      id: ulid(),
      name: snapshot.name || UNTITLED_WORKSPACE_NAME,
      filePath: null,
      folders,
      pmRootId: pmFolder.id,
      activeRepo: { kind: 'folder', folderId: active.id }
    },
    unavailable
  }
}

export function loadWorkspaceFile(filePath: string, claim: ClaimFn = () => true): BuiltWorkspace {
  let raw: WorkspaceFile
  try {
    raw = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as WorkspaceFile
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      recordDiagnostic({
        level: 'warn',
        tag: 'workspace:load',
        msg: 'workspace file unreadable; opening nothing',
        data: { filePath, error: serializeError(err) }
      })
    }
    return { workspace: null, unavailable: [] }
  }
  const dir = path.dirname(filePath)
  const unavailable: string[] = []
  const folders: WorkspaceFolder[] = []
  for (const entry of raw.folders ?? []) {
    const abs = path.resolve(dir, entry.path)
    if (!fs.existsSync(abs)) {
      unavailable.push(abs)
      continue
    }
    const available = claim(abs)
    if (!available) unavailable.push(abs)
    folders.push({ id: ulid(), path: abs, name: entry.name ?? path.basename(abs), available })
  }
  if (folders.length === 0) return { workspace: null, unavailable }
  const pmAbs = path.resolve(dir, raw.pmRoot ?? '.')
  const pmFolder = folders.find((f) => sameLocalPath(f.path, pmAbs)) ?? folders[0]
  return {
    workspace: {
      id: ulid(),
      name: path.basename(dir),
      filePath,
      folders,
      pmRootId: pmFolder.id,
      activeRepo: { kind: 'folder', folderId: pmFolder.id }
    },
    unavailable
  }
}

export function renameWorkspace(name: string): boolean {
  const ws = getWorkspace()
  if (!ws) return false
  const trimmed = name.trim()
  if (!trimmed) return false
  ws.name = trimmed
  return true
}

/**
 * Folders outside every space that Kleron itself owns, whose files its editor opens and saves by
 * absolute path: the squad's domain files. Only files inside them pass, never the folder itself.
 */
const appRoots = new Set<string>()

export function allowAppRoot(dir: string): void {
  appRoots.add(path.resolve(dir))
}

export type WorkspaceBoundaryReason = 'no-workspace' | 'outside-workspace'

export type WorkspaceBoundaryCheck =
  { ok: true; resolved: string } | { ok: false; reason: WorkspaceBoundaryReason }

function isRealPathStrictlyWithin(root: string, candidate: string): boolean {
  const realRoot = realpathOrAncestor(root)
  const realCandidate = realpathOrAncestor(candidate)
  if (realRoot === null || realCandidate === null) return false
  if (foldPathCase(realCandidate) === foldPathCase(realRoot)) return false
  return isWithinProjectRoot(realRoot, realCandidate)
}

/**
 * Covers every live space, so a hidden space's editors and agents can still save.
 * Symlinks are resolved, so links pointing outside a root (dangling ones and loops too) are
 * rejected, while new files inside a root pass.
 */
export function checkWithinWorkspace(filePath: string): WorkspaceBoundaryCheck {
  if (path.isAbsolute(filePath)) {
    const resolved = path.resolve(filePath)
    for (const root of appRoots) {
      if (isRealPathStrictlyWithin(root, resolved)) return { ok: true, resolved }
    }
  }
  const roots = getLiveRoots().map((r) => path.resolve(r))
  if (roots.length === 0) return { ok: false, reason: 'no-workspace' }
  const base = getWorkspaceRoots()[0] ?? roots[0]
  const resolved = path.isAbsolute(filePath) ? path.resolve(filePath) : path.resolve(base, filePath)
  for (const root of roots) {
    if (isRealPathWithinRoot(root, resolved)) return { ok: true, resolved }
  }
  return { ok: false, reason: 'outside-workspace' }
}

export function assertWithinWorkspace(filePath: string): string {
  const check = checkWithinWorkspace(filePath)
  if (check.ok) return check.resolved
  throw new Error(
    check.reason === 'no-workspace' ? 'No workspace is open' : 'Path is outside the workspace'
  )
}

export function addFolder(folderPath: string): AddFolderResult {
  const ws = getWorkspace()
  if (!ws) return { ok: false, reason: 'duplicate' }
  const resolved = path.resolve(folderPath)
  for (const f of ws.folders) {
    const existing = path.resolve(f.path)
    if (sameLocalPath(resolved, existing)) return { ok: false, reason: 'duplicate' }
    if (isWithinProjectRoot(existing, resolved) || isWithinProjectRoot(resolved, existing)) {
      return { ok: false, reason: 'nested' }
    }
  }
  const folder: WorkspaceFolder = {
    id: ulid(),
    path: resolved,
    name: path.basename(resolved),
    available: true
  }
  ws.folders.push(folder)
  return { ok: true, folder }
}

export function removeFolder(folderId: string): RemoveFolderResult {
  const ws = getWorkspace()
  if (!ws) return { ok: false }
  if (ws.pmRootId === folderId) return { ok: false, reason: 'pm-root' }
  const before = ws.folders.length
  ws.folders = ws.folders.filter((f) => f.id !== folderId)
  if (ws.folders.length === before) return { ok: false }
  if (ws.activeRepo.folderId === folderId) {
    ws.activeRepo = { kind: 'folder', folderId: ws.pmRootId }
  }
  return { ok: true }
}

export function renameFolder(folderId: string, name: string): boolean {
  const folder = folderById(folderId)
  if (!folder) return false
  const trimmed = name.trim()
  if (!trimmed) return false
  folder.name = trimmed
  return true
}

export function setActiveRepo(activeRepo: ActiveRepo): boolean {
  const ws = getWorkspace()
  if (!ws || !folderById(activeRepo.folderId)) return false
  ws.activeRepo = activeRepo
  return true
}

export function setPmRoot(folderId: string): boolean {
  const ws = getWorkspace()
  if (!ws || !folderById(folderId)) return false
  ws.pmRootId = folderId
  return true
}

function toRelative(fromDir: string, target: string): string {
  const rel = path.relative(fromDir, target).replace(/\\/g, '/')
  return rel === '' ? '.' : rel
}

export function saveWorkspaceAs(filePath: string): boolean {
  const ws = getWorkspace()
  if (!ws) return false
  const dir = path.dirname(filePath)
  const pmFolder = folderById(ws.pmRootId)
  if (!pmFolder) return false
  const file: WorkspaceFile = {
    version: 1,
    folders: ws.folders.map((f) => ({
      path: toRelative(dir, f.path),
      ...(f.name !== path.basename(f.path) ? { name: f.name } : {})
    })),
    pmRoot: toRelative(dir, pmFolder.path)
  }
  fs.writeFileSync(filePath, JSON.stringify(file, null, 2) + '\n', 'utf-8')
  ws.filePath = filePath
  ws.name = path.basename(dir)
  return true
}
