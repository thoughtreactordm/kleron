import { createDropRecorder, recordDiagnostic } from '../diagnostics/record'
import { serializeError } from '@shared/diagnostics'
import path from 'path'
import os from 'os'
import fs from 'fs'
import { execFile } from '../platform/process'
import { readFile, writeFile, appendFile, mkdtemp, rm } from 'fs/promises'
import type { SimpleGit } from 'simple-git'
import { getGit, createGit } from './gitService'
import { getActiveRepoPath } from '../services/projectState'
import type {
  WorktreeApplyResult,
  AppliedFile,
  WorktreeChurn,
  WorktreeFileChange,
  WorktreeKept,
  WorktreeMergeResult
} from '../../shared/worktree'
import { worktreeDirFor } from '../../shared/familiar/squad'
import { errorMessage } from '../../shared/errorStrategy'
import { foldPathCase } from '../../shared/platform'
import { sanitizeGitBranchName } from '../../shared/kanbanGit'
import { isWithinProjectRoot, realpathOrAncestor } from '../util/pathConfinement'

const worktreeDrop = createDropRecorder('worktree:probe')

export interface WorktreeInfo {
  id: string
  branch: string
  path: string
  status: 'running' | 'done' | 'error'
  agentLabel: string
  terminalId: string
  createdAt: string
}

export async function ensureGitignore(projectPath: string): Promise<void> {
  const gitignorePath = path.join(projectPath, '.gitignore')
  let content = ''
  try {
    content = await readFile(gitignorePath, 'utf-8')
  } catch (err) {
    worktreeDrop('WorktreeService.ts:readFile', err)
  }

  const lines = content.split('\n')
  const alreadyPresent = lines.some(
    (line) => line.trim() === '.claude/worktrees/' || line.trim() === '.claude/worktrees'
  )

  if (!alreadyPresent) {
    await appendFile(gitignorePath, '\n# Agent worktrees\n.claude/worktrees/\n', 'utf-8')
  }
}

export async function isGitWorkTree(dir: string): Promise<boolean> {
  try {
    return (await createGit(dir).revparse(['--is-inside-work-tree'])).trim() === 'true'
  } catch (err) {
    worktreeDrop('WorktreeService.ts:trim', err)
    // revparse throws outside a work tree (or when git is missing): answer is "no"
    return false
  }
}

const DEFAULT_GITIGNORE = [
  '# Dependencies and build output',
  'node_modules/',
  'dist/',
  'build/',
  'out/',
  '.venv/',
  'venv/',
  '__pycache__/',
  '',
  '# Logs, OS files and secrets',
  '*.log',
  '.DS_Store',
  'Thumbs.db',
  '.env',
  '.env.*',
  ''
].join('\n')

/**
 * The initial commit is needed because worktrees need a HEAD. An existing .gitignore is kept as
 * is, and Kleron's identity is used only when git has none configured.
 */
export async function initProjectRepo(dir: string): Promise<void> {
  const git = createGit(dir)
  await git.init()
  try {
    await readFile(path.join(dir, '.gitignore'), 'utf-8')
  } catch {
    await appendFile(path.join(dir, '.gitignore'), DEFAULT_GITIGNORE, 'utf-8')
  }
  await ensureGitignore(dir)
  await git.add(['-A'])
  const identity = (await git.getConfig('user.email')).value
    ? []
    : ['-c', 'user.name=Kleron', '-c', 'user.email=kleron@localhost']
  await git.raw([
    ...identity,
    'commit',
    '--allow-empty',
    '--no-verify',
    '-m',
    'chore: initial commit'
  ])
}

const MAX_BRANCH_SUFFIX = 50

