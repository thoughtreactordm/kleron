// Workspace model shared types. A workspace is one or more folders with a PM root that owns
// `.kleron/` and `chat.db`, plus one active repo. A single-folder workspace is built by
// `buildSingleFolderWorkspace`.

export interface WorkspaceFolder {
  /** Stable ULID — survives the folder being moved on disk. */
  id: string
  /** Absolute path to the folder. */
  path: string
  /** Display name; defaults to the basename, user-renamable. */
  name: string
  /**
   * False when another live Kleron window holds this folder's claim. It still renders as a
   * disabled root but is left out of `getWorkspaceRoots()`, so this instance never touches it with
   * a watcher, write boundary or SQLite handle.
   */
  available: boolean
}

/**
 * The active repo is what git operations target. It may be a workspace folder
 * or a transient worktree of one — a union rather than a bare folder id on
 * purpose, so a worktree can become active without mutating `folders`.
 */
export type ActiveRepo =
  | { kind: 'folder'; folderId: string }
  | { kind: 'worktree'; folderId: string; path: string; branch: string }

export interface Workspace {
  id: string
  /** 'Untitled Workspace' until saved to a file. */
  name: string
  /** Path to the .kleron-workspace.json backing this workspace, once saved. */
  filePath: string | null
  folders: WorkspaceFolder[]
  /** Id of the folder that owns .kleron/ (kanban, wiki, chat.db, …). */
  pmRootId: string
  activeRepo: ActiveRepo
}

/**
 * Per-machine snapshot in the app store, keyed by the PM-root absolute path. Paths stay absolute
 * since it never leaves the machine. Written on every workspace mutation and restored on the next
 * open of that PM root.
 */
export interface PersistedWorkspace {
  name: string
  /** Every folder, absolute path + display name. */
  folders: { path: string; name: string }[]
  /** Absolute path of the folder that was the active repo; null → PM root. */
  activeFolderPath: string | null
}

/** On-disk shape of `.kleron-workspace.json`. Paths are relative to the file. */
export interface WorkspaceFile {
  version: 1
  folders: { path: string; name?: string }[]
  /** Relative path of the PM-root folder; defaults to the first folder. */
  pmRoot: string
}

/** Result of `workspace:addFolder`. */
export type AddFolderResult =
  | { ok: true; folder: WorkspaceFolder }
  | { ok: false; reason: 'claimed' | 'duplicate' | 'nested' | 'disabled' }

/** Result of `workspace:removeFolder`. */
export type RemoveFolderResult = { ok: boolean; reason?: 'pm-root' }

/**
 * Result of `workspace:open`. `unavailable` lists paths of folders that could not be opened for
 * this window: they no longer exist on disk, or another Kleron window holds their claim (kept as a
 * disabled root). The workspace still opens.
 */
export type OpenWorkspaceResult = { ok: boolean; unavailable: string[] }

export const UNTITLED_WORKSPACE_NAME = 'Untitled Workspace'
export const WORKSPACE_FILE_NAME = '.kleron-workspace.json'
