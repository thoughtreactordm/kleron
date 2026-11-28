/**
 * Shapes for the end-of-turn diff card (WS20-12). Main captures the card under
 * size caps (`src/main/git/diffCapture.ts`); the renderer stores and renders it.
 */

/**
 * Why a file's patch was left out of the card. The file's path and line counts
 * are still kept, and its full diff can be opened from git on demand.
 * - `size`: the patch is over the per-file cap, or the card's size budget ran out.
 * - `generated`: a lockfile, minified bundle or `.kleron/artifacts/` version.
 * - `count`: the turn changed more files than the card shows patches for.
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
