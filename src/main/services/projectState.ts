// =============================================================================
// Project State — the live spaces and their workspaces (WS19-8, WS35-9)
// =============================================================================
// Main holds one context per live space (spec-hub P2): a map keyed by space id
// (`SpaceId`, the registry entry's id), plus a **visible** pointer. Each context
// owns a Workspace: one or more folders, a designated PM root (owns .kleron/ +
// chat.db) and one active repo (a folder or a worktree of one). The
// single-folder case is a workspace with one folder — see
// `buildSingleFolderWorkspace`.
//
// The accessors below resolve against the VISIBLE space, chosen by concern:
//   getPmRoot()          — .kleron/ consumers (kanban, wiki, artifacts, …)
//   getActiveRepoPath()  — git operations
//   getWorkspaceRoots()  — the visible space's folders
// Nothing may assume the visible space is the only one. What every live space
// owns together (the write boundary, chat-db routing, the file and PM watchers,
// WS35-10) reads `getLiveRoots()` / `getLivePmRoots()`. Events from that
// background work are tagged with their spaces (`spacesOwningRoot`,
// `spacesWithPmRoot`).
//
// Lifecycle (driven by the space:* IPC in ipc/projectHandlers.ts):
//   openSpace   — add a context. Its folders were claimed when it was built.
//   showSpace   — move the visible pointer. Tears nothing down (H2).
//   hideSpace   — clear the visible pointer (the Hub). Tears nothing down.
//   closeSpace  — drop a context and release the claims no other space holds
//                 (H28: claims go on Suspend or Close, never on hide).
// Folder mutations (the workspace:* IPC) act on the visible space.
// =============================================================================

import path from 'path'
import { AsyncLocalStorage } from 'async_hooks'
import { foldPathCase, hasLocalPath, sameLocalPath, uniqueLocalPaths } from '@shared/platform'
import {
  isRealPathWithinRoot,
  isWithinProjectRoot,
  realpathOrAncestor
} from '../util/pathConfinement'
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
 * The space the accessors resolve against for the duration of one call stack
 * (spec-kleron-remote §3.8).
 *
 * A remote request names its own space, which must not move the desktop's
 * visible pointer: the phone brings its own renderer, so the only thing it ever
 * needed from the window was the addressing. Rather than thread a space
 * argument through the ~40 call sites that read the visible space implicitly,
 * the gateway runs each request inside `runInSpace` and the resolution below
 * prefers it.
 *
 * Read in exactly one place — `getWorkspace()`, which `getPmRoot`,
 * `getActiveRepoPath`, `getWorkspaceRoots` and `isPmRootAvailable` all funnel
 * through — and never stored anywhere that outlives the call. Storing it is the
 * singleton-capture risk §3.8 names: `AsyncLocalStorage` follows async
 * resources, so an object first built inside a request would otherwise carry
 * that request's space into callbacks that later serve the desktop.
 */
const requestSpace = new AsyncLocalStorage<SpaceId>()

/**
 * Run `fn` with the accessors resolving to `spaceId` instead of the visible
 * space. Nested calls take the innermost space, which is what a handler that
 * itself scopes a sub-task would mean.
 */
export function runInSpace<T>(spaceId: SpaceId, fn: () => T): T {
  return requestSpace.run(spaceId, fn)
}

/** The space in force: a request's, else the visible one. */
function resolvedSpaceId(): SpaceId | null {
  return requestSpace.getStore() ?? visibleId
}

/** Claims a folder for this process; false when a live other instance holds it. */
export type ClaimFn = (folderPath: string) => boolean

/** A built workspace (null when nothing could be opened) and the folders left out. */
export interface BuiltWorkspace {
  workspace: Workspace | null
  unavailable: string[]
}

/**
 * The workspace in force: the request's space inside `runInSpace`, otherwise
 * the visible space's, or null while none is visible.
 */
export function getWorkspace(): Workspace | null {
  const id = resolvedSpaceId()
  return id ? (spaces.get(id)?.workspace ?? null) : null
}

function folderById(id: string): WorkspaceFolder | undefined {
  return getWorkspace()?.folders.find((f) => f.id === id)
}

/** Available folders plus the active worktree: the roots a workspace owns in this window. */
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

// ── Accessors (the visible space) ───────────────────────────────────────────

