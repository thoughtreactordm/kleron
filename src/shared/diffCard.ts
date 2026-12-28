/**
 * Shapes for the end-of-turn diff card. Main captures the card under size caps; the renderer
 * stores and renders it.
 */

/**
 * Why a file's patch is left out; its path and counts stay, and the full diff opens from git.
 * `size`: over the per-file cap or out of card budget. `generated`: lockfile, minified bundle or
 * `.kleron/artifacts/` version. `count`: more files changed than the card shows patches for.
 */
export type DiffTruncation = 'size' | 'generated' | 'count'

export interface DiffCardFile {
  filePath: string
  /** Unified diff for the file. Empty when `truncated` is set. */
  patch: string
  additions: number
  deletions: number
  truncated?: DiffTruncation
}

/** Files left off the card entirely, after its size budget ran out. */
export interface DiffOmitted {
  files: number
  additions: number
  deletions: number
}

export interface DiffPatchResult {
  files: DiffCardFile[]
  omitted?: DiffOmitted
  /** The baseline commit is no longer in the repo, so no diff could be taken. */
  baseMissing?: boolean
}
