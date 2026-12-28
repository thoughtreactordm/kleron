import path from 'path'
import { simpleGit, type SimpleGit } from 'simple-git'
import { getActiveRepoPath, assertWithinWorkspace } from '../services/projectState'
import { withLocalBoardPreserved } from '../services/BoardBackupService'
import { BINARY_SNIFF_BYTES, MAX_REVIEW_FILE_BYTES, type CappedRead } from '../../shared/fileOps'
import type { GitBranchList, GitRef, GraphScope, RawGraphCommit } from '../../shared/gitGraph'
import type { GitStatusResult } from '../../shared/gitHealth'
import type { DiffPatchResult } from '../../shared/diffCard'
import { noteGitFailure, noteRepoHealth } from './repoHealth'
import { captureDiffFiles } from './diffCapture'
import { createDropRecorder } from '../diagnostics/record'

const gitDrop = createDropRecorder('git:probe')

// A machine-level `core.autocrlf=true` marks the whole tree modified on Windows, so line endings
// are left to .gitattributes. `core.fsmonitor=false` because git runs it on every status: a
// sandboxed agent that can write `.git/config` could use it to run code outside the sandbox.
const GIT_CONFIG: string[] = ['core.autocrlf=false', 'core.quotepath=false', 'core.fsmonitor=false']

// `.env()` replaces `process.env`, so the rest of it is copied, minus the guarded keys (`EDITOR`,
// `PAGER`, any `GIT_*`) that make simple-git throw. `GIT_OPTIONAL_LOCKS=0` stops polled status and
// diff taking `.git/index.lock`, which made the user's own git commands fail.
const GUARDED_AMBIENT_ENV = new Set(['editor', 'visual', 'pager', 'prefix', 'ssh_askpass'])

function buildGitEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue
    const normalized = key.trim().toLowerCase()
    if (normalized.startsWith('git_') || GUARDED_AMBIENT_ENV.has(normalized)) continue
    env[key] = value
  }
  env.GIT_OPTIONAL_LOCKS = '0'
  return env
}

export function createGit(projectPath: string): SimpleGit {
  return simpleGit(projectPath, {
    config: GIT_CONFIG,
    allowConfig: ['core.fsmonitor'],
    allowEnvironment: ['GIT_OPTIONAL_LOCKS']
  }).env(buildGitEnv())
}

let cached: { path: string; git: SimpleGit } | null = null

export function getGit(): SimpleGit {
  const repoPath = getActiveRepoPath()
  if (!repoPath) throw new Error('Git not initialized — no project open')
  if (!cached || cached.path !== repoPath) {
    cached = { path: repoPath, git: createGit(repoPath) }
  }
  return cached.git
}

export async function stageOwnedFile(filePath: string): Promise<boolean> {
  const resolved = assertWithinWorkspace(filePath)
  let top: string
  try {
    top = (await createGit(path.dirname(resolved)).revparse(['--show-toplevel'])).trim()
  } catch (err) {
    gitDrop('gitService.ts:trim', err)
    return false
  }
  const git = createGit(top)
  const rel = path.relative(top, resolved)
  if ((await git.checkIgnore([rel])).length > 0) return false
  await git.add(['--', rel])
  return true
}

type FileStatus = { filepath: string; status: string }

function assertSafeRef(name: string): string {
  if (/^-/.test(name)) throw new Error('Unsafe ref: starts with dash')
  if (/[\p{Cc}\s]/u.test(name))
    throw new Error('Unsafe ref: contains control or whitespace characters')
  return name
}

function isMissingRevisionError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return /bad object|unknown revision|bad revision/i.test(message)
}

function parseDecoration(deco: string): GitRef[] {
  if (!deco) return []
  const refs: GitRef[] = []
  for (const raw of deco.split(',')) {
    let entry = raw.trim()
    if (entry.startsWith('HEAD -> ')) {
      refs.push({ name: 'HEAD', type: 'head' })
      entry = entry.slice('HEAD -> '.length).trim()
    } else if (entry === 'HEAD') {
      refs.push({ name: 'HEAD', type: 'head' })
      continue
    } else if (entry.startsWith('tag: ')) {
      entry = entry.slice('tag: '.length).trim()
    }
    if (entry.startsWith('refs/heads/')) {
      refs.push({ name: entry.slice('refs/heads/'.length), type: 'branch' })
    } else if (entry.startsWith('refs/remotes/')) {
      const name = entry.slice('refs/remotes/'.length)

      if (!name.endsWith('/HEAD')) refs.push({ name, type: 'remote' })
    } else if (entry.startsWith('refs/tags/')) {
      refs.push({ name: entry.slice('refs/tags/'.length), type: 'tag' })
    }
  }
  return refs
}

