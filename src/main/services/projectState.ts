// =============================================================================
// Project State — the active workspace registry (WS19-8)
// =============================================================================
// Replaces the former single `currentProjectPath` string with a Workspace: one
// or more folders, a designated PM root (owns .kleron/ + chat.db) and one active
// repo (a folder or a worktree of one). The single-folder case the app has
// always shipped is a workspace with one folder — see `setSingleFolderWorkspace`.
//
// Consumers read through three accessors chosen by concern:
//   getPmRoot()          — .kleron/ consumers (kanban, wiki, loop, artifacts, …)
//   getActiveRepoPath()  — git operations
//   getWorkspaceRoots()  — file watching + the path-security boundary
//
// Mutation still flows through project:setPath / the workspace:* IPC handlers.
// =============================================================================

import path from 'path'
import fs from 'fs'
import { ulid } from 'ulid'
import {
  UNTITLED_WORKSPACE_NAME,
  type ActiveRepo,
  type AddFolderResult,
  type OpenWorkspaceResult,
  type PersistedWorkspace,
  type RemoveFolderResult,
  type Workspace,
  type WorkspaceFile,
  type WorkspaceFolder
} from '../../shared/workspace'

let workspace: Workspace | null = null

export function getWorkspace(): Workspace | null {
  return workspace
}

function folderById(id: string): WorkspaceFolder | undefined {
  return workspace?.folders.find((f) => f.id === id)
}

// ── Accessors ───────────────────────────────────────────────────────────────

/** Path of the folder that owns .kleron/ + chat.db. */
export function getPmRoot(): string | null {
  if (!workspace) return null
  return folderById(workspace.pmRootId)?.path ?? null
}

/** Path git operations target — a workspace folder or an active worktree. */
export function getActiveRepoPath(): string | null {
  if (!workspace) return null
  const { activeRepo } = workspace
  if (activeRepo.kind === 'worktree') return activeRepo.path
  return folderById(activeRepo.folderId)?.path ?? null
}

/**
 * Every root this window owns — available folders plus the active worktree.
 * Folders claimed by another window (`available === false`) are excluded so no
 * watcher, write boundary, or SQLite handle of this instance ever touches them.
 */
export function getWorkspaceRoots(): string[] {
  if (!workspace) return []
  const roots = workspace.folders.filter((f) => f.available).map((f) => f.path)
  if (workspace.activeRepo.kind === 'worktree') roots.push(workspace.activeRepo.path)
  return roots
}

