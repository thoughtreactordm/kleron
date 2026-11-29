// =============================================================================
// Project ignore rules — one shared answer to "should we walk/watch this path?"
// =============================================================================
// Every unbounded traversal of an opened project (the file watcher, the file
// listing fallback) funnels through here so a directory excluded for one is
// excluded for all. Two layers, deliberately redundant:
//
//   1. `ALWAYS_IGNORED` — a floor of build/tooling output that holds even in a
//      project with no .gitignore, or one that tracks its build output.
//   2. The project's own `.gitignore` (plus `.git/info/exclude`), which is the
//      only rule set that knows about a given project's real output dirs.
//
// Beyond the obvious cost of walking build output, this carries a correctness
// requirement on Windows. Electron patches `fs` to be asar-aware, and a patched
// `fs.stat`/`fs.lstat` on ANY path ending in `.asar` opens the archive and
// caches its file descriptor in a process-global cache that is never evicted.
// A walker that stats a vendored `default_app.asar` therefore pins that file for
// the lifetime of the Kleron process, and the project's own `electron-builder`
// run then fails with EBUSY when it tries to move its output into place.
//
// See `scripts/check-asar-lock.cjs` for the executable proof of that mechanism,
// and the note on `.asar` in ALWAYS_IGNORED for why excluding the ARCHIVE is not
// sufficient — only excluding an ancestor DIRECTORY is.
// =============================================================================

import fs from 'fs'
import path from 'path'
import ignore, { type Ignore } from 'ignore'
import { isWithinProjectRoot } from './pathConfinement'

/**
 * Directory names never worth walking, whatever `.gitignore` says. Gitignore
 * syntax, so each matches at any depth unless anchored with a leading slash.
 *
 * `dist`, `build` and `out` were already excluded by the file watcher before
 * this module existed; the rest close the same hole for other toolchains.
 */
export const ALWAYS_IGNORED: readonly string[] = [
  // VCS + package manager
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  'vendor',
  // JS/TS build output
  'dist',
  'build',
  'out',
  'release',
  '.next',
  '.nuxt',
  '.output',
  '.svelte-kit',
  '.angular',
  '.expo',
  'storybook-static',
  // Other toolchains
  'target',
  '.gradle',
  '__pycache__',
  '.venv',
  'venv',
  // Caches and reports
  '.cache',
  '.turbo',
  '.vite',
  '.parcel-cache',
  'coverage',
  '.nyc_output',
  // Asar archives. NOTE: this stops a walker DESCENDING into an archive (which
  // Electron's shim otherwise presents as a real directory, so a watcher
  // registers a watch on every file inside it). It does NOT stop the archive
  // being pinned — by the time any filter runs, the entry has already been
  // stat'd by the directory read that discovered it. Only excluding an ancestor
  // directory prevents that. Kept because the descent is a real cost of its own.
  '*.asar'
]

/** The files whose rules are layered on top of {@link ALWAYS_IGNORED}, in order. */
const IGNORE_FILES = ['.gitignore', path.join('.git', 'info', 'exclude')]

export interface ProjectIgnore {
  /** True when `absPath` must not be walked or watched. */
  ignores(absPath: string): boolean
  /** Which rule sets were actually loaded — for the startup log. */
  readonly sources: readonly string[]
}

/**
 * Build the ignore predicate for `projectPath`.
 *
 * The rules are read once. A `.gitignore` edited while the project is open does
 * not take effect until the project is reopened, which is the same staleness
 * the hard-coded list always had.
 */
export function createProjectIgnore(projectPath: string): ProjectIgnore {
  const root = path.resolve(projectPath)
  const sources: string[] = ['built-in']
  const ig: Ignore = ignore().add(ALWAYS_IGNORED as string[])

  for (const rel of IGNORE_FILES) {
    let contents: string
    try {
      contents = fs.readFileSync(path.join(root, rel), 'utf-8')
    } catch {
      // Absent, or unreadable — neither is exceptional.
      continue
    }
    ig.add(contents)
    sources.push(rel.replace(/\\/g, '/'))
  }

  return {
    sources,
    ignores(absPath: string): boolean {
      const rel = path.relative(root, absPath)
      // The root itself (''), and anything outside it, is not ours to exclude.
      if (!rel || !isWithinProjectRoot(root, absPath)) {
        return false
      }
      const posix = rel.replace(/\\/g, '/')
      // Both forms: a `release/` rule is directory-only and does not match the
      // bare `release` a walker hands us for the directory entry itself.
      return ig.ignores(posix) || ig.ignores(`${posix}/`)
    }
  }
}

/**
 * True when any component of `filePath` is an asar archive — i.e. when a
 * `stat`/`lstat`/`readFile` of it would be intercepted by Electron's shim and
 * pin the archive. Cheap enough to sit in front of a stat in a hot loop.
 */
export function hasAsarSegment(filePath: string): boolean {
  return filePath.split(/[/\\]/).some((segment) => segment.toLowerCase().endsWith('.asar'))
}

/**
 * Run `fn` with Electron's asar `fs` patching disabled, restoring the previous
 * value afterwards.
 *
 * Use this around code that STATS arbitrary project paths. A stat of a `.asar`
 * path is what pins the archive (see the module header); with the shim off, the
 * same call reports the archive as the plain file it is on disk and opens
 * nothing.
 *
 * Deliberately narrow and synchronous: `process.noAsar` is process-global, so
 * holding it across an `await` would expose unrelated main-process code — the
 * language-server loader reading out of Kleron's own `app.asar`, for one — to a
 * window where its reads fail.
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
