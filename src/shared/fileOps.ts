// =============================================================================
// File operations (WS29-2) — shapes for the fs:move / fs:copy / staged-delete
// IPC shared by the Explorer and Prose.
// =============================================================================

/**
 * What to do when a target folder already has an entry by the same name.
 * - `fail`: change nothing and report the clashing names, so the caller can ask.
 * - `replace`: send the existing entry to the OS trash, then write.
 * - `keepBoth`: write under the next free `name_001.ext` name, as fs:duplicate does.
 * - `skip`: leave that source where it is.
 */
export type FileCollisionPolicy = 'fail' | 'replace' | 'keepBoth' | 'skip'

export interface FileTransferOptions {
  onCollision?: FileCollisionPolicy
}

export interface FileTransferResult {
  /** Entries written, in source order. `to` differs from the plain target under `keepBoth`. */
  done: { from: string; to: string }[]
  /** Sources left alone by `skip`. */
  skipped: string[]
  /** With `fail`: the names that already exist in the target folder. Nothing was written. */
  conflicts: string[]
}

export interface StagedDelete {
  stageId: string
  /** The original paths, now in the holding folder. */
  paths: string[]
}

/**
 * What fs:exists answers (WS26-4). It never throws: a path outside every live
 * space root and app root reports `exists: false` with a `reason`, so callers
 * can tell "outside the workspace" apart from "missing".
 */
export interface FsExistsResult {
  exists: boolean
  reason?: 'outside-workspace' | 'no-workspace'
}
