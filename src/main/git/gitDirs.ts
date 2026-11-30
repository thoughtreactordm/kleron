// git/gitDirs.ts — the git dirs of the checkout a path is in, read from disk.
// Synchronous and spawns nothing, so a session start or a spawn can ask on
// every turn. Electron-free.

import fs from 'fs'
import path from 'path'

export interface GitDirs {
  /** The checkout's top folder: the one holding `.git`. */
  root: string
  /** Its own git dir: `<root>/.git` for a main checkout, `<repo>/.git/worktrees/<id>` for a linked worktree. */
  gitDir: string
  /** The repo's shared git dir. The same as `gitDir` in a main checkout. */
  commonDir: string
}

/**
 * The checkout `cwd` is in, found by walking up to the nearest `.git`. A
 * folder there is a main checkout. A file is a linked worktree, whose
 * `gitdir:` line names its private git dir. Null outside a checkout, or when
 * the worktree's `.git` file can't be read.
 */
export function gitDirsOf(cwd: string | undefined): GitDirs | null {
  if (!cwd) return null
  let dir = path.resolve(cwd)
  for (;;) {
    const dotGit = path.join(dir, '.git')
    let stat: fs.Stats | undefined
    try {
      stat = fs.statSync(dotGit)
    } catch {
      // Not here: look one folder up.
    }
    if (stat?.isDirectory()) return { root: dir, gitDir: dotGit, commonDir: dotGit }
    if (stat?.isFile()) return linkedWorktreeDirs(dir, dotGit)
    const parent = path.dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

function linkedWorktreeDirs(root: string, dotGit: string): GitDirs | null {
  let gitDir: string
  try {
    const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'))
    if (!m) return null
    gitDir = path.resolve(root, m[1].trim())
  } catch {
    // .git file unreadable: not a usable linked worktree, so report no git dirs
    return null
  }
  let commonDir = path.resolve(gitDir, '..', '..')
  try {
    commonDir = path.resolve(gitDir, fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim())
  } catch {
    // Older layouts have no `commondir`: `<common>/worktrees/<id>` it is.
  }
  return { root, gitDir, commonDir }
}