/** Path of the visible space's folder that owns .kleron/ + chat.db. */
export function getPmRoot(): string | null {
  const ws = getWorkspace()
  return ws ? pmRootOf(ws) : null
}

/** Path git operations target — a workspace folder or an active worktree. */
export function getActiveRepoPath(): string | null {
  const ws = getWorkspace()
  if (!ws) return null
  const { activeRepo } = ws
  if (activeRepo.kind === 'worktree') return activeRepo.path
  return folderById(activeRepo.folderId)?.path ?? null
}

/**
 * The visible space's roots — available folders plus the active worktree.
 * Folders claimed by another window (`available === false`) are excluded so no
 * watcher, write boundary, or SQLite handle of this instance ever touches them.
 */
export function getWorkspaceRoots(): string[] {
  const ws = getWorkspace()
  return ws ? ownedRoots(ws) : []
}

/** Is the folder that owns .kleron/ available to this window (not claimed elsewhere)? */
export function isPmRootAvailable(): boolean {
  return folderById(getWorkspace()?.pmRootId ?? '')?.available ?? false
}

/**
 * @deprecated Use getPmRoot() / getActiveRepoPath() / getWorkspaceRoots().
 * Retained as the PM-root alias so existing .kleron consumers keep working
 * through the incremental migration (WS19-8).
 */
export function getCurrentProjectPath(): string | null {
  return getPmRoot()
}

/**
 * A one-line-per-folder workspace summary for the agent system-prompt steer
 * (WS19-15), or null when there is nothing worth steering about — no workspace,
 * or a single-folder workspace where assuming one root is already correct.
 *
 * Opus ignores lone MCP tool descriptions and will otherwise assume a single
 * root, so `kleron_workspace_info` alone never gets called. This summary names
 * the folders up front (enough to answer "what folders are here" directly) and
 * points at the tool for absolute paths + git detail. Kept short — the tool
 * carries the heavy per-folder data.
 */
export function getWorkspaceSteer(): string | null {
  const ws = getWorkspace()
  if (!ws || ws.folders.length <= 1) return null
  const { activeRepo } = ws
  const lines = ws.folders.map((f) => {
    const roles: string[] = []
    if (f.id === ws.pmRootId) roles.push('PM root')
    if (activeRepo.kind === 'folder' && f.id === activeRepo.folderId) roles.push('active repo')
    if (!f.available) roles.push('unavailable')
    return `- ${f.name}${roles.length ? ` (${roles.join(', ')})` : ''}`
  })
  return (
    `This Kleron workspace spans ${ws.folders.length} folders — they are separate roots ` +
    `on disk, so do not assume a single directory:\n${lines.join('\n')}\n` +
    "Call the kleron_workspace_info tool for each folder's absolute path, git branch, dirty " +
    'state, and worktrees before reading or editing files that may live outside the active repo.'
  )
}

// ── Accessors (every live space) ────────────────────────────────────────────

/** Every root any live space owns in this window, without duplicates. */
export function getLiveRoots(): string[] {
  return uniqueLocalPaths([...spaces.values()].flatMap((ctx) => ownedRoots(ctx.workspace)))
}

/**
 * The PM root of the live space that owns `root` (one of its folders or its
 * worktree), or null when no live space does. Prefers the visible space when
 * two live spaces share the folder.
 */
export function pmRootOfLiveRoot(root: string): string | null {
  const ordered = [...spaces.values()].sort(
    (a, b) => Number(b.id === visibleId) - Number(a.id === visibleId)
  )
  for (const ctx of ordered) {
    if (hasLocalPath(ownedRoots(ctx.workspace), root)) return pmRootOf(ctx.workspace)
  }
  return null
}

export function getVisibleSpaceId(): SpaceId | null {
  return visibleId
}

export function isSpaceLive(id: SpaceId): boolean {
  return spaces.has(id)
}

/** A live space's workspace, visible or not. */
export function getSpaceWorkspace(id: SpaceId): Workspace | null {
  return spaces.get(id)?.workspace ?? null
}

/** A live space's PM root, visible or not; null when it isn't live. */
export function getSpacePmRoot(id: SpaceId): string | null {
  const ctx = spaces.get(id)
  return ctx ? pmRootOf(ctx.workspace) : null
}