function parseGraphLog(raw: string): RawGraphCommit[] {
  if (!raw) return []
  const commits: RawGraphCommit[] = []
  for (const line of raw.split('\n')) {
    if (!line) continue
    const parts = line.split('\x00')
    if (parts.length < 6) continue
    const [hash, parentsField, deco, author, date, subject] = parts
    commits.push({
      hash,
      parents: parentsField ? parentsField.split(' ').filter(Boolean) : [],
      refs: parseDecoration(deco),
      author,
      date,
      subject
    })
  }
  return commits
}

/**
 * `-z` ends each entry with NUL and prints paths as they are. Without it git quotes any path
 * with a space, a quote or a non-ASCII character and escapes the bytes (`"caf\303\251.txt"`),
 * and Windows adds a `\r` to every line.
 */
const FILE_STATUS_ARGS = ['status', '--porcelain=v1', '-z', '--ignored=traditional']

function parseFileStatuses(output: string): { filepath: string; status: string }[] {
  const result: { filepath: string; status: string }[] = []
  const entries = output.split('\0')
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    if (entry.length < 4) continue
    const x = entry[0]
    const y = entry[1]
    const filepath = entry.slice(3)

    if (x === 'R' || x === 'C') i++
    let status: string
    if (x === '?' && y === '?') {
      status = 'untracked'
    } else if (x === '!' && y === '!') {
      status = 'ignored'
    } else if (x === 'A') {
      status = 'new'
    } else if (x === 'M' && (y === ' ' || y === 'M')) {
      status = 'staged_modified'
    } else if (x === ' ' && y === 'M') {
      status = 'modified'
    } else {
      continue
    }
    result.push({ filepath, status })
  }
  return result
}

export async function probeStatus(): Promise<GitStatusResult> {
  const repo = getActiveRepoPath()
  if (!repo) {
    return { ok: false, failure: { kind: 'no-active-repo', message: 'No active repository' } }
  }
  try {
    const status = await getGit().status()
    noteRepoHealth(repo, null)
    return { ok: true, branch: status.current ?? 'HEAD', isDirty: !status.isClean() }
  } catch (err) {
    return { ok: false, failure: noteGitFailure(repo, err) }
  }
}

export async function fileAtRef(ref: string, filepath: string): Promise<string> {
  try {
    return await getGit().show([`${assertSafeRef(ref)}:${filepath}`])
  } catch (err) {
    gitDrop('gitService.ts:assertSafeRef', err)
    // Only a file the ref doesn't have reads as empty; git's own message for that is translated.
    const listed = await getGit()
      .raw(['ls-tree', '--full-tree', '--name-only', assertSafeRef(ref), '--', filepath])
      .catch(() => '') // no commits yet, so no file at the ref either
    if (listed.trim()) throw err
    return ''
  }
}

export async function fileAtRefCapped(ref: string, filepath: string): Promise<CappedRead> {
  try {
    const size = Number(
      (await getGit().raw(['cat-file', '-s', `${assertSafeRef(ref)}:${filepath}`])).trim()
    )
    if (size > MAX_REVIEW_FILE_BYTES) return { status: 'too-large' }
  } catch (err) {
    gitDrop('gitService.ts:trim', err)
    return { status: 'ok', content: '' }
  }
  const content = await fileAtRef(ref, filepath)

  if (content.slice(0, BINARY_SNIFF_BYTES).includes('\u0000')) return { status: 'binary' }
  return { status: 'ok', content }
}

export async function headSha(): Promise<string | null> {
  try {
    return (await getGit().revparse(['HEAD'])).trim()
  } catch (err) {
    gitDrop('gitService.ts:trim', err)
    return null
  }
}

export async function diffNames(ref: string): Promise<string[]> {
  const g = getGit()
  const status = await g.status()

  let modified: string[] = []
  try {
    const safeRef = assertSafeRef(ref)
    const [wtDiff, commitDiff] = await Promise.all([
      g.diff(['--name-only', safeRef]),
      g.diff(['--name-only', safeRef, 'HEAD'])
    ])
    modified = [
      ...wtDiff.trim().split('\n').filter(Boolean),
      ...commitDiff.trim().split('\n').filter(Boolean)
    ]
  } catch (err) {
    gitDrop('gitService.ts:filter', err)
  }

  const untracked = [...status.not_added, ...status.created]
  return [...new Set([...modified, ...untracked])]
}

export async function stagePath(filepath: string): Promise<void> {
  await getGit().add(['--', filepath])
}

export async function unstagePath(filepath: string): Promise<void> {
  await getGit().reset(['HEAD', '--', filepath])
}

export async function commit(message: string): Promise<void> {
  await getGit().commit(message)
}

export async function amendCommit(message?: string): Promise<void> {
  const g = getGit()
  if (message && message.trim()) {
    await g.commit(message.trim(), undefined, { '--amend': null })
  } else {
    await g.raw(['commit', '--amend', '--no-edit'])
  }
}

