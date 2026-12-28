// Shared walk/watch exclusion: built-in `ALWAYS_IGNORED`, then the project's `.gitignore` and
// `.git/info/exclude`. On Windows a stat of any `.asar` pins it for the process lifetime (EBUSY on
// electron-builder), so skip the ancestor directory; see scripts/check-asar-lock.cjs.

import fs from 'fs'
import path from 'path'
import ignore, { type Ignore } from 'ignore'
import { isWithinProjectRoot } from './pathConfinement'

/**
 * Directory names never worth walking, whatever `.gitignore` says. Gitignore syntax, so each
 * matches at any depth unless anchored with a leading slash.
 */
export const ALWAYS_IGNORED: readonly string[] = [
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  'vendor',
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
  'target',
  '.gradle',
  '__pycache__',
  '.venv',
  'venv',
  '.cache',
  '.turbo',
  '.vite',
  '.parcel-cache',
  'coverage',
  '.nyc_output',
  // Stops a walker descending into an archive, which Electron's shim otherwise presents as a
  // directory. It does not stop the archive being pinned, since the directory read that found it
  // already stat'd it; only excluding an ancestor directory prevents that.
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
 * The rules are read once: a `.gitignore` edited while the project is open takes effect only after
 * it is reopened.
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

export { withoutAsar } from './pathConfinement'