/**
 * A live space's owned roots — available folders plus its active worktree.
 * Empty when it isn't live. The per-space form of `getWorkspaceRoots()`, for
 * callers that hold a space id rather than running inside one.
 */
export function getSpaceRoots(id: SpaceId): string[] {
  const ctx = spaces.get(id)
  return ctx ? ownedRoots(ctx.workspace) : []
}

/** The live space whose PM root is `pmRoot`, if any. */
export function spaceIdForPmRoot(pmRoot: string): SpaceId | null {
  for (const ctx of spaces.values()) if (hasPmRoot(ctx.workspace, pmRoot)) return ctx.id
  return null
}

/**
 * The PM roots the PM watchers serve (WS35-10): each live space's, when this
 * window owns that folder. Without duplicates.
 */
export function getLivePmRoots(): string[] {
  const roots: string[] = []
  for (const { workspace } of spaces.values()) {
    const pm = workspace.folders.find((f) => f.id === workspace.pmRootId)
    if (pm?.available) roots.push(pm.path)
  }
  return uniqueLocalPaths(roots)
}

/**
 * The workspace of the live space whose PM root is `pmRoot`, the visible
 * space's first when two share it. Background work bound to a PM root reads
 * its folders through this, never through `getWorkspace()`.
 */
export function workspaceForPmRoot(pmRoot: string): Workspace | null {
  const visible = getWorkspace()
  if (visible && hasPmRoot(visible, pmRoot)) return visible
  for (const ctx of spaces.values()) if (hasPmRoot(ctx.workspace, pmRoot)) return ctx.workspace
  return null
}

/** The live spaces that own `root`, one of their folders or their worktree: an fs or git event's tag. */
export function spacesOwningRoot(root: string): SpaceTag {
  const spaceIds: SpaceId[] = []
  for (const ctx of spaces.values())
    if (hasLocalPath(ownedRoots(ctx.workspace), root)) spaceIds.push(ctx.id)
  return { spaceIds }
}

/** The live spaces whose PM root is `pmRoot`: a kanban, workstream, wiki or prose event's tag. */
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

// ── Space lifecycle ─────────────────────────────────────────────────────────

/**
 * Add a live space. Its folders must already be claimed: the builders below
 * claim them as they build (H28, claim on open). Opening an id that is already
 * live keeps the existing context and its workspace.
 */
export function openSpace(id: SpaceId, kind: SpaceKind, workspace: Workspace): void {
  if (spaces.has(id)) return
  spaces.set(id, { id, kind, workspace })
}

/** Make a live space the visible one. Nothing else changes (H2). */
export function showSpace(id: SpaceId): boolean {
  if (!spaces.has(id)) return false
  visibleId = id
  return true
}

/**
 * Leave the visible space for the Hub. With an id, only when that space is the
 * visible one. Nothing is torn down and no claim is released (H2, H28).
 */
export function hideSpace(id?: SpaceId): void {
  if (id === undefined || id === visibleId) visibleId = null
}

/**
 * End a live space: drop its context and release (through `release`) every
 * root of it that no other live space still holds. Returns those released
 * roots, the ones whose chat.db and watchers the caller should close, or null
 * when no live space has that id.
 */
export function closeSpace(id: SpaceId, release: (root: string) => void): string[] | null {
  const ctx = spaces.get(id)
  if (!ctx) return null
  spaces.delete(id)
  if (visibleId === id) visibleId = null
  const held = getLiveRoots()
  // Every folder, available or not: a folder this window couldn't claim isn't
  // released by `release` (the registry only drops this process's own claim).
  const roots = [...ctx.workspace.folders.map((f) => f.path)]
  if (ctx.workspace.activeRepo.kind === 'worktree') roots.push(ctx.workspace.activeRepo.path)
  const released = uniqueLocalPaths(roots).filter((r) => !hasLocalPath(held, r))
  for (const root of released) release(root)
  return released
}

// ── Workspace builders ──────────────────────────────────────────────────────

/**
 * The implicit one-folder workspace a project space opens with. Null when
 * `claim` refuses the folder (a live other instance holds it).
 */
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

/**
 * Rebuild a workspace from a persisted snapshot (WS19-16). Mirrors
 * {@link loadWorkspaceFile} but reads absolute paths from the per-machine store
 * rather than a `.kleron-workspace.json`. `pmRootPath` is the snapshot's store
 * key — the folder that owns .kleron/. Missing folders are dropped; contested
 * ones (another live window holds them) are kept as disabled roots, both
 * reported through `unavailable`. Fresh folder ids are minted each restore.
 */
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

