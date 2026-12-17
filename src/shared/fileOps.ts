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

/**
 * The `EISDIR` reason main puts in its user-facing read error
 * (`"<name>" is a folder, not a file. …`). The renderer matches this exact
 * phrase to skip folders silently, so it lives here once: build the message
 * from it in main and match it in the renderer, never copy the literal twice.
 */
export const FOLDER_NOT_FILE_REASON = 'is a folder, not a file.'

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

/**
 * The largest text a review load reads by itself, from disk or from git. Review
 * loads (the Git panel's queue, an agent's exit review, a worktree review) read
 * files nobody asked to open, and each is decoded whole into one string in the
 * main process, so a large log is left out (binaries are left out at any size,
 * see {@link CappedRead}). Main enforces it: a file the user opens by hand is
 * read without a limit.
 */
export const MAX_REVIEW_FILE_BYTES = 10 * 1024 * 1024

/** How much of a file's start is checked for a NUL byte; mirrors git's own binary check. */
export const BINARY_SNIFF_BYTES = 8000

/**
 * A text read capped at {@link MAX_REVIEW_FILE_BYTES}. `missing` is a file that
 * is not there (fs:readFileCapped only); `too-large` and `binary` (a NUL within
 * the first {@link BINARY_SNIFF_BYTES}) mean nothing was returned. Review loads
 * leave out both.
 */
export type CappedRead =
  | { status: 'ok'; content: string }
  | { status: 'missing' }
  | { status: 'too-large' }
  | { status: 'binary' }
