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

// Run every git command with line-ending normalization disabled and unicode-safe
// path output. A user's machine-level `core.autocrlf=true` otherwise makes the
// entire working tree appear modified on Windows (CRLF churn), which floods the
// git panel and can hang staging — the panel's frequent `status`/`diff` work
// backs up simple-git's task queue ahead of the actual `add`. Pinning the config
// per-invocation makes the panel correct regardless of the user's global git
// setup; line-ending policy is owned by the repo's .gitattributes instead.
//
// `core.fsmonitor=false`: an fsmonitor is a command git runs on every status,
// and the panel polls status. A sandboxed agent that can write `.git/config`
// (Codex, spec-agent-sandboxing S9) could plant one and have Kleron run it
// outside the sandbox mid-turn. fsmonitor only speeds up status, so Kleron's
// own git never uses it.
const GIT_CONFIG: string[] = ['core.autocrlf=false', 'core.quotepath=false', 'core.fsmonitor=false']

// `GIT_OPTIONAL_LOCKS=0` (the env form of `git --no-optional-locks`): `status`
// and `diff` otherwise take `.git/index.lock` for a moment to write back a
// refreshed index. The panel polls status often enough that a user's own
// `git pull`/`merge`/`commit` in a terminal keeps losing that race and fails
// with "index.lock: File exists". The opt-out only drops that optional
// write-back; commands that change the index still take the lock.
//
// `.env()` replaces `process.env` and makes simple-git's environment guard
// treat every key in the object as explicitly supplied (throwing on `EDITOR`,
// `PAGER`, `GIT_*`, etc. that simple-git otherwise strips silently from the
// ambient environment). Strip those same guarded keys before adding
// `GIT_OPTIONAL_LOCKS=0`, and allowlist `GIT_OPTIONAL_LOCKS` explicitly.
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
  // simple-git refuses any `core.fsmonitor` value, `false` included, unless the
  // key is allowed, and refuses any explicit `GIT_*` env var unless allowlisted.
  return simpleGit(projectPath, {
    config: GIT_CONFIG,
    allowConfig: ['core.fsmonitor'],
    allowEnvironment: ['GIT_OPTIONAL_LOCKS']
  }).env(buildGitEnv())
}

// getGit() resolves through the workspace's active repo (WS19-13) — a folder or a
// transient worktree of one — so all 29 git IPC channels keep their ambient-root
// signature while the Picker re-points what "the repo" is. The SimpleGit instance
// is cached by resolved path so the panel's frequent status/diff traffic reuses
// one task queue; it's rebuilt only when the active repo changes. There is no
// separate init/clear step — projectState is the single source of truth, and
// `workspace:setActiveRepo` / `space:show` mutating it is all the re-point
// requires.
let cached: { path: string; git: SimpleGit } | null = null

export function getGit(): SimpleGit {
  const repoPath = getActiveRepoPath()
  if (!repoPath) throw new Error('Git not initialized — no project open')
  if (!cached || cached.path !== repoPath) {
    cached = { path: repoPath, git: createGit(repoPath) }
  }
  return cached.git
}

/**
 * Stage one file in whichever repo owns it, found by asking git from the file's
 * own directory so worktrees and every workspace folder resolve correctly.
 * Returns false, staging nothing, when the file is outside any repo or ignored.
 */
export async function stageOwnedFile(filePath: string): Promise<boolean> {
  const resolved = assertWithinWorkspace(filePath)
  let top: string
  try {
    top = (await createGit(path.dirname(resolved)).revparse(['--show-toplevel'])).trim()
  } catch {
    // revparse throws when the file is outside any repo: documented as "stage nothing"
    return false
  }
  const git = createGit(top)
  const rel = path.relative(top, resolved)
  if ((await git.checkIgnore([rel])).length > 0) return false
  await git.add(['--', rel])
  return true
}

// =============================================================================
// Git operations behind the `git:*` IPC channels. Each runs against the active
// repo (getGit) unless it takes a root; ipc/gitHandlers.ts only adapts them.
// =============================================================================

type FileStatus = { filepath: string; status: string }

function assertSafeRef(name: string): string {
  if (/^-/.test(name)) throw new Error('Unsafe ref: starts with dash')
  if (/[\p{Cc}\s]/u.test(name))
    throw new Error('Unsafe ref: contains control or whitespace characters')
  return name
}

/** True when git failed because a revision isn't in the repo (`bad object`, `unknown revision`). */
function isMissingRevisionError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return /bad object|unknown revision|bad revision/i.test(message)
}

