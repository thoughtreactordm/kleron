// util/workspaceFiles.ts — Kleron-owned files placed in a run's working
// directory for the length of the run (agy's `.agents/hooks.json`, WS40-9).
// Hidden from git through `.git/info/exclude`, never clobbering the user's own
// files, and removed again when the run ends. Electron-free.

import { execFile } from 'child_process'
import { promises as fs } from 'fs'
import { dirname, isAbsolute, resolve } from 'path'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

/** Workspace hook files a live run owns, so a second run can't replace them. */
const liveWorkspaceFiles = new Set<string>()

/** Add `entry` to the repo's `.git/info/exclude` (worktree-aware). Skipped outside a repo. */
export async function excludeFromGit(cwd: string, entry: string): Promise<void> {
  let excludePath: string
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', '--git-path', 'info/exclude'], {
      cwd
    })
    excludePath = stdout.trim()
  } catch {
    return
  }
  if (!excludePath) return
  if (!isAbsolute(excludePath)) excludePath = resolve(cwd, excludePath)
  const current = await fs.readFile(excludePath, 'utf-8').catch(() => '')
  if (current.split(/\r?\n/).some((line) => line.trim() === entry)) return
  await fs.mkdir(dirname(excludePath), { recursive: true })
  const sep = current === '' || current.endsWith('\n') ? '' : '\n'
  await fs.appendFile(excludePath, `${sep}${entry}\n`, 'utf-8')
}

/**
 * Write a recipe's workspace files into `cwd` and return their remover. A
 * file already there is replaced only when it is a leftover of an ended
 * Kleron run (it names `marker`); anything else is the user's and refuses the
 * run, as does a file a live run still owns. The remover deletes a file only
 * while it still holds what was written, then its folder if that is empty.
 */
export async function placeWorkspaceFiles(
  cwd: string,
  files: Record<string, string>,
  marker: string
): Promise<() => Promise<void>> {
  const placed: { file: string; content: string }[] = []
  const remove = async (): Promise<void> => {
    for (const { file, content } of placed.splice(0)) {
      liveWorkspaceFiles.delete(file)
      const now = await fs.readFile(file, 'utf-8').catch(() => undefined)
      if (now === content) await fs.rm(file, { force: true })
      await fs.rmdir(dirname(file)).catch(() => {})
    }
  }
  try {
    for (const [rel, content] of Object.entries(files)) {
      const file = resolve(cwd, rel)
      if (liveWorkspaceFiles.has(file)) throw new Error(`another Kleron run is using ${rel}`)
      const existing = await fs.readFile(file, 'utf-8').catch(() => undefined)
      if (existing !== undefined && !existing.includes(marker))
        throw new Error(`${rel} already exists in ${cwd} and is not Kleron's`)
      await excludeFromGit(cwd, `${rel.split(/[\\/]/)[0]}/`)
      await fs.mkdir(dirname(file), { recursive: true })
      await fs.writeFile(file, content, 'utf-8')
      liveWorkspaceFiles.add(file)
      placed.push({ file, content })
    }
  } catch (err) {
    await remove()
    throw err
  }
  return remove
}