/** Is the folder that owns .kleron/ available to this window (not claimed elsewhere)? */
export function isPmRootAvailable(): boolean {
  return workspace ? (folderById(workspace.pmRootId)?.available ?? false) : false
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
  const ws = workspace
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

// ── Single-folder entry point ────────────────────────────────────────────────

/**
 * Build the implicit one-folder workspace for `project:setPath` — the path the
 * welcome screen and `kleron_open_project` open. A null path clears it.
 */
export function setSingleFolderWorkspace(folderPath: string | null): void {
  if (!folderPath) {
    workspace = null
    return
  }
  const folder: WorkspaceFolder = {
    id: ulid(),
    path: folderPath,
    name: path.basename(folderPath),
    available: true
  }
  workspace = {
    id: ulid(),
    name: UNTITLED_WORKSPACE_NAME,
    filePath: null,
    folders: [folder],
    pmRootId: folder.id,
    activeRepo: { kind: 'folder', folderId: folder.id }
  }
}

/** @deprecated Alias of {@link setSingleFolderWorkspace}. */
export function setCurrentProjectPath(value: string | null): void {
  setSingleFolderWorkspace(value)
}

/**
 * Rebuild the in-memory workspace from a persisted snapshot (WS19-16). Mirrors
 * {@link openWorkspaceFile} but reads absolute paths from the per-machine store
 * rather than a `.kleron-workspace.json`. `pmRootPath` is the snapshot's store
 * key — the folder that owns .kleron/. Missing folders are dropped; contested
 * ones (another live window holds them) are kept as disabled roots, both
 * reported through `unavailable`. Fresh folder ids are minted each restore.
 */
export function restoreWorkspace(
  pmRootPath: string,
  snapshot: PersistedWorkspace,
  claim: (folderPath: string) => boolean = () => true
): OpenWorkspaceResult {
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
  if (folders.length === 0) return { ok: false, unavailable }
  const pmAbs = path.resolve(pmRootPath)
  const pmFolder = folders.find((f) => path.resolve(f.path) === pmAbs) ?? folders[0]
  const activeFolder = snapshot.activeFolderPath
    ? folders.find((f) => path.resolve(f.path) === path.resolve(snapshot.activeFolderPath!))
    : undefined
  const active = activeFolder ?? pmFolder
  workspace = {
    id: ulid(),
    name: snapshot.name || UNTITLED_WORKSPACE_NAME,
    filePath: null,
    folders,
    pmRootId: pmFolder.id,
    activeRepo: { kind: 'folder', folderId: active.id }
  }
  return { ok: true, unavailable }
}

/** Rename the workspace itself. Rejects an empty name. */
export function renameWorkspace(name: string): boolean {
  if (!workspace) return false
  const trimmed = name.trim()
  if (!trimmed) return false
  workspace.name = trimmed
  return true
}

// ── Security boundary ────────────────────────────────────────────────────────

/**
 * Validate that a resolved path is within one of the workspace's roots. Throws
 * if no workspace is open or the path escapes every root. Relative paths resolve
 * against the first root (the PM root). Gates every fs:writeFile / delete /
 * rename — the riskiest surface in the workstream (WS19-8).
 */
export function assertWithinWorkspace(filePath: string): string {
  const roots = getWorkspaceRoots().map((r) => path.resolve(r))
  if (roots.length === 0) throw new Error('No workspace is open')
  const resolved = path.isAbsolute(filePath)
    ? path.resolve(filePath)
    : path.resolve(roots[0], filePath)
  for (const root of roots) {
    if (resolved === root || resolved.startsWith(root + path.sep)) return resolved
  }
  throw new Error('Path is outside the workspace')
}

// ── Workspace mutations (driven by the workspace:* IPC handlers) ─────────────

/** Add a folder. Rejects duplicates and folders nested with an existing root. */
export function addFolder(folderPath: string): AddFolderResult {
  if (!workspace) return { ok: false, reason: 'duplicate' }
  const resolved = path.resolve(folderPath)
  for (const f of workspace.folders) {
    const existing = path.resolve(f.path)
    if (resolved === existing) return { ok: false, reason: 'duplicate' }
    if (resolved.startsWith(existing + path.sep) || existing.startsWith(resolved + path.sep)) {
      return { ok: false, reason: 'nested' }
    }
  }
  const folder: WorkspaceFolder = {
    id: ulid(),
    path: resolved,
    name: path.basename(resolved),
    available: true
  }
  workspace.folders.push(folder)
  return { ok: true, folder }
}

/** Remove a folder. Refuses the PM root. Falls the active repo back if needed. */
export function removeFolder(folderId: string): RemoveFolderResult {
  if (!workspace) return { ok: false }
  if (workspace.pmRootId === folderId) return { ok: false, reason: 'pm-root' }
  const before = workspace.folders.length
  workspace.folders = workspace.folders.filter((f) => f.id !== folderId)
  if (workspace.folders.length === before) return { ok: false }
  if (workspace.activeRepo.folderId === folderId) {
    workspace.activeRepo = { kind: 'folder', folderId: workspace.pmRootId }
  }
  return { ok: true }
}

/** Rename a folder's display label. Rejects an empty name. */
export function renameFolder(folderId: string, name: string): boolean {
  if (!workspace) return false
  const folder = folderById(folderId)
  if (!folder) return false
  const trimmed = name.trim()
  if (!trimmed) return false
  folder.name = trimmed
  return true
}

/** Point the active repo at a folder or one of its worktrees. */
export function setActiveRepo(activeRepo: ActiveRepo): boolean {
  if (!workspace) return false
  if (!folderById(activeRepo.folderId)) return false
  workspace.activeRepo = activeRepo
  return true
}

/** Designate a different folder as the PM root. */
export function setPmRoot(folderId: string): boolean {
  if (!workspace) return false
  if (!folderById(folderId)) return false
  workspace.pmRootId = folderId
  return true
}

// ── Workspace file (.kleron-workspace.json) ──────────────────────────────────

/** path.relative with forward slashes; the file's own directory becomes '.'. */
function toRelative(fromDir: string, target: string): string {
  const rel = path.relative(fromDir, target).replace(/\\/g, '/')
  return rel === '' ? '.' : rel
}

/** Serialize the current workspace to `filePath`, paths relative to the file. */
export function saveWorkspaceAs(filePath: string): boolean {
  if (!workspace) return false
  const dir = path.dirname(filePath)
  const pmFolder = folderById(workspace.pmRootId)
  if (!pmFolder) return false
  const file: WorkspaceFile = {
    version: 1,
    folders: workspace.folders.map((f) => ({
      path: toRelative(dir, f.path),
      ...(f.name !== path.basename(f.path) ? { name: f.name } : {})
    })),
    pmRoot: toRelative(dir, pmFolder.path)
  }
  fs.writeFileSync(filePath, JSON.stringify(file, null, 2) + '\n', 'utf-8')
  workspace.filePath = filePath
  workspace.name = path.basename(dir)
  return true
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
 * holds it. If none of the file's folders can be opened the load fails and the
 * current workspace is kept.
 */
export function openWorkspaceFile(
  filePath: string,
  claim: (folderPath: string) => boolean = () => true
): OpenWorkspaceResult {
  let raw: WorkspaceFile
  try {
    raw = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as WorkspaceFile
  } catch {
    return { ok: false, unavailable: [] }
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
  if (folders.length === 0) return { ok: false, unavailable }
  const pmAbs = path.resolve(dir, raw.pmRoot ?? '.')
  const pmFolder = folders.find((f) => path.resolve(f.path) === pmAbs) ?? folders[0]
  workspace = {
    id: ulid(),
    name: path.basename(dir),
    filePath,
    folders,
    pmRootId: pmFolder.id,
    activeRepo: { kind: 'folder', folderId: pmFolder.id }
  }
  return { ok: true, unavailable }
}