/**
 * Load a workspace from `.kleron-workspace.json`, resolving folder paths
 * relative to the file.
 *
 * Two kinds of shortfall, both surfaced through `unavailable` (WS19-9):
 *  - **Missing** folders (gone from disk) are dropped entirely.
 *  - **Claimed** folders (a live OTHER window holds them) are kept but flagged
 *    `available: false`, so they render as disabled roots without this window
 *    ever watching or writing them.
 *
 * `claim` is injected (the ProjectClaimRegistry in production, a stub in tests):
 * it must atomically claim `path` for this process and return whether it now
 * holds it. If none of the file's folders can be opened, `workspace` is null.
 */
export function loadWorkspaceFile(filePath: string, claim: ClaimFn = () => true): BuiltWorkspace {
  let raw: WorkspaceFile
  try {
    raw = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as WorkspaceFile
  } catch {
    // workspace file missing or not valid JSON: open nothing, caller handles null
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

/** Rename the visible workspace itself. Rejects an empty name. */
export function renameWorkspace(name: string): boolean {
  const ws = getWorkspace()
  if (!ws) return false
  const trimmed = name.trim()
  if (!trimmed) return false
  ws.name = trimmed
  return true
}

// ── Security boundary ────────────────────────────────────────────────────────

/**
 * Folders outside every space that Kleron itself owns, whose files its editor
 * opens and saves by absolute path: the squad's domain files (spec-familiar-squad
 * R21). Only files inside them pass, never the folder itself.
 */
const appRoots = new Set<string>()

/** Let the editor open and save files under `dir`, with no space open. */
export function allowAppRoot(dir: string): void {
  appRoots.add(path.resolve(dir))
}

/** Why a path failed the workspace boundary check. */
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
 * Whether a path is within a root this window owns: any live space's, so a
 * hidden space's editors and agents can still save, or a file under an app root.
 * Relative paths resolve against the visible PM root (the first live root while
 * none is visible). Symlinks are resolved via `realpathOrAncestor` so links
 * pointing outside a root (including dangling links and loops) are rejected,
 * while non-existent target leaf files inside a root still pass.
 * Never throws; `assertWithinWorkspace` is built on it.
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

/**
 * `checkWithinWorkspace`, throwing when the path fails. Throws if no space is
 * live or the path escapes every root. Gates every fs:writeFile / delete /
 * rename — the riskiest surface in the workstream (WS19-8).
 */
export function assertWithinWorkspace(filePath: string): string {
  const check = checkWithinWorkspace(filePath)
  if (check.ok) return check.resolved
  throw new Error(
    check.reason === 'no-workspace' ? 'No workspace is open' : 'Path is outside the workspace'
  )
}

// ── Workspace mutations (the visible space; the workspace:* IPC handlers) ────

/** Add a folder. Rejects duplicates and folders nested with an existing root. */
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

/** Remove a folder. Refuses the PM root. Falls the active repo back if needed. */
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

/** Rename a folder's display label. Rejects an empty name. */
export function renameFolder(folderId: string, name: string): boolean {
  const folder = folderById(folderId)
  if (!folder) return false
  const trimmed = name.trim()
  if (!trimmed) return false
  folder.name = trimmed
  return true
}

/** Point the active repo at a folder or one of its worktrees. */
export function setActiveRepo(activeRepo: ActiveRepo): boolean {
  const ws = getWorkspace()
  if (!ws || !folderById(activeRepo.folderId)) return false
  ws.activeRepo = activeRepo
  return true
}

/** Designate a different folder as the PM root. */
export function setPmRoot(folderId: string): boolean {
  const ws = getWorkspace()
  if (!ws || !folderById(folderId)) return false
  ws.pmRootId = folderId
  return true
}

// ── Workspace file (.kleron-workspace.json) ──────────────────────────────────

/** path.relative with forward slashes; the file's own directory becomes '.'. */
function toRelative(fromDir: string, target: string): string {
  const rel = path.relative(fromDir, target).replace(/\\/g, '/')
  return rel === '' ? '.' : rel
}

/** Serialize the visible workspace to `filePath`, paths relative to the file. */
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
