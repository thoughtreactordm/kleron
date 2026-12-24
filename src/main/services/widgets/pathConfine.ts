// Pure path confinement, kept free of electron so it can be unit-tested. `confineToDir` rejects
// `..` and absolute paths lexically; `confineRealPath` also follows symlinks, so a link planted in
// a widget folder cannot point the jail at the rest of the disk.

import * as fs from 'fs'
import * as path from 'path'

/** Absolute `path.resolve(baseDir, rel)` if it stays within baseDir, else null. */
export function confineToDir(baseDir: string, rel: string): string | null {
  if (typeof rel !== 'string' || rel.length === 0) return null
  const abs = path.resolve(baseDir, rel)
  if (!isWithin(baseDir, abs)) return null
  return abs
}

/**
 * Symlink-aware confinement of `rel` to `path.join(root, sub)`. `root` may be a link; below it, a
 * link out of `root/sub`, a `sub` that is a link, or a dangling link is rejected, since writing
 * through a dangling link would create its target wherever it points. Returns the real path, or
 * null.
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
