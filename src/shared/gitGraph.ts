export type GitRefType = 'head' | 'branch' | 'remote' | 'tag'

/**
 * Which refs seed the history walk: every ref (`all`), local branches and tags
 * only (`local`), or just the checked-out branch (`current`).
 */
export type GraphScope = 'all' | 'local' | 'current'

export interface GitRef {
  name: string
  type: GitRefType
}

/** `git:branches`: local and origin branches, most recent commit first. */
export interface GitBranchList {
  local: string[]
  remote: string[]
  /**
   * Local branches checked out in a worktree other than the active repo, keyed
   * by branch, valued by that worktree's path. Git refuses to check these out.
   */
  heldByWorktree: Record<string, string>
}

export interface RawGraphCommit {
  hash: string
  parents: string[]
  refs: GitRef[]
  author: string
  date: string
  subject: string
}

export interface LaidOutCommit extends RawGraphCommit {
  lane: number
  parentLanes: number[]
  passThroughLanes: number[]
  color: string
}
