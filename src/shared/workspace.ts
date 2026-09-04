// =============================================================================
// Workspace model — shared types (WS19-8)
// =============================================================================
// A workspace is one-or-more folders with a designated PM root (the folder that
// owns .kleron/ + chat.db) and one active repo. The single-folder case the app
// has always shipped is just a workspace with one folder whose active repo is
// that folder — see `setSingleFolderWorkspace` in main/services/projectState.
// =============================================================================

/** A folder that is part of the workspace. */
export interface WorkspaceFolder {
  /** Stable ULID — survives the folder being moved on disk. */
  id: string
  /** Absolute path to the folder. */
  path: string
  /** Display name; defaults to the basename, user-renamable. */
  name: string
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
  | { ok: false; reason: 'claimed' | 'duplicate' | 'nested' }

/** Result of `workspace:removeFolder`. */
export type RemoveFolderResult = { ok: boolean; reason?: 'pm-root' }

/** Result of `workspace:open`. `unavailable` lists folder paths that no longer exist. */
export type OpenWorkspaceResult = { ok: boolean; unavailable: string[] }

export const UNTITLED_WORKSPACE_NAME = 'Untitled Workspace'
export const WORKSPACE_FILE_NAME = '.kleron-workspace.json'