export async function createWorktree(opts: {
  projectPath: string
  agentLabel: string
  terminalId: string
  branchName?: string
  folderPath?: string
}): Promise<WorktreeInfo> {
  const targetRoot = opts.folderPath || opts.projectPath
  const git = opts.folderPath ? createGit(opts.folderPath) : getGit()
  const now = Date.now()

  let shortHash: string
  try {
    shortHash = (await git.revparse(['--short', 'HEAD'])).trim()
  } catch {
    await git.raw(['commit', '--allow-empty', '-m', 'chore: initial commit'])
    shortHash = (await git.revparse(['--short', 'HEAD'])).trim()
  }

  await ensureGitignore(targetRoot)

  await git.raw(['worktree', 'prune']).catch((err) => {
    worktreeDrop('WorktreeService.ts:raw', err)
    // prune only tidies stale refs; if it fails, `worktree add` below reports the real problem
  })

  const requested = opts.branchName ? sanitizeGitBranchName(opts.branchName) : ''
  let id: string
  let branch: string
  let wtPath: string

  if (requested) {
    let chosen: { id: string; branch: string; wtPath: string } | null = null
    for (let n = 1; n <= MAX_BRANCH_SUFFIX; n++) {
      const candidate = n === 1 ? requested : `${requested}-${n}`
      const candidateId = worktreeDirFor(candidate)
      const candidatePath = path.join(targetRoot, '.claude', 'worktrees', candidateId)
      if (fs.existsSync(candidatePath)) continue
      const existing = (
        await git
          .raw(['rev-parse', '--verify', '--quiet', `refs/heads/${candidate}`])
          .catch((err) => {
            worktreeDrop('WorktreeService.ts:raw', err)
            return ''
          })
      ).trim()
      if (existing) continue
      chosen = { id: candidateId, branch: candidate, wtPath: candidatePath }
      break
    }
    if (!chosen) {
      throw new Error(
        `Every branch name from ${requested} to ${requested}-${MAX_BRANCH_SUFFIX} is already taken.`
      )
    }
    id = chosen.id
    branch = chosen.branch
    wtPath = chosen.wtPath
  } else {
    id = `wt-${now}-${shortHash}`
    branch = `wt/${now}-${shortHash}`
    wtPath = path.join(targetRoot, '.claude', 'worktrees', id)
  }

  await git.raw(['worktree', 'add', '-b', branch, wtPath])

  return {
    id,
    branch,
    path: wtPath,
    status: 'running',
    agentLabel: opts.agentLabel,
    terminalId: opts.terminalId,
    createdAt: new Date().toISOString()
  }
}

/** Kleron's own worktrees, plus any at `keepPaths` (a chat's worktree whose branch was renamed). */
export async function listWorktrees(
  folderPath?: string,
  keepPaths: string[] = []
): Promise<WorktreeInfo[]> {
  const key = (p: string): string => foldPathCase(path.resolve(p))
  const keep = new Set(keepPaths.map(key))
  return (await listAllWorktrees(folderPath)).filter(
    (w) => w.branch.startsWith('wt/') || ownsBranch(w.path, w.branch) || keep.has(key(w.path))
  )
}

