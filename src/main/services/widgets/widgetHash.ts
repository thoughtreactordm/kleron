// =============================================================================
// widgetHash — content hash of a project widget folder (WS3-20, spec W4).
// =============================================================================
// Trust in a project-local widget (`.kleron/widgets/<id>/` in a repo) is pinned
// to a hash of everything in its folder: a pull that changes any file asks the
// user again. Kept electron-free so it can be unit-tested directly.
//
// The walk is confined like the protocol's reads (pathConfine.ts): a symlink
// that leads out of the folder, a dangling one, or a symlinked folder fails the
// whole widget instead of being hashed or skipped, so what was hashed is
// exactly what can be served. Size caps keep a stray `node_modules` from
// stalling the main process.
// =============================================================================

import { createHash } from 'crypto'
import * as fs from 'fs'
import * as path from 'path'

/** Most files a project widget folder may hold. */
export const MAX_WIDGET_FILES = 1000
/** Most bytes a project widget folder may hold. */
export const MAX_WIDGET_BYTES = 16 * 1024 * 1024

interface WalkedFile {
  /** Folder-relative, `/`-separated. */
  rel: string
  /** The real path to read. */
  abs: string
  size: number
  mtimeMs: number
}

export type FolderWalk = { ok: true; files: WalkedFile[] } | { ok: false; error: string }

export type FolderHash =
  { ok: true; hash: string; signature: string } | { ok: false; error: string }

function isWithin(dir: string, abs: string): boolean {
  return abs === dir || abs.startsWith(dir + path.sep)
}

/**
 * List every file under `dir` (the real path of a widget folder), sorted.
 * Fails on a symlink out of the folder, a dangling or folder symlink, or a
 * folder past the caps.
 */
export function walkWidgetFolder(dir: string): FolderWalk {
  let realDir: string
  try {
    realDir = fs.realpathSync(dir)
  } catch {
    // surfaced: a folder that vanished mid-scan is reported as unreadable
    return { ok: false, error: 'the widget folder could not be read' }
  }
  const files: WalkedFile[] = []
  let bytes = 0
  const stack: string[] = ['']
  while (stack.length > 0) {
    const relDir = stack.pop() as string
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(path.join(realDir, relDir), { withFileTypes: true })
    } catch {
      // surfaced: an unreadable subfolder fails the widget rather than hashing less
      return { ok: false, error: `"${relDir || '.'}" could not be read` }
    }
    for (const entry of entries) {
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name
      const abs = path.join(realDir, rel)
      if (entry.isDirectory()) {
        stack.push(rel)
        continue
      }
      let target = abs
      if (entry.isSymbolicLink()) {
        try {
          target = fs.realpathSync(abs)
        } catch {
          // surfaced: a dangling link fails the widget
          return { ok: false, error: `symlink "${rel}" points nowhere` }
        }
        if (!isWithin(realDir, target)) {
          return { ok: false, error: `symlink "${rel}" points outside the widget folder` }
        }
      }
      let stat: fs.Stats
      try {
        stat = fs.statSync(target)
      } catch {
        // surfaced: a file that vanished mid-scan fails the widget
        return { ok: false, error: `"${rel}" could not be read` }
      }
      if (stat.isDirectory()) {
        return { ok: false, error: `symlinked folder "${rel}" isn't allowed in a project widget` }
      }
      if (!stat.isFile()) continue
      bytes += stat.size
      files.push({ rel, abs: target, size: stat.size, mtimeMs: stat.mtimeMs })
      if (files.length > MAX_WIDGET_FILES) {
        return { ok: false, error: `the widget folder has more than ${MAX_WIDGET_FILES} files` }
      }
      if (bytes > MAX_WIDGET_BYTES) {
        return { ok: false, error: 'the widget folder is larger than 16 MB' }
      }
    }
  }
  files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))
  return { ok: true, files }
}

/** A cheap fingerprint of a walk (names, sizes, mtimes): reading nothing. */
export function walkSignature(files: readonly WalkedFile[]): string {
  return files.map((f) => `${f.rel}\0${f.size}\0${f.mtimeMs}`).join('\n')
}

/**
 * Hash the files of a walk: sha256 over each file's name and bytes. `null`
 * when a file can't be read any more.
 */
export function hashWalk(files: readonly WalkedFile[]): string | null {
  const hash = createHash('sha256')
  for (const file of files) {
    let bytes: Buffer
    try {
      bytes = fs.readFileSync(file.abs)
    } catch {
      // the caller reports the folder as changed or unreadable
      return null
    }
    hash.update(file.rel)
    hash.update('\0')
    hash.update(String(bytes.length))
    hash.update('\0')
    hash.update(bytes)
  }
  return hash.digest('hex')
}

/** Walk and hash a widget folder. */
export function hashWidgetFolder(dir: string): FolderHash {
  const walk = walkWidgetFolder(dir)
  if (!walk.ok) return walk
  const hash = hashWalk(walk.files)
  if (!hash) return { ok: false, error: 'a file changed while it was being read' }
  return { ok: true, hash, signature: walkSignature(walk.files) }
}

/**
 * Re-checks a trusted folder against its pinned hash. The walk (stat only)
 * runs on every check; the bytes are re-read only when a name, size or mtime
 * moved, and a check within `ttlMs` of the last pass is skipped, so the
 * protocol's burst of requests for one load costs one walk.
 */
export class TrustedFolder {
  private signature: string | null = null
  private checkedAt = 0

  constructor(
    readonly dir: string,
    readonly trustedHash: string,
    private readonly ttlMs = 1000,
    private readonly now: () => number = () => Date.now()
  ) {}

  /** Whether the folder still hashes to `trustedHash`. */
  matches(): boolean {
    if (this.signature !== null && this.now() - this.checkedAt < this.ttlMs) return true
    const walk = walkWidgetFolder(this.dir)
    if (!walk.ok) return false
    const signature = walkSignature(walk.files)
    if (signature !== this.signature) {
      if (hashWalk(walk.files) !== this.trustedHash) return false
      this.signature = signature
    }
    this.checkedAt = this.now()
    return true
  }
}
