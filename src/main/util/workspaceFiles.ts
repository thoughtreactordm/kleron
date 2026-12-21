// util/workspaceFiles.ts — Kleron-owned files placed in a run's working
// directory for the length of the run (agy's `.agents/hooks.json`, WS40-9).
// Hidden from git through `.git/info/exclude`, never clobbering the user's own
// files, and removed again when the run ends. Electron-free.

import { execFile } from '../platform/process'
import { promises as fs } from 'fs'
import { dirname, isAbsolute, resolve } from 'path'
import { promisify } from 'util'
import {
  KANBAN_BOARD_FILE,
  KANBAN_CARDS_DIR,
  KANBAN_LOCAL_GIT_ENTRIES,
  KLERON_ALL_GIT_ENTRY,
  KLERON_DIR,
  WORKSTREAMS_FILE,
  type KanbanBoardStorage,
  type KanbanLocalExcludeTarget,
  type KanbanMigrateToLocalInput,
  type KanbanMigrateToLocalResult
} from '../../shared/kanban'

const execFileAsync = promisify(execFile)

/** Pathspecs matching the board files managed by local-board storage (never checks.json or wiki/). */
const KANBAN_BOARD_GIT_PATHSPECS = [
  `${KLERON_DIR}/${KANBAN_BOARD_FILE}`,
  `${KLERON_DIR}/${KANBAN_CARDS_DIR}`,
  `${KLERON_DIR}/${WORKSTREAMS_FILE}`
] as const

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

/** True when `cwd` sits inside a git work tree. */
export async function isGitRepo(cwd: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', '--is-inside-work-tree'], { cwd })
    return stdout.trim() === 'true'
  } catch {
    // not a git repo (or git unavailable): report false
    return false
  }
}

/**
 * Append `entries` idempotently to `<cwd>/.gitignore`. Existing lines matching
 * an entry verbatim (ignoring surrounding whitespace) are skipped.
 */
export async function appendToGitignore(
  cwd: string,
  entries: string | readonly string[]
): Promise<void> {
  const list = (Array.isArray(entries) ? entries : [entries]).map((e) => e.trim()).filter(Boolean)
  if (list.length === 0) return
  const gitignorePath = resolve(cwd, '.gitignore')
  const current = await fs.readFile(gitignorePath, 'utf-8').catch(() => '') // no .gitignore yet: start empty
  const existing = new Set(current.split(/\r?\n/).map((line) => line.trim()))
  const toAdd = list.filter((entry) => !existing.has(entry))
  if (toAdd.length === 0) return
  const sep = current === '' || current.endsWith('\n') ? '' : '\n'
  await fs.appendFile(gitignorePath, `${sep}${toAdd.join('\n')}\n`, 'utf-8')
}

/** Repo-root prefix for `cwd` (empty string at the repo root, `"sub/"` inside a subfolder). */
async function gitRepoPrefix(cwd: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', '--show-prefix'], { cwd })
    return stdout.trim()
  } catch {
    // not a git repo or prefix unavailable: treat as root-relative
    return ''
  }
}

/**
 * Apply the chosen local-board git exclude rules inside `cwd`.
 * - `'tracked'` or outside a git repo: no-op, returns `[]`.
 * - `'exclude'`: writes to `.git/info/exclude` via {@link excludeFromGit}.
 * - `'gitignore'`: writes to `<cwd>/.gitignore` via {@link appendToGitignore}.
 */
export async function applyBoardGitExclude(
  cwd: string,
  mode: KanbanBoardStorage,
  opts?: { excludeAllKleron?: boolean }
): Promise<string[]> {
  if (mode === 'tracked') return []
  if (!(await isGitRepo(cwd))) return []

  const rawEntries = opts?.excludeAllKleron ? [KLERON_ALL_GIT_ENTRY] : [...KANBAN_LOCAL_GIT_ENTRIES]

  if (mode === 'gitignore') {
    await appendToGitignore(cwd, rawEntries)
    return rawEntries
  }

  // `.git/info/exclude` anchors slash-containing patterns to the repo root, so
  // prefix them when the opened folder is a subdirectory of a larger repo.
  const prefix = await gitRepoPrefix(cwd)
  const excludeEntries = rawEntries.map((entry) => `${prefix}${entry}`)
  for (const entry of excludeEntries) {
    await excludeFromGit(cwd, entry)
  }
  return excludeEntries
}