/** Every linked worktree git knows. The folder is the identity: the branch can be renamed or detached. */
export async function listAllWorktrees(folderPath?: string): Promise<WorktreeInfo[]> {
  const git = folderPath ? createGit(folderPath) : getGit()
  const raw = await git.raw(['worktree', 'list', '--porcelain'])

  const results: WorktreeInfo[] = []

  const blocks = raw.trim().split(/\n\n+/)

  for (const block of blocks) {
    const lines = block.trim().split('\n')
    let wtPath = ''
    let branchRef = ''

    for (const line of lines) {
      if (line.startsWith('worktree ')) {
        wtPath = path.normalize(line.slice('worktree '.length).trim())
      } else if (line.startsWith('branch ')) {
        branchRef = line.slice('branch '.length).trim()
      }
    }

    const branchName = branchRef.replace(/^refs\/heads\//, '')

    const inWorktrees = path.basename(path.dirname(wtPath)) === 'worktrees'
    if (!inWorktrees && !branchName.startsWith('wt/')) continue

    const id = inWorktrees ? path.basename(wtPath) : branchName.replace('/', '-')

    results.push({
      id,
      branch: branchName,
      path: wtPath,
      status: 'running',
      agentLabel: '',
      terminalId: '',
      createdAt: new Date().toISOString()
    })
  }

  return results
}

// `status.showUntrackedFiles=no` in the user's git config would hide new files, and a file nobody
// sees is one that gets deleted with the worktree.
const FULL_STATUS = ['status', '--porcelain', '--untracked-files=all']

/**
 * Stages everything except worktrees inside this one, which git records as submodules with no URL.
 * They are dropped from the index, even if an agent committed one, because excluding them from
 * `git add` fails whenever git ignores their folder.
 */
export async function stageAll(wtPath: string, env?: Record<string, string>): Promise<void> {
  await gitOk(wtPath, ['add', '-A'], env)
  const nested = await nestedWorktrees((args) => gitOk(wtPath, args), wtPath)
  if (nested.length === 0) return
  const paths = nested.map((p) => p.split(path.sep).join('/'))
  await gitOk(wtPath, ['update-index', '--force-remove', '--', ...paths], env)
}

async function refExists(cwd: string, ref: string): Promise<boolean> {
  return (await runGit(cwd, ['rev-parse', '--verify', '--quiet', ref])).code === 0
}

/** Not `git status` or `git diff`: both can rewrite the index. */
async function unmergedPaths(cwd: string): Promise<string[]> {
  const entries = splitZ(await gitOk(cwd, ['ls-files', '--unmerged', '-z']))
  return [...new Set(entries.map((entry) => entry.slice(entry.indexOf('\t') + 1)))]
}

type Operation = 'rebase' | 'am' | 'merge' | 'cherry-pick' | 'revert' | 'bisect'

/** What git is stopped partway through in this worktree, in the order `git status` checks. */
async function operationInProgress(wtPath: string): Promise<Operation | undefined> {
  const names = [
    'rebase-apply/applying',
    'rebase-apply',
    'rebase-merge',
    'sequencer/todo',
    'BISECT_LOG'
  ]
  const out = await gitOk(wtPath, ['rev-parse', ...names.flatMap((n) => ['--git-path', n])])
  const [am, rebaseApply, rebaseMerge, todo, bisectLog] = out
    .trim()
    .split(/\r?\n/)
    .map((p) => path.resolve(wtPath, p))
  if (fs.existsSync(am)) return 'am'
  if (fs.existsSync(rebaseApply) || fs.existsSync(rebaseMerge)) return 'rebase'

  // Asked as refs, because a reftable repo has no file for them.
  const heads = { MERGE_HEAD: 'merge', CHERRY_PICK_HEAD: 'cherry-pick', REVERT_HEAD: 'revert' }
  for (const [ref, operation] of Object.entries(heads)) {
    if (await refExists(wtPath, ref)) return operation as Operation
  }

  // Committing a conflict by hand clears the ref, but the commits after it are still to come.
  if (fs.existsSync(todo)) {
    return /^revert\b/m.test(await readFile(todo, 'utf-8')) ? 'revert' : 'cherry-pick'
  }
  return fs.existsSync(bisectLog) ? 'bisect' : undefined
}

/**
 * Why the worktree can't be merged or applied yet. While git is stopped partway, HEAD can lack some
 * of the branch's commits, and staging would take in conflict markers. Only reads.
 */
export async function unfinishedWork(
  wtPath: string
): Promise<{ error: string; files: string[] } | undefined> {
  const files = await unmergedPaths(wtPath)
  const operation = await operationInProgress(wtPath)
  if (operation === 'bisect') {
    return {
      files,
      error:
        'The worktree has a bisect in progress, so an older commit can be checked out. End it with "git bisect reset" in the worktree.'
    }
  }
  if (operation) {
    const name = operation === 'am' ? 'git am' : operation
    return {
      files,
      error: `The worktree has a ${name} in progress. In the worktree, resolve any conflicts and finish it with "git ${operation} --continue", or undo it with "git ${operation} --abort".`
    }
  }
  if (files.length === 0) return undefined
  return {
    files,
    error: `The worktree has unresolved merge conflicts in ${files.join(', ')}. Resolve them and stage the result with "git add".`
  }
}

/**
 * Commits whatever the worktree has not committed yet. Throws the reason when git or a hook refuses,
 * with the worktree's staged and unstaged changes put back as they were.
 */
export async function commitLeftovers(wtPath: string, message: string): Promise<void> {
  const git = createGit(wtPath)
  const before = await checkedOutCommit(wtPath)
  const indexPath = path.resolve(wtPath, (await git.revparse(['--git-path', 'index'])).trim())
  const index = await readFile(indexPath)
  try {
    await stageAll(wtPath)
    // Line endings alone can make a file look modified until it is staged.
    if (!(await git.raw(['diff', '--cached', '--name-only'])).trim()) return
    await git.raw(['commit', '-m', message])
    // simple-git only throws when git also printed something, and a hook can fail silently.
    if ((await checkedOutCommit(wtPath)) === before) {
      throw new Error('Git made no commit and gave no reason. A commit hook may have rejected it.')
    }
  } catch (err) {
    await writeFile(indexPath, index)
    throw err
  }
}

/** Reads the output, because simple-git doesn't throw on the silent exit 1 of `--is-ancestor`. */
async function isAncestor(git: SimpleGit, commit: string, of: string): Promise<boolean> {
  return (await git.raw(['merge-base', commit, of])).trim() === commit
}

/** On success, `tip` is the commit the checkout now contains: pass it to `removeLandedWorktree`. */
export async function mergeWorktree(
  branchName: string,
  worktreePath?: string,
  commitMessage = `chore: agent changes from ${branchName}`
): Promise<WorktreeMergeResult & { tip?: string }> {
  const git = getGit()

  if (worktreePath && fs.existsSync(worktreePath)) {
    const unfinished = await unfinishedWork(worktreePath)
    if (unfinished) {
      return {
        success: false,
        merged: false,
        error: `Nothing was merged. ${unfinished.error} Then try again.`
      }
    }
    try {
      await commitLeftovers(worktreePath, commitMessage)
    } catch (err) {
      return {
        success: false,
        merged: false,
        error: `Couldn't commit the worktree's changes, so nothing was merged. ${errorMessage(err)}`
      }
    }
  }

  const ref = await checkedOutRef(branchName, worktreePath)
  const tip = (await git.revparse([ref])).trim()
  if (await isAncestor(git, tip, 'HEAD')) {
    return {
      success: true,
      merged: false,
      tip,
      error: 'No changes to merge \u2014 the worktree has no modifications.'
    }
  }

  // `runGit`, because `createGit` turns off `core.autocrlf`: a CRLF file whose cached stat is stale
  // would count as a local change, and git would refuse to merge over it.
  const checkout = (await git.revparse(['--show-toplevel'])).trim()
  const alreadyMerging = await refExists(checkout, 'MERGE_HEAD')
  const run = await runGit(checkout, ['merge', '--no-edit', ref])
  if (await isAncestor(git, tip, 'HEAD')) return { success: true, merged: true, tip }

  // Undo only what this merge started, never one the user has in progress.
  const started = !alreadyMerging && (await refExists(checkout, 'MERGE_HEAD'))
  if (!started && run.code !== 0) {
    return { success: false, merged: false, error: run.stderr.trim() || run.stdout.trim() }
  }
  const conflict = started && (await unmergedPaths(checkout)).length > 0
  if (started) await abortMerge(checkout)
  if (conflict) {
    return {
      success: false,
      merged: false,
      conflict: true,
      error: 'Merge conflicts detected \u2014 resolve manually in the terminal, then merge again.'
    }
  }
  // A hook that refuses the merge, or `mergeoptions = --no-commit`.
  const reason = run.stderr.trim()
  return {
    success: false,
    merged: false,
    error: `Git did not finish the merge${started ? ', so it was undone' : ''}. The work is still in the worktree.${reason && ` Git said: ${reason}`}`
  }
}

async function abortMerge(checkout: string): Promise<void> {
  try {
    await gitOk(checkout, ['merge', '--abort'])
  } catch (err) {
    worktreeDrop('WorktreeService.ts:merge', err)
  }
}

/** True when the branch still maps to the folder Kleron created with it. */
function ownsBranch(wtPath: string, branch: string): boolean {
  return (
    !!branch &&
    path.basename(path.dirname(wtPath)) === 'worktrees' &&
    path.basename(wtPath) === worktreeDirFor(branch)
  )
}

/**
 * The folder name can't tell `feat/x` from a rename to `feat-x`, so ask the branch's reflog. One
 * that is off or expired no longer shows how the branch began, so that is not a yes.
 */
async function keptItsName(git: ReturnType<typeof createGit>, branch: string): Promise<boolean> {
  try {
    const log = await git.raw(['reflog', 'show', '--format=%gs', `refs/heads/${branch}`, '--'])
    return /^branch: Created /m.test(log) && !/^Branch: renamed /m.test(log)
  } catch (err) {
    worktreeDrop('WorktreeService.ts:reflog', err)
    return false
  }
}

type GitRaw = (args: string[]) => Promise<string>

/** The worktrees inside `wtPath`, at any depth, relative to it. */
async function nestedWorktrees(gitRaw: GitRaw, wtPath: string): Promise<string[]> {
  const real = (p: string): string => realpathOrAncestor(p) ?? path.resolve(p)
  const root = real(wtPath)
  const list = await gitRaw(['worktree', 'list', '--porcelain'])
  return [...list.matchAll(/^worktree (.+)$/gm)]
    .filter((m) => fs.existsSync(m[1]))
    .map((m) => real(m[1]))
    .filter((p) => isWithinProjectRoot(root, p) && !isWithinProjectRoot(p, root))
    .map((p) => path.relative(root, p))
    .sort()
}

/**
 * Why `wtPath` can't go while other worktrees are inside it. Undefined when none are.
 * `.claude/worktrees/` is ignored, so git deletes them with the folder and doesn't refuse.
 */
export async function nestedWorktreesReason(
  gitRaw: GitRaw,
  wtPath: string
): Promise<string | undefined> {
  const inside = await nestedWorktrees(gitRaw, wtPath)
  if (inside.length === 0) return undefined
  return inside.length === 1
    ? `Another worktree is inside it and would be deleted too: ${inside[0]}. Save that work and remove that worktree first.`
    : `${inside.length} other worktrees are inside it and would be deleted too: ${inside.join(', ')}. Save their work and remove them first.`
}

/**
 * Forced, so the user must have confirmed it. Throws before `beforeRemove` runs, with nothing
 * removed, while other worktrees are inside this one.
 */
export async function removeWorktree(
  wtPath: string,
  branchName: string,
  opts: { repoPath?: string; beforeRemove?: () => Promise<void> } = {}
): Promise<void> {
  const git = opts.repoPath ? createGit(opts.repoPath) : getGit()

  const nested = await nestedWorktreesReason((args) => git.raw(args), wtPath)
  if (nested) throw new Error(nested)
  await opts.beforeRemove?.()

  let failure: unknown
  try {
    await git.raw(['worktree', 'remove', '--force', wtPath])
  } catch (err) {
    failure = err
    recordDiagnostic({
      level: 'error',
      tag: 'worktree',
      msg: 'worktree remove failed (continuing)',
      data: { error: serializeError(err) }
    })
  }

  await deleteOwnedBranch(git, wtPath, branchName)
  if (failure && fs.existsSync(wtPath)) {
    throw new Error(`Its folder is still at ${wtPath}. ${errorMessage(failure).trim()}`)
  }
}

/** With `landed`, a branch holding commits outside that commit is kept too. */
async function deleteOwnedBranch(
  git: SimpleGit,
  wtPath: string,
  branchName: string,
  landed?: string
): Promise<void> {
  // A branch someone renamed is theirs: it may hold the only copy of the work.
  if (!ownsBranch(wtPath, branchName) || !(await keptItsName(git, branchName))) return
  try {
    if (landed) {
      const branchTip = (await git.revparse([`refs/heads/${branchName}`])).trim()
      if (!(await isAncestor(git, branchTip, landed))) return
    }
    await git.branch(['-D', branchName])
  } catch (err) {
    recordDiagnostic({
      level: 'error',
      tag: 'worktree',
      msg: 'branch delete failed',
      data: { error: serializeError(err) }
    })
  }
}

async function isRegistered(git: SimpleGit, wtPath: string): Promise<boolean> {
  const key = (p: string): string =>
    foldPathCase(fs.existsSync(p) ? fs.realpathSync.native(p) : path.resolve(p))
  const list = await git.raw(['worktree', 'list', '--porcelain'])
  return [...list.matchAll(/^worktree (.+)$/gm)].some((m) => key(m[1]) === key(wtPath))
}

/**
 * Clean-up after a worktree's work landed as commit `landed`. Never forces: git refuses while a
 * file is modified or untracked, so work that came in later survives. Returns why it was kept.
 */
export async function removeLandedWorktree(
  wtPath: string,
  branchName: string,
  landed: string,
  repoPath?: string
): Promise<WorktreeKept | undefined> {
  const git = repoPath ? createGit(repoPath) : getGit()
  try {
    if (fs.existsSync(wtPath) && (await checkedOutCommit(wtPath)) !== landed) {
      return { reason: 'new-changes' }
    }
    const nested = await nestedWorktreesReason((args) => git.raw(args), wtPath)
    if (nested) return { reason: 'nested-worktrees', detail: nested }
    // `runGit`, like `stageAll`: `createGit` turns off `core.autocrlf`, so files the agent checked
    // out with CRLF would count as modified.
    const repo = repoPath ?? (await git.revparse(['--show-toplevel'])).trim()
    const removed = await runGit(repo, [
      '-c',
      'status.showUntrackedFiles=all',
      'worktree',
      'remove',
      wtPath
    ])
    if (removed.code !== 0) throw new Error(removed.stderr.trim() || `exit ${removed.code}`)
  } catch (err) {
    const kept = await whyKept(git, wtPath, err)
    recordDiagnostic({
      level: 'warn',
      tag: 'worktree',
      msg: kept ? 'worktree kept after its work landed' : 'worktree folder not fully deleted',
      data: { path: wtPath, reason: kept?.reason, error: serializeError(err) }
    })
    if (kept) return kept
  }
  await deleteOwnedBranch(git, wtPath, branchName, landed)
  return undefined
}

/** Undefined when git already dropped the worktree and only failed to delete some of its files. */
async function whyKept(
  git: SimpleGit,
  wtPath: string,
  err: unknown
): Promise<WorktreeKept | undefined> {
  try {
    if (!(await isRegistered(git, wtPath))) return undefined
    if ((await gitOk(wtPath, FULL_STATUS)).trim()) return { reason: 'new-changes' }
  } catch (probeErr) {
    worktreeDrop('WorktreeService.ts:whyKept', probeErr)
  }
  return { reason: 'refused', detail: errorMessage(err).trim() }
}

/** What Review shows. Without a folder on disk there is only the branch, so only its commits. */
export async function getWorktreeDiff(
  branchName: string,
  worktreePath?: string
): Promise<{ files: string[] }> {
  if (worktreePath && fs.existsSync(worktreePath)) {
    const checkout = await owningCheckout(worktreePath)
    const changes = await fileChanges({ wt: { path: worktreePath }, checkout })
    return { files: changes.map((f) => f.path) }
  }

  const git = getGit()
  const range = `HEAD...${branchName}`
  const files = (await git.raw(['diff', '--name-only', range])).trim().split('\n').filter(Boolean)
  return { files }
}

interface GitRun {
  code: number
  stdout: string
  stderr: string
}

function runGit(cwd: string, args: string[], env?: Record<string, string>): Promise<GitRun> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      // An agent that can write `.git/config` could make `core.fsmonitor` run its own command.
      ['-c', 'core.quotepath=false', '-c', 'core.fsmonitor=false', ...args],
      {
        cwd,
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
        env: env ? { ...process.env, ...env } : undefined
      },
      (err, stdout, stderr) => {
        // A numeric code is git's exit status; anything else (ENOENT, maxBuffer) means git never
        // produced a usable result.
        if (err && typeof err.code !== 'number') return reject(err)
        resolve({ code: err ? (err.code as number) : 0, stdout, stderr })
      }
    )
  })
}

