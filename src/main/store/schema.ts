import type { ProseRef } from '../../shared/prose'
import type { PersistedWorkspace } from '../../shared/workspace'

export interface RecentProject {
  path: string // absolute path
  name: string // directory basename
  lastOpened: string // ISO-8601
}

export interface EditorSettings {
  fontFamily: string // default: 'Menlo, Courier New, monospace'
  fontSize: number // default: 14
  theme: 'vs' | 'vs-dark' | 'hc-black' // default: 'vs-dark'
}

export interface AppSettings {
  reopenLastProject: boolean // default: true
  editor: EditorSettings
}

/** A recently-opened `.kleron-workspace.json`. `path` is the workspace file. */
export interface RecentWorkspace {
  path: string // absolute path to the .kleron-workspace.json file
  name: string // display name (the file's parent directory basename)
  lastOpened: string // ISO-8601
}

export interface AppStore {
  recentProjects: RecentProject[] // max 10, most recent first
  recentWorkspaces: RecentWorkspace[] // max 10, most recent first
  activeProject: string | null // absolute path of last open project
  // Per-machine multi-folder workspace snapshots, keyed by PM-root abs path.
  // Restored on the next open of that PM root so folders survive a reboot.
  workspaces: Record<string, PersistedWorkspace>
  // Prose navigator Recent docs, keyed by PM-root abs path. Root ids are the
  // portable prose.json root keys. Local only — never committed (WS27-2).
  proseRecent: Record<string, ProseRef[]>
  settings: AppSettings
}

export const ALLOWED_STORE_KEYS = new Set([
  'recentProjects',
  'recentWorkspaces',
  'activeProject',
  'insights.savedViews',
  'chat.lastConversationId',
  'worktrees.records',
  // Project paths whose "initialize git?" prompt was declined (WS24-12).
  'gitInitDeclined'
])

export const ALLOWED_STORE_KEY_PREFIXES = ['timeline_', 'wellbeing_']

export const defaults: AppStore = {
  recentProjects: [],
  recentWorkspaces: [],
  activeProject: null,
  workspaces: {},
  proseRecent: {},
  settings: {
    reopenLastProject: true,
    editor: {
      fontFamily: 'Menlo, Courier New, monospace',
      fontSize: 14,
      theme: 'vs-dark'
    }
  }
}
