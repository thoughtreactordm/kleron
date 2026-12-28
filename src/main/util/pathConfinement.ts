import { foldPathCase } from '@shared/platform'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Lexical check that `candidate` (absolute or relative to `root`) resolves inside `root`,
 * case-insensitive on win32. Behind `.kleronignore` matching and delegate read checks. Writers
 * should also use `isRealPathWithinRoot`.
 */
export function isWithinProjectRoot(root: string, candidate: string): boolean {
  if (!candidate.trim()) return true
  // Fold case before resolving on win32, where the filesystem is
  // case-insensitive — a candidate that differs from `root` only in case
  // (`C:\Proj` vs `c:\proj`) still resolves inside it.
  const foldedRoot = foldPathCase(root)
  const foldedCandidate = foldPathCase(candidate)
  const abs = path.resolve(foldedRoot, foldedCandidate)
  const rel = path.relative(foldedRoot, abs)
  return !(rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel))
}

/** Symlink hops followed before giving up (a loop, or an absurd chain). */
const MAX_LINK_HOPS = 40

/**
 * Real path of `p` with symlinks and junctions resolved. A missing path resolves through its
 * nearest existing ancestor. A dangling link resolves to its target, since writing through the link
 * creates it there. A link loop returns `null`, which callers treat as outside.
 */
export function realpathOrAncestor(p: string): string | null {
  // With Electron's asar shim disabled, so neither `fs.realpathSync.native`
  // nor `readLinkOrNull` (fs.lstatSync/fs.readlinkSync) ever opens an `.asar`
  // archive and pins it. See the note in projectIgnore.ts.
  return withoutAsar(() => {
    const missing: string[] = []
    let current = path.resolve(p)
    let hops = 0
    for (;;) {
      try {
        return path.join(fs.realpathSync.native(current), ...missing.reverse())
      } catch {
        const target = readLinkOrNull(current)
        if (target !== null) {
          if (++hops > MAX_LINK_HOPS) return null
          current = path.resolve(path.dirname(current), target)
          continue
        }
        const parent = path.dirname(current)
        if (parent === current) return path.resolve(p)
        missing.push(path.basename(current))
        current = parent
      }
    }
  })
}

function readLinkOrNull(p: string): string | null {
  try {
    return fs.lstatSync(p).isSymbolicLink() ? fs.readlinkSync(p) : null
  } catch {
    // nothing at this path, so there is no link target to read
    return null
  }
}

/**
 * Runs `fn` with Electron's asar `fs` patching off, then restores it. Wrap code that stats project
 * paths, since a stat of a `.asar` pins the archive. Keep it synchronous: `process.noAsar` is
 * process-global, so holding it across an `await` breaks other main-process reads.
 */
export function withoutAsar<T>(fn: () => T): T {
  const previous = process.noAsar
  process.noAsar = true
  try {
    return fn()
  } finally {
    process.noAsar = previous
  }
}

/**
 * `isWithinProjectRoot` on real paths. A symlink or junction inside `root`
 * whose target is outside it is refused, and an alias of the root (macOS
 * `/var` vs `/private/var`) is accepted.
 */
export function isRealPathWithinRoot(root: string, candidate: string): boolean {
  if (!candidate.trim()) return true
  const realRoot = realpathOrAncestor(root)
  const realCandidate = realpathOrAncestor(path.resolve(root, candidate))
  if (realRoot === null || realCandidate === null) return false
  return isWithinProjectRoot(realRoot, realCandidate)
}

const loggedLinkReads = new Set<string>()

/**
 * Read-side check for delegate file tools: inside on either the lexical or the real path, so a
 * worktree's junctioned `node_modules` stays readable. A read that passes only lexically goes
 * through a link leaving the root, so it is logged once per path.
 */
export function isReadableWithinRoot(root: string, candidate: string): boolean {
  const real = isRealPathWithinRoot(root, candidate)
  if (real) return true
  if (!isWithinProjectRoot(root, candidate)) return false
  const abs = path.resolve(root, candidate)
  if (!loggedLinkReads.has(abs) && loggedLinkReads.size < 1000) {
    loggedLinkReads.add(abs)
    console.info(
      `[delegate-confine] read through a link that leaves the project: ${abs} -> ${realpathOrAncestor(abs) ?? '(link loop)'}`
    )
  }
  return true
}
