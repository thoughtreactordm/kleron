// util/workspaceFiles.ts — Kleron-owned files placed in a run's working
// directory for the length of the run (agy's `.agents/hooks.json`, WS40-9).
// Hidden from git through `.git/info/exclude`, never clobbering the user's own
// files, and removed again when the run ends. Electron-free.

import { execFile } from 'child_process'
import { promises as fs } from 'fs'
import { dirname, isAbsolute, resolve } from 'path'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

/**
 * Workspace files live runs own, with what they hold and how many runs hold
 * it. A second run asking for the same content shares the file (every agy
 * chat writes the same hooks.json); different content is refused.
 */
const liveWorkspaceFiles = new Map<
  string,
  { content: string; refs: number; ready: Promise<void> }
>()

/** Add `entry` to the repo's `.git/info/exclude` (worktree-aware). Skipped outside a repo. */
export async function excludeFromGit(cwd: string, entry: string): Promise<void> {
  let excludePath: string
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', '--git-path', 'info/exclude'], {
      cwd
    })
    excludePath = stdout.trim()
  } catch {
    // not a git repo (or git missing): nothing to exclude
    return
  }
  if (!excludePath) return
  if (!isAbsolute(excludePath)) excludePath = resolve(cwd, excludePath)
  const current = await fs.readFile(excludePath, 'utf-8').catch(() => '') // no exclude file yet: start empty
  if (current.split(/\r?\n/).some((line) => line.trim() === entry)) return
  await fs.mkdir(dirname(excludePath), { recursive: true })
  const sep = current === '' || current.endsWith('\n') ? '' : '\n'
  await fs.appendFile(excludePath, `${sep}${entry}\n`, 'utf-8')
}

/**
 * Write a recipe's workspace files into `cwd` and return their remover. A
 * file already there is replaced only when it is a leftover of an ended
 * Kleron run (it names `marker`); anything else is the user's and refuses the
 * run. A file a live run owns is shared when the content is the same and
 * refused when it differs. The last remover deletes a file only while it
 * still holds what was written, then its folder if that is empty.
 */
export async function placeWorkspaceFiles(
  cwd: string,
  files: Record<string, string>,
  marker: string
): Promise<() => Promise<void>> {
  const placed: { file: string; content: string }[] = []
  const remove = async (): Promise<void> => {
    for (const { file, content } of placed.splice(0)) {
      const live = liveWorkspaceFiles.get(file)
      if (live && --live.refs > 0) continue
      liveWorkspaceFiles.delete(file)
      const now = await fs.readFile(file, 'utf-8').catch(() => undefined) // already removed
      if (now === content) await fs.rm(file, { force: true })
      await fs.rmdir(dirname(file)).catch(() => {
        // folder is non-empty (holds other files) or already gone: leave it
      })
    }
  }
  try {
    for (const [rel, content] of Object.entries(files)) {
      const file = resolve(cwd, rel)
      // Claimed before the first await, so two runs starting together can't both write.
      const live = liveWorkspaceFiles.get(file)
      if (live) {
        if (live.content !== content) throw new Error(`another Kleron run is using ${rel}`)
        live.refs++
        placed.push({ file, content })
        // A run still writing it: share the file only once it is there.
        await live.ready
        continue
      }
      let markReady!: (ok: boolean) => void
      const ready = new Promise<boolean>((r) => (markReady = r)).then((ok) => {
        if (!ok) throw new Error(`couldn't place ${rel} in ${cwd}`)
      })
      // Only a sharer awaits it; nobody joining must not be an unhandled rejection.
      ready.catch(() => {
        // the failure is reported by the run that placed the file (its throw below)
      })
      liveWorkspaceFiles.set(file, { content, refs: 1, ready })
      placed.push({ file, content })
      try {
        const existing = await fs.readFile(file, 'utf-8').catch(() => undefined) // no file there yet: place ours
        if (existing !== undefined && existing !== content && !existing.includes(marker)) {
          // Not ours: release the claim without touching the file.
          placed.pop()
          liveWorkspaceFiles.delete(file)
          throw new Error(`${rel} already exists in ${cwd} and is not Kleron's`)
        }
        await excludeFromGit(cwd, `${rel.split(/[\\/]/)[0]}/`)
        await fs.mkdir(dirname(file), { recursive: true })
        await fs.writeFile(file, content, 'utf-8')
        markReady(true)
      } catch (err) {
        markReady(false)
        throw err
      }
    }
  } catch (err) {
    await remove()
    throw err
  }
  return remove
}
