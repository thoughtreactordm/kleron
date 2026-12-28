// Shapes for the fs:move, fs:copy and staged-delete IPC, shared by the Explorer and Prose.

/**
 * On a name clash in the target folder: `fail` changes nothing and reports the clashing names;
 * `replace` sends the existing entry to the OS trash, then writes; `keepBoth` writes under the
 * next free `name_001.ext`, as fs:duplicate does; `skip` leaves that source where it is.
 */
export type FileCollisionPolicy = 'fail' | 'replace' | 'keepBoth' | 'skip'

/**
 * The `EISDIR` reason main puts in its read error. The renderer matches this exact phrase to skip
 * folders silently, so build the message from it in main and match it in the renderer; never copy
 * the literal.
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
 * What fs:exists answers. It never throws: a path outside every live space root and app root
 * reports `exists: false` with a `reason`, so callers can tell "outside the workspace" apart from
 * "missing".
 */
export interface FsExistsResult {
  exists: boolean
  reason?: 'outside-workspace' | 'no-workspace'
}

/**
 * Largest text a review load reads by itself, from disk or git. Review loads read files nobody
 * opened and decode each whole in the main process, so large files are left out, and binaries at
 * any size. Main enforces it; a file the user opens by hand is read without a limit.
 */
export const MAX_REVIEW_FILE_BYTES = 10 * 1024 * 1024

/** How much of a file's start is checked for a NUL byte; mirrors git's own binary check. */
export const BINARY_SNIFF_BYTES = 8000

/**
 * A text read capped at `MAX_REVIEW_FILE_BYTES`. `missing` is a file that is not there
 * (fs:readFileCapped only); `too-large` and `binary` (a NUL within the first `BINARY_SNIFF_BYTES`)
 * mean nothing was returned, and review loads leave out both.
 */
export type CappedRead =
  | { status: 'ok'; content: string }
  | { status: 'missing' }
  | { status: 'too-large' }
  | { status: 'binary' }