/**
 * Parse a `%D` decoration logged with `--decorate=full`. Full ref names are the
 * only reliable way to tell a local `feat/x` branch from a remote `origin/x`.
 */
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
      // `origin/HEAD` is a symbolic pointer, not a branch — it only adds noise.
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
 * `-z` ends each entry with NUL and prints paths as they are. Without it git
 * quotes any path with a space, a quote or a non-ASCII character and escapes
 * the bytes (`"caf\303\251.txt"`), and Windows adds a `\r` to every line.
 */
const FILE_STATUS_ARGS = ['status', '--porcelain=v1', '-z', '--ignored=traditional']

/**
 * Parse `FILE_STATUS_ARGS` output into the `{ filepath, status }` entries the
 * Explorer decoration feed consumes.
 * Trailing-slash entries are collapsed ignored directories, kept verbatim so
 * the renderer can prefix-test them (see the git store). Shared by the
 * single-repo `git:fileStatuses` and the multi-root `git:statusesForRoots`.
 */
function parseFileStatuses(output: string): { filepath: string; status: string }[] {
  const result: { filepath: string; status: string }[] = []
  const entries = output.split('\0')
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    if (entry.length < 4) continue
    const x = entry[0]
    const y = entry[1]
    const filepath = entry.slice(3)
    // A rename or copy is followed by its original path as an entry of its own.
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

/**
 * The renderer's health probe: every poll calls this first and skips the rest
 * of its git work when it fails. It never throws, so a repo git refuses to
 * read yields one classified result instead of an IPC stack trace per tick.
 */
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
    // surfaced: classified and recorded by noteGitFailure, returned as ok:false
    return { ok: false, failure: noteGitFailure(repo, err) }
  }
}

/**
 * A file's content at `ref`. A path that doesn't exist at this ref (untracked
 * or newly-added file) has no previous version — that's an empty diff base, not
 * an error. `git show` exits non-zero for those, so swallow it instead of
 * throwing per poll.
 */
export async function fileAtRef(ref: string, filepath: string): Promise<string> {
  try {
    return await getGit().show([`${assertSafeRef(ref)}:${filepath}`])
  } catch {
    // the comment above: no previous version at this ref is an empty base, not an error
    return ''
  }
}

/**
 * {@link fileAtRef} for a read nobody asked for (review loads): the blob's size
 * is learned first, and one over MAX_REVIEW_FILE_BYTES is never loaded; a blob
 * with a NUL near its start comes back `binary`. A path
 * with no version at the ref is still an empty string.
 */
export async function fileAtRefCapped(ref: string, filepath: string): Promise<CappedRead> {
  try {
    const size = Number(
      (await getGit().raw(['cat-file', '-s', `${assertSafeRef(ref)}:${filepath}`])).trim()
    )
    if (size > MAX_REVIEW_FILE_BYTES) return { status: 'too-large' }
  } catch {
    // Same as fileAtRef: no previous version at this ref is an empty base.
    return { status: 'ok', content: '' }
  }
  const content = await fileAtRef(ref, filepath)
  // A NUL in the first BINARY_SNIFF_BYTES characters marks a binary blob, as git does.
  if (content.slice(0, BINARY_SNIFF_BYTES).includes('\u0000')) return { status: 'binary' }
  return { status: 'ok', content }
}

/** The full SHA of HEAD, or null if the repo has no commits yet. */
export async function headSha(): Promise<string | null> {
  try {
    return (await getGit().revparse(['HEAD'])).trim()
  } catch {
    // no commits yet (documented above): HEAD does not resolve
    return null
  }
}

/** Every path changed since `ref`: working tree, commits since, and untracked files. */
export async function diffNames(ref: string): Promise<string[]> {
  const g = getGit()
  const status = await g.status()
  // git diff <ref> compares working tree to ref — catches uncommitted changes.
  // git diff <ref> HEAD compares ref to current HEAD — catches committed changes.
  // We union both so we capture changes regardless of whether the agent committed.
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
  } catch {
    // ref doesn't exist (no commits yet) — fall through with empty list
  }
  // Untracked files (new files the agent created but didn't commit)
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

/**
 * Amend the previous commit, folding in currently-staged changes. A non-empty
 * message rewrites the commit subject; an empty one keeps it (`--no-edit`).
 */
export async function amendCommit(message?: string): Promise<void> {
  const g = getGit()
  if (message && message.trim()) {
    await g.commit(message.trim(), undefined, { '--amend': null })
  } else {
    await g.raw(['commit', '--amend', '--no-edit'])
  }
}

