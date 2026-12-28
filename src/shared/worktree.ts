/** One file an Apply staged into the checkout (WS24-11). */
export interface AppliedFile {
  path: string
  /** `A` added, `M` modified, `D` deleted, `T` type change. */
  status: 'A' | 'M' | 'D' | 'T'
  additions: number
  deletions: number
}

/** One file a chat worktree changed, with its unified diff (WS24-13). */
export interface WorktreeFileChange extends AppliedFile {
  patch: string
}

/** Totals of what a worktree changed since it branched (WS9-28). */
export interface WorktreeChurn {
  files: number
  additions: number
  deletions: number
}

/** Why a worktree is still there after its work was brought over. */
export interface WorktreeKept {
  /**
   * `new-changes`: it holds work that was not brought over. `nested-worktrees`: other worktrees are
   * inside its folder. `refused`: git would not remove it.
   */
  reason: 'new-changes' | 'nested-worktrees' | 'refused'
  /** Git's own words for `refused`. For `nested-worktrees`, which ones and what to do. */
  detail?: string
}

/**
 * Outcome of applying a chat worktree to the checkout's index. On success the
 * changes are staged and uncommitted, and the worktree and its branch are gone
 * unless `kept` says why not.
 * A refusal leaves both the checkout and the worktree untouched:
 * - `conflict`: the worktree's changes conflict with the checkout's HEAD.
 * - `dirty-overlap`: the checkout has uncommitted changes (staged, unstaged or
 *   untracked) to paths the worktree also changes.
 */
export type WorktreeApplyResult =
  | { ok: true; files: AppliedFile[]; kept?: WorktreeKept }
  | { ok: false; reason: 'conflict' | 'dirty-overlap'; files: string[]; error: string }

/** Outcome of merging a worktree's branch into the checkout, clean-up included. */
export interface WorktreeMergeResult {
  success: boolean
  /** False on success means there was nothing to bring over. */
  merged: boolean
  error?: string
  /** The merge was undone because it conflicts, so the user has to resolve it. */
  conflict?: boolean
  /** Set when the merge succeeded but the worktree and its branch were not removed. */
  kept?: WorktreeKept
}
