// The git dirs of the checkout a path is in, read from disk. Spawns nothing, so a session start
// can ask on every turn. Electron-free.
import fs from 'fs'
import path from 'path'
import { createDropRecorder } from '../diagnostics/record'

const gitDirDrop = createDropRecorder('git:probe')

export interface GitDirs {
  root: string

  gitDir: string

  commonDir: string
}

/**
 * A `.git` folder is a main checkout. A `.git` file is a linked worktree, whose `gitdir:` line
 * names its private git dir.
 */
export function gitDirsOf(cwd: string | undefined): GitDirs | null {
  if (!cwd) return null
  let dir = path.resolve(cwd)
  for (;;) {
    const dotGit = path.join(dir, '.git')
    let stat: fs.Stats | undefined
    try {
      stat = fs.statSync(dotGit)
    } catch (err) {
      gitDirDrop('gitDirs.ts:statSync', err)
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
  } catch (err) {
    gitDirDrop('gitDirs.ts:trim', err)
    // .git file unreadable: not a usable linked worktree, so report no git dirs
    return null
  }
  let commonDir = path.resolve(gitDir, '..', '..')
  try {
    commonDir = path.resolve(gitDir, fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim())
  } catch (err) {
    gitDirDrop('gitDirs.ts:trim', err)
  }
  return { root, gitDir, commonDir }
}