async function gitOk(cwd: string, args: string[], env?: Record<string, string>): Promise<string> {
  const res = await runGit(cwd, args, env)
  if (res.code !== 0) {
    throw new Error(`git ${args[0]} failed: ${res.stderr.trim() || `exit ${res.code}`}`)
  }
  return res.stdout
}

function splitZ(out: string): string[] {
  return out.split('\0').filter(Boolean)
}

async function dirtyPaths(cwd: string): Promise<Set<string>> {
  const tokens = splitZ(await gitOk(cwd, ['status', '--porcelain', '-z', '--untracked-files=all']))
  const paths = new Set<string>()
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i]
    paths.add(entry.slice(3))

    if (/[RC]/.test(entry.slice(0, 2))) paths.add(tokens[++i])
  }
  return paths
}

async function findWorktree(
  worktreeId: string,
  folderPath?: string
): Promise<{ wt: WorktreeInfo; checkout: string } | null> {
  const wt = (await listAllWorktrees(folderPath)).find((w) => w.id === worktreeId)
  if (!wt || !fs.existsSync(wt.path)) return null
  return { wt, checkout: await owningCheckout(wt.path) }
}

async function owningCheckout(wtPath: string): Promise<string> {
  const list = await gitOk(wtPath, ['worktree', 'list', '--porcelain'])
  const checkout = /^worktree (.+)$/m.exec(list)?.[1]
  if (!checkout) throw new Error(`Could not find the checkout that owns ${wtPath}.`)
  return checkout
}

