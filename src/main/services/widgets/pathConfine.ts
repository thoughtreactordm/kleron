// =============================================================================
// pathConfine — pure filesystem confinement (no electron; testable in vitest).
// =============================================================================
// Resolves `rel` under `baseDir` and returns the absolute path only when it
// stays inside `baseDir`; otherwise null. Traversal (`..`), absolute paths, and
// symlink-shaped escapes at the string level are rejected. Kept electron-free so
// the jail logic can be unit-tested directly (widgetPaths wraps it with the
// app-derived widget/data directories).
// =============================================================================

import * as path from 'path'

/** Absolute `path.join(baseDir, rel)` if it stays within baseDir, else null. */
export function confineToDir(baseDir: string, rel: string): string | null {
  if (typeof rel !== 'string' || rel.length === 0) return null
  const abs = path.resolve(baseDir, rel)
  if (abs !== baseDir && !abs.startsWith(baseDir + path.sep)) return null
  return abs
}