export async function push(): Promise<void> {
  const g = getGit()
  const status = await g.status()
  if (!status.current || status.detached) {
    throw new Error('Cannot push: HEAD is detached. Check out a branch first.')
  }
  if (!status.tracking) {
    await g.push(['--set-upstream', 'origin', status.current])
  } else {
    await g.push()
  }
}

export async function pull(): Promise<void> {
  const g = getGit()
  const cwd = getActiveRepoPath()
  if (cwd) {
    await withLocalBoardPreserved(cwd, () => g.pull())
  } else {
    await g.pull()
  }
}

export async function fetch(): Promise<void> {
  await getGit().fetch()
}

export async function merge(branch: string): Promise<void> {
  const safe = assertSafeRef(branch)
  const g = getGit()
  const cwd = getActiveRepoPath()
  if (cwd) {
    await withLocalBoardPreserved(cwd, () => g.merge([safe]))
  } else {
    await g.merge([safe])
  }
}

export async function rebase(branch: string): Promise<void> {
  const safe = assertSafeRef(branch)
  const g = getGit()
  const cwd = getActiveRepoPath()
  if (cwd) {
    await withLocalBoardPreserved(cwd, () => g.rebase([safe]))
  } else {
    await g.rebase([safe])
  }
}

export async function graphLog(
  opts: { maxCount?: number; scope?: GraphScope } = {}
): Promise<RawGraphCommit[]> {
  const requested = Number(opts.maxCount)
  const maxCount = requested >= 1 ? Math.floor(requested) : 500
  const args = [
    'log',
    '--topo-order',
    '--decorate=full',
    `--max-count=${maxCount}`,
    '--pretty=format:%H%x00%P%x00%D%x00%an%x00%cI%x00%s'
  ]
  if (opts.scope === 'local') {
    args.push('--decorate-refs-exclude=refs/remotes', '--branches', '--tags', 'HEAD')
  } else if (opts.scope !== 'current') {
    args.push('--exclude=refs/stash', '--all')
  }
  const raw = await getGit().raw(args)
  return parseGraphLog(raw)
}

export async function recentLog(
  maxCount?: number
): Promise<{ hash: string; fullHash: string; message: string; date: string; refs: string }[]> {
  const log = await getGit().log({ maxCount: maxCount ?? 20 })
  return log.all.map((c) => ({
    hash: c.hash.slice(0, 7),
    fullHash: c.hash,
    message: c.message,
    date: c.date,
    refs: c.refs
  }))
}

export async function remoteUrl(): Promise<string | null> {
  try {
    const remotes = await getGit().getRemotes(true)
    const origin = remotes.find((r) => r.name === 'origin')
    return origin?.refs?.fetch ?? null
  } catch (err) {
    gitDrop('gitService.ts:find', err)
    return null
  }
}

export async function fileStatuses(): Promise<FileStatus[]> {
  try {
    // Git emits `!!` lines only with `--ignored`. `traditional` mode collapses an ignored directory
    // to one trailing-slash entry (`node_modules/`), which the tree relies on to dim the folder.
    const output = await getGit().raw(FILE_STATUS_ARGS)
    return parseFileStatuses(output)
  } catch (err) {
    gitDrop('gitService.ts:parseFileStatuses', err)
    return []
  }
}

export async function statusesForRoots(roots: string[]): Promise<Record<string, FileStatus[]>> {
  const result: Record<string, { filepath: string; status: string }[]> = {}
  await Promise.all(
    (roots ?? []).map(async (root) => {
      try {
        const output = await createGit(root).raw(FILE_STATUS_ARGS)
        result[root] = parseFileStatuses(output)
      } catch {
        result[root] = []
      }
    })
  )
  return result
}

export async function branchesForRoots(
  roots: string[]
): Promise<Record<string, { branch: string | null; dirty: boolean }>> {
  const result: Record<string, { branch: string | null; dirty: boolean }> = {}
  await Promise.all(
    (roots ?? []).map(async (root) => {
      try {
        const status = await createGit(root).status()
        result[root] = { branch: status.current ?? 'HEAD', dirty: !status.isClean() }
      } catch {
        result[root] = { branch: null, dirty: false }
      }
    })
  )
  return result
}