async function resolveWorktree(
  worktreeId: string,
  folderPath?: string
): Promise<{ wt: WorktreeInfo; checkout: string }> {
  const found = await findWorktree(worktreeId, folderPath)
  if (!found) throw new Error(`Worktree ${worktreeId} no longer exists.`)
  return found
}

async function appliedFiles(
  cwd: string,
  range: string[],
  env?: Record<string, string>
): Promise<AppliedFile[]> {
  const args = ['--no-renames', ...range]
  const statusTokens = splitZ(await gitOk(cwd, ['diff', '--name-status', '-z', ...args], env))
  const counts = new Map<string, { additions: number; deletions: number }>()
  for (const line of splitZ(await gitOk(cwd, ['diff', '--numstat', '-z', ...args], env))) {
    const [add, del, file] = line.split('\t')

    counts.set(file, { additions: Number(add) || 0, deletions: Number(del) || 0 })
  }
  const files: AppliedFile[] = []
  for (let i = 0; i + 1 < statusTokens.length; i += 2) {
    const file = statusTokens[i + 1]
    files.push({
      path: file,
      status: statusTokens[i] as AppliedFile['status'],
      ...(counts.get(file) ?? { additions: 0, deletions: 0 })
    })
  }
  return files
}

/**
 * Refuses, leaving the checkout alone, if git is stopped partway in the worktree, if a path it
 * changes has uncommitted changes in the checkout, or if the merge would conflict. The worktree and
 * branch go only once the result is applied, and stay (`kept`) if work arrived in the meantime.
 */
