// git/gitDirs.ts — the git dirs of the checkout a path is in, read from disk.
import fs from 'fs'
import path from 'path'
import { recordDiagnostic } from '../diagnostics/record'
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'

const gitDirDrops = createRepeatCollapser(60_000)
function gitDirDrop(context: string, err?: unknown, data?: Record<string, unknown>): void {
  const { report, repeats } = gitDirDrops(context, Date.now())
  if (!report) return
  recordDiagnostic({
    level: 'debug',
    tag: 'git:probe',
    msg: 'a best-effort probe failed; using the fallback',
    data: {
      context,
      ...data,
      ...(repeats ? { repeats } : {}),
      ...(err !== undefined ? { error: serializeError(err) } : {})
    }
  })
}

export interface GitDirs {
  root: string

  gitDir: string

  commonDir: string
}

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