/** List repo-relative Kanban board paths currently tracked by git (`git ls-files`). */
export async function listTrackedBoardFiles(cwd: string): Promise<string[]> {
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['ls-files', '-z', '--', ...KANBAN_BOARD_GIT_PATHSPECS],
      { cwd }
    )
    return stdout.split('\0').filter(Boolean)
  } catch {
    // not a git repo or git unavailable: report no tracked files
    return []
  }
}

/**
 * Detect whether git's ignore rules cover the board paths (`git check-ignore`),
 * distinguishing `.git/info/exclude` from `.gitignore` (or another ignore file).
 */
async function detectBoardExcludeSource(cwd: string): Promise<KanbanLocalExcludeTarget | null> {
  const probePaths = [...KANBAN_LOCAL_GIT_ENTRIES]
  let stdout = ''
  try {
    const res = await execFileAsync(
      'git',
      ['check-ignore', '-v', '--no-index', '--', ...probePaths],
      {
        cwd
      }
    )
    stdout = res.stdout
  } catch (err) {
    // Exit code 1 means none of the paths matched any ignore rule (expected).
    const code = (err as { code?: number | string } | null)?.code
    if (code !== 1 && code !== '1') {
      console.warn('[kanban:git-probe] git check-ignore failed', { cwd }, err)
    }
    return null
  }
  let sawGitignore = false
  for (const line of stdout.split(/\r?\n/)) {
    if (!line) continue
    const tabIdx = line.indexOf('\t')
    const meta = tabIdx >= 0 ? line.slice(0, tabIdx) : line
    // Format: `<source>:<linenum>:<pattern>` — pattern starts after the 2nd colon from the right?
    // Windows paths can contain `C:\`, so match `:<digits>:` to split source and pattern cleanly.
    const match = /^(.*):(\d+):(.*)$/.exec(meta)
    if (!match) continue
    const [, source, , pattern] = match
    if (pattern.startsWith('!')) continue
    if (/(?:^|[\\/])info[\\/]exclude$/.test(source)) return 'exclude'
    if (source) sawGitignore = true
  }
  return sawGitignore ? 'gitignore' : null
}

/**
 * Inspect `cwd` for git repository status, currently tracked board files, and
 * which exclude mechanism (if any) ignores board files.
 */
export async function probeKanbanGitStatus(cwd: string): Promise<{
  inGitRepo: boolean
  trackedFiles: string[]
  excludedBy: KanbanLocalExcludeTarget | null
}> {
  if (!(await isGitRepo(cwd))) {
    return { inGitRepo: false, trackedFiles: [], excludedBy: null }
  }
  const [trackedFiles, excludedBy] = await Promise.all([
    listTrackedBoardFiles(cwd),
    detectBoardExcludeSource(cwd)
  ])
  return { inGitRepo: true, trackedFiles, excludedBy }
}

/**
 * Opt an existing repo's Kanban board into local-only storage:
 * 1. Runs `git rm --cached` on any currently tracked board paths (files stay intact on disk).
 * 2. Writes the exclude rules to `.git/info/exclude` or `.gitignore`.
 *
 * Only ever invoked on explicit user confirmation.
 */
export async function migrateBoardToLocal(
  cwd: string,
  input: KanbanMigrateToLocalInput
): Promise<KanbanMigrateToLocalResult> {
  if (!(await isGitRepo(cwd))) {
    throw new Error('This folder is not a git repository.')
  }
  const trackedFiles = await listTrackedBoardFiles(cwd)
  if (trackedFiles.length > 0) {
    await execFileAsync(
      'git',
      ['rm', '--cached', '-r', '--ignore-unmatch', '--', ...KANBAN_BOARD_GIT_PATHSPECS],
      { cwd }
    )
  }
  const excludedEntries = await applyBoardGitExclude(cwd, input.target, {
    excludeAllKleron: input.excludeAllKleron
  })
  return {
    untrackedFiles: trackedFiles,
    excludedEntries,
    target: input.target
  }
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