export async function applyWorktreeToIndex(
  worktreeId: string,
  opts: { folderPath?: string; beforeRemove?: (wt: WorktreeInfo) => Promise<void> } = {}
): Promise<WorktreeApplyResult> {
  const { wt, checkout } = await resolveWorktree(worktreeId, opts.folderPath)

  const unfinished = await unfinishedWork(wt.path)
  if (unfinished) {
    const { files, error } = unfinished
    return { ok: false, reason: 'unfinished', files, error: `${error} Then try again.` }
  }

  await stageAll(wt.path)
  if ((await gitOk(wt.path, ['diff', '--cached', '--name-only'])).trim()) {
    await gitOk(wt.path, [
      '-c',
      'user.name=Kleron',
      '-c',
      'user.email=kleron@localhost',
      'commit',
      '--no-verify',
      '-m',
      `kleron: squash source for ${wt.branch || wt.id}`
    ])
  }

  const tip = await checkedOutCommit(wt.path)
  const cleanUp = async (): Promise<WorktreeKept | undefined> => {
    await opts.beforeRemove?.(wt)
    return removeLandedWorktree(wt.path, wt.branch, tip, checkout)
  }

  const mergeBase = (await gitOk(checkout, ['merge-base', 'HEAD', tip])).trim()
  const branchFiles = splitZ(
    await gitOk(checkout, ['diff', '--name-only', '-z', '--no-renames', mergeBase, tip])
  )
  if (branchFiles.length === 0) {
    return { ok: true, files: [], kept: await cleanUp() }
  }

  const dirty = await dirtyPaths(checkout)
  const overlap = branchFiles.filter((f) => dirty.has(f))
  if (overlap.length > 0) {
    return {
      ok: false,
      reason: 'dirty-overlap',
      files: overlap,
      error: 'The checkout has uncommitted changes to files this chat also changed.'
    }
  }

  let from = 'HEAD'
  let to: string
  const tree = await runGit(checkout, [
    'merge-tree',
    '--write-tree',
    '--name-only',
    '--no-messages',
    'HEAD',
    tip
  ])
  if (tree.code === 0 || tree.code === 1) {
    const [treeId, ...conflicted] = tree.stdout.split('\n').filter(Boolean)
    if (tree.code === 1) {
      return {
        ok: false,
        reason: 'conflict',
        files: [...new Set(conflicted)],
        error: 'These changes conflict with the checkout.'
      }
    }
    to = treeId
  } else {
    // Older git: treat any file both sides changed since the merge base as a conflict. This is
    // conservative, but it never touches the checkout.
    const headFiles = new Set(
      splitZ(
        await gitOk(checkout, ['diff', '--name-only', '-z', '--no-renames', mergeBase, 'HEAD'])
      )
    )
    const both = branchFiles.filter((f) => headFiles.has(f))
    if (both.length > 0) {
      return {
        ok: false,
        reason: 'conflict',
        files: both,
        error: 'These files changed in both the chat and the checkout.'
      }
    }
    from = mergeBase
    to = tip
  }

  const files = await appliedFiles(checkout, [from, to])
  if (files.length === 0) {
    return { ok: true, files: [], kept: await cleanUp() }
  }

  const tmp = await mkdtemp(path.join(os.tmpdir(), 'kleron-apply-'))
  try {
    const patchFile = path.join(tmp, 'changes.patch')
    await gitOk(checkout, [
      'diff',
      '--binary',
      '--full-index',
      '--no-renames',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '--no-relative',
      '--src-prefix=a/',
      '--dst-prefix=b/',
      `--output=${patchFile}`,
      from,
      to
    ])
    await gitOk(checkout, ['apply', '--index', patchFile])
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }

  return { ok: true, files, kept: await cleanUp() }
}