/** Push the current branch, setting its upstream on origin the first time. */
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
    // The stash's WIP/index commits are not history anyone branched from.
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

/** origin's fetch URL, or null without a repo or an origin. */
export async function remoteUrl(): Promise<string | null> {
  try {
    const remotes = await getGit().getRemotes(true)
    const origin = remotes.find((r) => r.name === 'origin')
    return origin?.refs?.fetch ?? null
  } catch {
    // no repo or no remotes configured: there is no URL to show
    return null
  }
}

/** The Explorer decoration feed for the active repo. */
export async function fileStatuses(): Promise<FileStatus[]> {
  try {
    // `--ignored` is required for git to emit `!!` lines at all. Its
    // `traditional` mode (the default, pinned explicitly because the
    // behaviour is load-bearing) collapses a wholly-ignored directory to a
    // single `node_modules/` entry instead of listing every file under it —
    // cheap to compute, and exactly the shape the tree needs to dim a folder
    // at its own row. Trailing-slash entries are therefore directories.
    const output = await getGit().raw(FILE_STATUS_ARGS)
    return parseFileStatuses(output)
  } catch {
    // polled: the git:status probe already classifies and reports an unreadable repo
    return []
  }
}

/**
 * WS19-12: cheap per-root status feed for the Explorer's multi-root decoration.
 * Git stays pinned to one active repo (branches/log/ahead-behind), but every
 * root's tree still needs colours and ignored dimming, so this runs the same
 * cheap `git status` against each root via an ephemeral instance — no log, no
 * branches, no ahead/behind. Non-repo or unreadable roots resolve to [].
 */
export async function statusesForRoots(roots: string[]): Promise<Record<string, FileStatus[]>> {
  const result: Record<string, { filepath: string; status: string }[]> = {}
  await Promise.all(
    (roots ?? []).map(async (root) => {
      try {
        const output = await createGit(root).raw(FILE_STATUS_ARGS)
        result[root] = parseFileStatuses(output)
      } catch {
        // non-repo or unreadable root: no decorations (polled per root, so no log)
        result[root] = []
      }
    })
  )
  return result
}

/**
 * WS19-16: cheap per-root branch + dirty summary for the Picker's Folders rows.
 * Like statusesForRoots, git stays pinned to one active repo, but each folder
 * row wants its own branch label and dirty dot. Runs an ephemeral instance per
 * root; non-repo or unreadable roots resolve to null branch.
 */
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
        // non-repo or unreadable root: no branch label (polled per root, so no log)
        result[root] = { branch: null, dirty: false }
      }
    })
  )
  return result
}

export async function listBranches(): Promise<GitBranchList> {
  // for-each-ref, not `git branch -a`: branch's list carries `*` (current) and
  // `+` (checked out in another worktree) markers that leak into the names.
  // Most recent commit first, so pickers that trim the list keep live branches.
  // %(HEAD) is `*` for this worktree's branch; %(worktreepath) names the
  // worktree a branch is checked out in, so the rest are held elsewhere.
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

/**
 * Everything the Git panel derives from `git status`, from ONE status run. This
 * was four channels (file lists, unpushed count, upstream, ahead/behind), each
 * running its own full status. In a large repo that cost four untracked-file
 * walks per panel refresh.
 */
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
    } catch {
      // No origin counterpart for this branch: nothing to push to, so 0.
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

/**
 * The diff card's per-file patches since `ref`. `exclude` lists paths that were
 * already dirty before the turn, so they are left out before the card's caps
 * are applied rather than after.
 */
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
    // The baseline commit can vanish (deleted worktree, rewritten history,
    // a different repo). That's an expected state, not a handler crash: tell
    // the renderer so the diff card can explain it. Anything else still throws.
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

/** Discard one file's changes, never losing a file HEAD has no copy of. */
export async function discardFile(filepath: string): Promise<void> {
  const git = getGit()
  const status = await git.status()
  const file = status.files.find((f) => f.path === filepath)
  if (file?.index === 'A' && file.working_dir === 'M') {
    // Staged as new, then edited again. HEAD has no copy, so deleting the
    // file would lose it for good. Discard only the later edits by
    // restoring the staged version from the index; the file stays staged
    // as new, and a second Discard unstages it via the branch below.
    await git.checkout(['--', filepath])
  } else if (file?.index === 'A') {
    // Newly staged file (not in HEAD): just unstage it without touching the working tree
    await git.reset(['HEAD', '--', filepath])
  } else {
    // Restore to HEAD — discards staged changes and working-tree changes
    await git.checkout(['HEAD', '--', filepath])
  }
}
