/** One file an Apply staged into the checkout. */
export interface AppliedFile {
  path: string
  /** `A` added, `M` modified, `D` deleted, `T` type change. */
  status: 'A' | 'M' | 'D' | 'T'
  additions: number
  deletions: number
}

/** One file a chat worktree changed, with its unified diff. */
export interface WorktreeFileChange extends AppliedFile {
  patch: string
}

/** Totals of what a worktree changed since it branched. */
export interface WorktreeChurn {
  files: number
  additions: number
  deletions: number
}

/**
 * Applies a chat worktree to the checkout index. On success the changes are staged, uncommitted,
 * and the worktree and branch are removed. A refusal leaves both untouched: `conflict` clashes
 * with HEAD; `dirty-overlap` means uncommitted checkout changes touch the same paths.
 */
export type WorktreeApplyResult =
  | { ok: true; files: AppliedFile[] }
  | { ok: false; reason: 'conflict' | 'dirty-overlap'; files: string[]; error: string }