export async function discardWorktreeChanges(
  worktreeId: string,
  opts: { folderPath?: string; beforeRemove?: (wt: WorktreeInfo) => Promise<void> } = {}
): Promise<void> {
  const found = await findWorktree(worktreeId, opts.folderPath)
  // Already removed from git — discarding it is a no-op so the renderer can forget it cleanly.
  if (!found) return
  const { wt, checkout } = found
  await removeWorktree(wt.path, wt.branch, {
    repoPath: checkout,
    beforeRemove: async () => opts.beforeRemove?.(wt)
  })
}

const MAX_PATCH_CHARS = 100_000

export async function getWorktreeChanges(
  worktreeId: string,
  folderPath?: string
): Promise<{ files: WorktreeFileChange[]; missing?: boolean; branch?: string }> {
  const found = await findWorktree(worktreeId, folderPath)
  if (!found) {
    const root = folderPath ?? getActiveRepoPath()
    if (root && fs.existsSync(path.join(root, '.claude', 'worktrees', worktreeId, '.git'))) {
      throw new Error(`Git does not list worktree ${worktreeId}, but its folder is still there.`)
    }
    return { files: [], missing: true }
  }
  return { files: await fileChanges(found), branch: found.wt.branch }
}

/** Committed, uncommitted and untracked files together, against where the worktree branched off. */
async function fileChanges(resolved: ResolvedWorktree): Promise<WorktreeFileChange[]> {
  return withResolvedWorktreeIndex(resolved, async (wt, range, env) => {
    const files = await appliedFiles(wt.path, range, env)
    if (files.length === 0) return []
    const patch = await gitOk(
      wt.path,
      ['diff', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', ...range],
      env
    )

    const sections = patch.split(/^(?=diff --git )/m).filter((p) => p.startsWith('diff --git '))
    return files.map((file, i) => {
      const section = sections[i] ?? ''
      return {
        ...file,
        patch:
          section.length > MAX_PATCH_CHARS
            ? `${section.slice(0, MAX_PATCH_CHARS)}\n... (diff truncated)`
            : section
      }
    })
  })
}

export async function getWorktreeChurn(
  worktreeId: string,
  folderPath?: string
): Promise<WorktreeChurn> {
  return withWorktreeIndex(worktreeId, folderPath, async (wt, range, env) => {
    const churn: WorktreeChurn = { files: 0, additions: 0, deletions: 0 }
    for (const line of splitZ(
      await gitOk(wt.path, ['diff', '--numstat', '-z', '--no-renames', ...range], env)
    )) {
      const [add, del] = line.split('\t')
      churn.files += 1

      churn.additions += Number(add) || 0
      churn.deletions += Number(del) || 0
    }
    return churn
  })
}

async function withWorktreeIndex<T>(
  worktreeId: string,
  folderPath: string | undefined,
  fn: (wt: ResolvedWorktree['wt'], range: string[], env: Record<string, string>) => Promise<T>
): Promise<T> {
  return withResolvedWorktreeIndex(await resolveWorktree(worktreeId, folderPath), fn)
}

/** What the worktree has checked out. Its branch can be renamed, or detached mid-rebase. */
async function checkedOutCommit(wtPath: string): Promise<string> {
  return (await gitOk(wtPath, ['rev-parse', 'HEAD'])).trim()
}

/** The branch a worktree is on now, or its commit when detached. The caller's name can be old. */
async function checkedOutRef(branchName: string, wtPath?: string): Promise<string> {
  if (!wtPath || !fs.existsSync(wtPath)) return branchName
  return (await gitOk(wtPath, ['branch', '--show-current'])).trim() || checkedOutCommit(wtPath)
}

interface ResolvedWorktree {
  wt: Pick<WorktreeInfo, 'path'>
  checkout: string
}

/**
 * Built in a throwaway index, so the worktree's own index and files are never touched while an
 * agent works.
 */
async function withResolvedWorktreeIndex<T>(
  resolved: ResolvedWorktree,
  fn: (wt: ResolvedWorktree['wt'], range: string[], env: Record<string, string>) => Promise<T>
): Promise<T> {
  const { wt, checkout } = resolved
  const tip = await checkedOutCommit(wt.path)
  const mergeBase = (await gitOk(checkout, ['merge-base', 'HEAD', tip])).trim()
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'kleron-changes-'))
  try {
    const env = { GIT_INDEX_FILE: path.join(tmp, 'index') }
    await gitOk(wt.path, ['read-tree', 'HEAD'], env)
    await stageAll(wt.path, env)
    return await fn(wt, ['--cached', mergeBase], env)
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}
