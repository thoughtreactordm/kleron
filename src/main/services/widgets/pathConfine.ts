// =============================================================================
// pathConfine — pure filesystem confinement (no electron; testable in vitest).
// =============================================================================
// Resolves `rel` under `baseDir` and returns the absolute path only when it
// stays inside `baseDir`; otherwise null. Traversal (`..`) and absolute paths
// are rejected lexically by `confineToDir`; `confineRealPath` additionally
// follows symlinks so a link planted inside a widget folder cannot point the
// jail at the rest of the disk. Kept electron-free so the jail logic can be
// unit-tested directly (widgetPaths wraps it with the app-derived widget/data
// directories).
// =============================================================================

import * as fs from 'fs'
import * as path from 'path'

/** Absolute `path.join(baseDir, rel)` if it stays within baseDir, else null. */
export function confineToDir(baseDir: string, rel: string): string | null {
  if (typeof rel !== 'string' || rel.length === 0) return null
  const abs = path.resolve(baseDir, rel)
  if (!isWithin(baseDir, abs)) return null
  return abs
}

/**
 * Symlink-aware confinement of `rel` to `path.join(root, sub)`.
 *
 * `root` is trusted as-is: it may itself be a link (a widget folder symlinked
 * into `~/.kleron/widgets` while it is developed elsewhere). Everything below
 * it is resolved, so a link inside `root` that leads out of `root/sub` — or a
 * `sub` that is itself a link — is rejected, as is a dangling link (writing
 * through one would create its target wherever it points).
 *
 * Returns the resolved real path to operate on, or null.
 */
export function confineRealPath(root: string, sub: string, rel: string): string | null {
  const jail = path.join(root, sub)
  const abs = confineToDir(jail, rel)
  if (!abs) return null

  let realRoot: string
  try {
    realRoot = fs.realpathSync(root)
  } catch {
    // Nothing exists below a missing root, so there is no link to follow.
    return abs
  }

  const realAbs = realpathAllowMissing(abs)
  if (realAbs === null) return null
  return isWithin(path.join(realRoot, sub), realAbs) ? realAbs : null
}

function isWithin(dir: string, abs: string): boolean {
  return abs === dir || abs.startsWith(dir + path.sep)
}

/**
 * `realpath` of `p` where the tail may not exist yet (a file about to be
 * written): the deepest existing ancestor is resolved and the missing names are
 * re-appended. Null when a missing name is actually a dangling symlink.
 */
function realpathAllowMissing(p: string): string | null {
  const missing: string[] = []
  let current = p
  for (;;) {
    try {
      return path.join(fs.realpathSync(current), ...missing)
    } catch {
      // path (or its tail) does not exist yet: resolve the nearest existing ancestor instead
      if (isSymlink(current)) return null
      const parent = path.dirname(current)
      if (parent === current) return p
      missing.unshift(path.basename(current))
      current = parent
    }
  }
}

function isSymlink(p: string): boolean {
  try {
    return fs.lstatSync(p).isSymbolicLink()
  } catch {
    // nothing at this path, so it is not a symlink
    return false
  }
}
