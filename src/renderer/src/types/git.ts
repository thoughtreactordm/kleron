export type GitFileStatusValue =
  'new' | 'modified' | 'staged' | 'staged_modified' | 'ignored' | 'untracked'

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
 * Decoration state for one workspace root. Git is pinned to the active repo, so branch, log and
 * ahead-behind come from it alone, but every root keeps its own colour and ignored-dimming maps so
 * a non-active root's tree is not left undecorated.
 */
export interface RootStatus {
  /** Root-relative path → status. Explicit git status always wins over ignored inheritance. */
  files: Map<string, GitFileStatusValue>
  /** Root-relative dir path → aggregated status (ignored excluded — it is a prefix test instead). */
  dirs: Map<string, GitFileStatusValue>
  /** Wholly-ignored directories, root-relative, no trailing slash, longest-first. */
  ignoredDirs: string[]
}
