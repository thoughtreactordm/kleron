export type GitFileStatusValue =
  | 'new'
  | 'modified'
  | 'staged'
  | 'staged_modified'
  | 'ignored'
  | 'untracked'

export interface GitFileStatus {
  filepath: string // relative to project root, forward-slash separated
  status: GitFileStatusValue
}

/** One line of the per-root status feed (`git:statusesForRoots`), as it comes off the wire. */
export interface FileStatusEntry {
  filepath: string // root-relative, forward-slash separated; trailing slash ⇒ collapsed ignored dir
  status: string
}

/**
 * Decoration state for a single workspace root (WS19-12). Git is pinned to one
 * active repo, so the branch/log/ahead-behind still come from the active repo
 * alone — but every root keeps its own colour + ignored-dimming maps here so a
 * non-active root's tree is not left undecorated.
 */
export interface RootStatus {
  /** Root-relative path → status. Explicit git status always wins over ignored inheritance. */
  files: Map<string, GitFileStatusValue>
  /** Root-relative dir path → aggregated status (ignored excluded — it is a prefix test instead). */
  dirs: Map<string, GitFileStatusValue>
  /** Wholly-ignored directories, root-relative, no trailing slash, longest-first. */
  ignoredDirs: string[]
}