export async function listBranches(): Promise<GitBranchList> {
  // for-each-ref, not `git branch -a`, whose `*` and `+` markers leak into the names. Most recent
  // commit first, so pickers that trim the list keep live branches.
  const output = await getGit().raw([
    'for-each-ref',
    '--sort=-committerdate',
    '--format=%(HEAD)%00%(refname)%00%(worktreepath)',
    'refs/heads',
    'refs/remotes/origin'
  ])
  const result: GitBranchList = { local: [], remote: [], heldByWorktree: {} }
  for (const line of output.split('\n')) {
    const [head = '', ref = '', worktreePath = ''] = line.replace(/\r$/, '').split('\0')
    if (ref.startsWith('refs/heads/')) {
      const name = ref.slice('refs/heads/'.length)
      result.local.push(name)
      if (worktreePath && head !== '*') result.heldByWorktree[name] = worktreePath
    } else if (ref.startsWith('refs/remotes/origin/')) {
      const name = ref.slice('refs/remotes/origin/'.length)
      if (name !== 'HEAD') result.remote.push(name)
    }
  }
  return result
}

export async function createBranch(
  name: string,
  checkout?: boolean,
  folderPath?: string
): Promise<void> {
  assertSafeRef(name)
  const g = folderPath ? createGit(folderPath) : getGit()
  if (checkout) {
    const cwd = folderPath || getActiveRepoPath()
    if (cwd) {
      await withLocalBoardPreserved(cwd, () => g.checkoutLocalBranch(name))
    } else {
      await g.checkoutLocalBranch(name)
    }
  } else {
    await g.branch([name])
  }
}

export async function checkoutBranch(name: string): Promise<void> {
  const safe = assertSafeRef(name)
  const g = getGit()
  const cwd = getActiveRepoPath()
  if (cwd) {
    await withLocalBoardPreserved(cwd, () => g.checkout(safe))
  } else {
    await g.checkout(safe)
  }
}

export async function panelStatus(): Promise<{
  staged: { path: string; status: string }[]
  unstaged: { path: string; status: string }[]
  untracked: string[]
  unpushed: number
  hasUpstream: boolean
  ahead: number
  behind: number
}> {
  const g = getGit()
  const status = await g.status()
  const staged = status.files
    .filter((f) => f.index !== ' ' && f.index !== '?')
    .map((f) => ({ path: f.path, status: f.index }))
  const unstaged = status.files
    .filter((f) => f.working_dir !== ' ' && f.working_dir !== '?')
    .map((f) => ({ path: f.path, status: f.working_dir }))
  const untracked = status.files
    .filter((f) => f.index === '?' && f.working_dir === '?')
    .map((f) => f.path)

  let unpushed = 0
  if (status.tracking) {
    unpushed = status.ahead
  } else if (status.current && !status.detached) {
    try {
      const output = await g.raw([
        'rev-list',
        '--count',
        `origin/${status.current}..${status.current}`
      ])
      unpushed = parseInt(output.trim(), 10) || 0
    } catch (err) {
      gitDrop('gitService.ts:trim', err)
    }
  }

  return {
    staged,
    unstaged,
    untracked,
    unpushed,
    hasUpstream: status.tracking !== null,
    ahead: status.ahead,
    behind: status.behind
  }
}

export async function stagedDiff(): Promise<string> {
  return getGit().diff(['--cached'])
}

export async function diffPatch({
  ref,
  cwd,
  exclude
}: {
  ref: string
  cwd?: string
  exclude?: string[]
}): Promise<DiffPatchResult> {
  const g = cwd ? createGit(cwd) : getGit()
  const safeRef = assertSafeRef(ref)
  let summary: Awaited<ReturnType<typeof g.diffSummary>>
  try {
    summary = await g.diffSummary([safeRef])
  } catch (err) {
    if (isMissingRevisionError(err)) return { files: [], baseMissing: true }
    throw err
  }
  const skip = new Set(exclude ?? [])
  const changed = summary.files.flatMap((f) =>
    f.binary || skip.has(f.file)
      ? []
      : [{ filePath: f.file, additions: f.insertions, deletions: f.deletions }]
  )
  if (changed.length === 0) return { files: [] }
  return captureDiffFiles(changed, (file) => g.diff([safeRef, '--', file]))
}

export async function stash(): Promise<void> {
  await getGit().stash()
}

export async function stashPop(): Promise<void> {
  await getGit().stash(['pop'])
}

export async function discardAll(): Promise<void> {
  const g = getGit()
  const cwd = getActiveRepoPath()
  if (cwd) {
    await withLocalBoardPreserved(cwd, () => g.checkout(['.']))
  } else {
    await g.checkout(['.'])
  }
}

export async function discardFile(filepath: string): Promise<void> {
  const git = getGit()
  const status = await git.status()
  const file = status.files.find((f) => f.path === filepath)
  if (file?.index === 'A' && file.working_dir === 'M') {
    // Staged as new, then edited again. HEAD has no copy, so deleting the file would lose it for
    // good. Restore the staged version instead; a second Discard unstages it below.
    await git.checkout(['--', filepath])
  } else if (file?.index === 'A') {
    await git.reset(['HEAD', '--', filepath])
  } else {
    await git.checkout(['HEAD', '--', filepath])
  }
}
