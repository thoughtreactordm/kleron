import path from 'path'
import os from 'os'
import fs from 'fs'
import { execFile } from '../platform/process'
import { readFile, appendFile, mkdtemp, rm } from 'fs/promises'
import { getGit, createGit } from './gitService'
import type {
  WorktreeApplyResult,
  AppliedFile,
  WorktreeChurn,
  WorktreeFileChange
} from '../../shared/worktree'
import { worktreeDirFor } from '../../shared/familiar/squad'
import { sanitizeGitBranchName } from '../../shared/kanbanGit'

export interface WorktreeInfo {
  id: string // e.g. 'wt-1711234567890-a1b2c3'
  branch: string // e.g. 'wt/1711234567890-a1b2c3'
  path: string // absolute filesystem path
  status: 'running' | 'done' | 'error'
  agentLabel: string
  terminalId: string
  createdAt: string // ISO 8601
}

/**
 * Ensure `.claude/worktrees/` is listed in the project's .gitignore.
 * Creates the file if it doesn't exist. Appends the entry if absent.
 */
export async function ensureGitignore(projectPath: string): Promise<void> {
  const gitignorePath = path.join(projectPath, '.gitignore')
  let content = ''
  try {
    content = await readFile(gitignorePath, 'utf-8')
  } catch {
    // File doesn't exist — will be created by appendFile below
  }

  const lines = content.split('\n')
  const alreadyPresent = lines.some(
    (line) => line.trim() === '.claude/worktrees/' || line.trim() === '.claude/worktrees'
  )

  if (!alreadyPresent) {
    await appendFile(gitignorePath, '\n# Agent worktrees\n.claude/worktrees/\n', 'utf-8')
  }
}

/** Whether `dir` sits inside a git working tree, which is all worktree isolation needs. */
export async function isGitWorkTree(dir: string): Promise<boolean> {
  try {
    return (await createGit(dir).revparse(['--is-inside-work-tree'])).trim() === 'true'
  } catch {
    // revparse throws outside a work tree (or when git is missing): answer is "no"
    return false
  }
}

/** Written only when the folder has no .gitignore, so the first commit skips common junk. */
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
 * Make a plain folder usable for worktree isolation (WS24-12): `git init`, a
 * .gitignore (an existing one is kept as-is), and an initial commit of the
 * current contents, because worktrees need a HEAD. The commit uses the user's
 * git identity, or a Kleron one when none is configured.
 */
export async function initProjectRepo(dir: string): Promise<void> {
  const git = createGit(dir)
  await git.init()
  try {
    await readFile(path.join(dir, '.gitignore'), 'utf-8')
  } catch {
    // no .gitignore yet is the case this branch handles: write the default one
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

/** Max deduplication suffix (`-2`, `-3`, …) when a requested card branch already exists. */
const MAX_BRANCH_SUFFIX = 50

/**
 * Create a new git worktree with an isolated branch for an agent run.
 *
 * When `branchName` is supplied (e.g. from a Kanban card), the worktree uses
 * that name (deduplicated with `-2`, `-3`, … if already taken) and stores it at
 * `.claude/worktrees/<worktreeDirFor(branch)>` so `listWorktrees` recognizes it.
 * When `folderPath` is supplied, git commands and the worktree directory target
 * that folder instead of the active repo (multi-repo workspaces, V10).
 */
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
    // No commits yet — create an initial empty commit so worktrees work
    await git.raw(['commit', '--allow-empty', '-m', 'chore: initial commit'])
    shortHash = (await git.revparse(['--short', 'HEAD'])).trim()
  }

  await ensureGitignore(targetRoot)

  // Prune stale worktree refs before creating (handles leftover state from crashed sessions)
  await git.raw(['worktree', 'prune']).catch(() => {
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
          .catch(() => '')
      ) // missing branch resolves empty: candidate is free
        .trim()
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

/**
 * List all git-managed worktrees whose branch starts with `wt/`.
 * Returns only git-level info; status/agentLabel/terminalId are managed
 * by the renderer worktrees store.
 *
 * `folderPath` scopes the listing to one workspace folder's repo (WS19-13) —
 * worktrees are keyed by their owning folder, so a multi-folder workspace lists
 * each folder's worktrees against that folder. Omitting it falls back to the
 * active repo, which preserves the single-folder behaviour.
 */
export async function listWorktrees(folderPath?: string): Promise<WorktreeInfo[]> {
  const git = folderPath ? createGit(folderPath) : getGit()
  const raw = await git.raw(['worktree', 'list', '--porcelain'])

  const results: WorktreeInfo[] = []
  // Split into blocks separated by blank lines
  const blocks = raw.trim().split(/\n\n+/)

  for (const block of blocks) {
    const lines = block.trim().split('\n')
    let wtPath = ''
    let branchRef = ''

    for (const line of lines) {
      if (line.startsWith('worktree ')) {
        wtPath = line.slice('worktree '.length).trim()
      } else if (line.startsWith('branch ')) {
        branchRef = line.slice('branch '.length).trim()
      }
    }

    // branchRef is like "refs/heads/wt/1711234567890-a1b2c3"
    const branchName = branchRef.replace(/^refs\/heads\//, '')
    // A squad job's worktree is named for its branch: `pip/ws9-4-x` in
    // `.claude/worktrees/pip-ws9-4-x` (spec-familiar-squad R17).
    const named =
      !!branchName &&
      path.basename(path.dirname(wtPath)) === 'worktrees' &&
      path.basename(wtPath) === worktreeDirFor(branchName)
    if (!branchName.startsWith('wt/') && !named) continue

    // Derive id from branch name: "wt/1711234567890-a1b2c3" → "wt-1711234567890-a1b2c3"
    const id = named ? path.basename(wtPath) : branchName.replace('/', '-')

    results.push({
      id,
      branch: branchName,
      path: wtPath,
      status: 'running', // renderer store owns the real status
      agentLabel: '',
      terminalId: '',
      createdAt: new Date().toISOString()
    })
  }

  return results
}

/**
 * Merge a worktree branch into the current branch.
 * If the branch has no commits ahead, auto-commits uncommitted worktree changes first.
 * Detects conflicts, aborts automatically, and returns a structured result.
 * `commitMessage` names that auto-commit; callers derive it from the bound card.
 */
export async function mergeWorktree(
  branchName: string,
  worktreePath?: string,
  commitMessage = `chore: agent changes from ${branchName}`
): Promise<{ success: boolean; merged: boolean; error?: string }> {
  const git = getGit()
  const status = await git.status()
  const currentBranch = status.current ?? 'HEAD'

  // Check if branch has commits ahead of current branch
  const log = await git.raw(['log', `${currentBranch}..${branchName}`, '--oneline'])
  const hasCommits = log.trim().length > 0

  if (!hasCommits && worktreePath) {
    // Check for uncommitted changes in worktree and auto-commit them
    const wtStatus = await git.raw(['-C', worktreePath, 'status', '--porcelain'])
    if (wtStatus.trim().length > 0) {
      // Stage all and commit in the worktree
      await git.raw(['-C', worktreePath, 'add', '-A'])
      await git.raw(['-C', worktreePath, 'commit', '-m', commitMessage])
    } else {
      return {
        success: true,
        merged: false,
        error: 'No changes to merge \u2014 the worktree has no modifications.'
      }
    }
  }

  // Now merge
  try {
    const result = await git.merge([branchName])
    const alreadyUpToDate = result.result?.includes('Already up to date') ?? false
    return { success: true, merged: !alreadyUpToDate || hasCommits || !!worktreePath }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    const isConflict = /CONFLICTS|Automatic merge failed|merge conflict/i.test(message)

    if (isConflict) {
      try {
        await git.merge(['--abort'])
      } catch {
        // abort failed — the repo may already be in a clean state
      }
      return {
        success: false,
        merged: false,
        error: 'Merge conflicts detected \u2014 resolve manually in the terminal, then merge again.'
      }
    }

    return { success: false, merged: false, error: message }
  }
}

/**
 * Remove a worktree directory and delete its branch.
 * Uses --force to handle Windows file locking; errors are logged but not thrown.
 * `repoPath` targets the owning repo; it defaults to the active one.
 */
export async function removeWorktree(
  wtPath: string,
  branchName: string,
  repoPath?: string
): Promise<void> {
  const git = repoPath ? createGit(repoPath) : getGit()

  try {
    await git.raw(['worktree', 'remove', '--force', wtPath])
  } catch (err) {
    console.error('[WorktreeService] worktree remove failed (continuing):', err)
  }

  try {
    await git.branch(['-D', branchName])
  } catch (err) {
    console.error('[WorktreeService] branch delete failed:', err)
  }
}

/**
 * Get the diff between the current branch and a worktree branch.
 * Strategy 1: Check committed branch differences (agent committed their changes).
 * Strategy 2: If no committed diffs and worktreePath provided, check for uncommitted
 *             changes in the worktree directory (unstaged, staged, untracked).
 */
export async function getWorktreeDiff(
  branchName: string,
  worktreePath?: string
): Promise<{ files: string[]; patches: Record<string, string> }> {
  const git = getGit()
  const status = await git.status()
  const currentBranch = status.current ?? 'HEAD'

  // Strategy 1: committed branch differences
  const range = `${currentBranch}...${branchName}`
  const namesRaw = await git.raw(['diff', '--name-only', range])
  let files = namesRaw.trim().split('\n').filter(Boolean)

  if (files.length > 0) {
    // Agent committed changes — use branch diff
    const patches: Record<string, string> = {}
    for (const file of files) {
      try {
        patches[file] = await git.raw(['diff', range, '--', file])
      } catch {
        // per-file diff is optional in the preview: show an empty patch (per-file loop, no log)
        patches[file] = ''
      }
    }
    return { files, patches }
  }

  // Strategy 2: uncommitted changes in worktree directory
  if (!worktreePath) return { files: [], patches: {} }

  // Unstaged changes
  const unstaged = await git.raw(['-C', worktreePath, 'diff', '--name-only', 'HEAD'])
  // Staged changes
  const staged = await git.raw(['-C', worktreePath, 'diff', '--name-only', '--cached', 'HEAD'])
  // Untracked files
  const untracked = await git.raw([
    '-C',
    worktreePath,
    'ls-files',
    '--others',
    '--exclude-standard'
  ])

  const allFiles = new Set<string>()
  for (const f of [
    ...unstaged.trim().split('\n'),
    ...staged.trim().split('\n'),
    ...untracked.trim().split('\n')
  ]) {
    if (f.trim()) allFiles.add(f.trim())
  }

  files = [...allFiles]
  if (files.length === 0) return { files: [], patches: {} }

  const patches: Record<string, string> = {}
  for (const file of files) {
    try {
      // Try getting a diff against HEAD (works for tracked modified files)
      patches[file] = await git.raw(['-C', worktreePath, 'diff', 'HEAD', '--', file])
      if (!patches[file]) {
        // Untracked file — generate a simple new-file indicator
        patches[file] = `new file: ${file}`
      }
    } catch {
      // per-file diff is optional in the preview: show an empty patch (per-file loop, no log)
      patches[file] = ''
    }
  }

  return { files, patches }
}

// ── Apply to index (WS24-11) ────────────────────────────────────────────────
//
// A chat worktree lands in the checkout as staged, uncommitted changes, so the
// user reviews and commits them. `git merge --squash` is not used: on a
// non-fast-forward merge it refuses whenever the index holds *any* staged change,
// even on unrelated paths. Instead we compute the merge result without touching
// the checkout, then `git apply --index` the difference, which is atomic and
// leaves no MERGE_HEAD or moved HEAD behind.

interface GitRun {
  code: number
  stdout: string
  stderr: string
}

/** Run git, reporting the exit code instead of throwing on a non-zero one. */
function runGit(cwd: string, args: string[], env?: Record<string, string>): Promise<GitRun> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      ['-c', 'core.quotepath=false', ...args],
      {
        cwd,
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
        env: env ? { ...process.env, ...env } : undefined
      },
      (err, stdout, stderr) => {
        // A numeric code is git's exit status; anything else (ENOENT, maxBuffer)
        // means git never produced a usable result.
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

/** Every path `git status` reports as changed, including untracked and both sides of a rename. */
async function dirtyPaths(cwd: string): Promise<Set<string>> {
  const tokens = splitZ(await gitOk(cwd, ['status', '--porcelain', '-z', '--untracked-files=all']))
  const paths = new Set<string>()
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i]
    paths.add(entry.slice(3))
    // Renames and copies carry their original path as the next token.
    if (/[RC]/.test(entry.slice(0, 2))) paths.add(tokens[++i])
  }
  return paths
}

/** A worktree by id plus its owning checkout, or null when it no longer exists in git. */
async function findWorktree(
  worktreeId: string,
  folderPath?: string
): Promise<{ wt: WorktreeInfo; checkout: string } | null> {
  const wt = (await listWorktrees(folderPath)).find((w) => w.id === worktreeId)
  if (!wt) return null
  // `git worktree list` always names the main worktree first.
  const list = await gitOk(wt.path, ['worktree', 'list', '--porcelain'])
  const checkout = /^worktree (.+)$/m.exec(list)?.[1]
  if (!checkout) throw new Error(`Could not find the checkout that owns ${wt.path}.`)
  return { wt, checkout }
}

/** A worktree by id, plus the main checkout it was cut from. */
async function resolveWorktree(
  worktreeId: string,
  folderPath?: string
): Promise<{ wt: WorktreeInfo; checkout: string }> {
  const found = await findWorktree(worktreeId, folderPath)
  if (!found) throw new Error(`Worktree ${worktreeId} no longer exists.`)
  return found
}

/** Per-file status and line counts for `git diff <range>`. */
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
    // Binary files report `-` for both counts.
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
 * Stage a chat worktree's changes in its checkout, then remove the worktree.
 *
 * 1. Commits uncommitted worktree changes on the throwaway branch. That commit
 *    only feeds the squash and never lands as-is.
 * 2. Refuses, touching nothing, if the checkout has uncommitted changes to a path
 *    the worktree changes, or if the merge would conflict.
 * 3. Applies the merge result to the checkout's index and working tree.
 * 4. Removes the worktree and branch only after that succeeds.
 *
 * `beforeRemove` runs just before removal (the IPC layer stops previews there).
 */
export async function applyWorktreeToIndex(
  worktreeId: string,
  opts: { folderPath?: string; beforeRemove?: (wt: WorktreeInfo) => Promise<void> } = {}
): Promise<WorktreeApplyResult> {
  const { wt, checkout } = await resolveWorktree(worktreeId, opts.folderPath)
  const remove = async (): Promise<void> => {
    await opts.beforeRemove?.(wt)
    await removeWorktree(wt.path, wt.branch, checkout)
  }

  if ((await gitOk(wt.path, ['status', '--porcelain'])).trim()) {
    await gitOk(wt.path, ['add', '-A'])
    await gitOk(wt.path, [
      '-c',
      'user.name=Kleron',
      '-c',
      'user.email=kleron@localhost',
      'commit',
      '--no-verify',
      '-m',
      `kleron: squash source for ${wt.branch}`
    ])
  }

  const mergeBase = (await gitOk(checkout, ['merge-base', 'HEAD', wt.branch])).trim()
  const branchFiles = splitZ(
    await gitOk(checkout, ['diff', '--name-only', '-z', '--no-renames', mergeBase, wt.branch])
  )
  if (branchFiles.length === 0) {
    await remove()
    return { ok: true, files: [] }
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

  // Pre-flight on the object database only. `--write-tree` needs git 2.38+.
  let from = 'HEAD'
  let to: string
  const tree = await runGit(checkout, [
    'merge-tree',
    '--write-tree',
    '--name-only',
    '--no-messages',
    'HEAD',
    wt.branch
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
    // Older git: treat any file both sides changed since the merge base as a
    // conflict. This is conservative, but it never touches the checkout.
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
    to = wt.branch
  }

  const files = await appliedFiles(checkout, [from, to])
  if (files.length === 0) {
    // The checkout already contains these changes.
    await remove()
    return { ok: true, files: [] }
  }

  const tmp = await mkdtemp(path.join(os.tmpdir(), 'kleron-apply-'))
  try {
    // git writes the patch itself so non-UTF-8 content survives byte for byte.
    // The flags pin a plain patch regardless of the user's diff config.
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

  await remove()
  return { ok: true, files }
}

/** Throw away a chat worktree's changes: remove the worktree and its branch. */
export async function discardWorktreeChanges(
  worktreeId: string,
  opts: { folderPath?: string; beforeRemove?: (wt: WorktreeInfo) => Promise<void> } = {}
): Promise<void> {
  const found = await findWorktree(worktreeId, opts.folderPath)
  // Already removed from git — discarding it is a no-op so the renderer can forget it cleanly.
  if (!found) return
  const { wt, checkout } = found
  await opts.beforeRemove?.(wt)
  await removeWorktree(wt.path, wt.branch, checkout)
}

/** Longest patch the Changes card is sent per file; the rest is elided. */
const MAX_PATCH_CHARS = 100_000

/**
 * Everything a chat worktree changed relative to where it branched from the
 * checkout: commits, uncommitted edits and untracked files together, which is
 * exactly what an Apply would stage (WS24-13). Built in a throwaway index, so
 * the worktree's own index and files are never touched while an agent works.
 * Returns `{ files: [], missing: true }` when the worktree no longer exists.
 */
export async function getWorktreeChanges(
  worktreeId: string,
  folderPath?: string
): Promise<{ files: WorktreeFileChange[]; missing?: boolean }> {
  const found = await findWorktree(worktreeId, folderPath)
  if (!found) return { files: [], missing: true }
  return withResolvedWorktreeIndex(found, async (wt, range, env) => {
    const files = await appliedFiles(wt.path, range, env)
    if (files.length === 0) return { files: [] }
    const patch = await gitOk(
      wt.path,
      ['diff', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', ...range],
      env
    )
    // git emits one `diff --git` section per file, in the same order as the
    // name-status listing above.
    const sections = patch.split(/^(?=diff --git )/m).filter((p) => p.startsWith('diff --git '))
    return {
      files: files.map((file, i) => {
        const section = sections[i] ?? ''
        return {
          ...file,
          patch:
            section.length > MAX_PATCH_CHARS
              ? `${section.slice(0, MAX_PATCH_CHARS)}\n... (diff truncated)`
              : section
        }
      })
    }
  })
}

/**
 * Line and file totals of everything a worktree changed since it branched,
 * counted exactly like {@link getWorktreeChanges} (commits, uncommitted edits
 * and untracked files) but without building patches (WS9-28).
 */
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
      // Binary files report `-` for both counts.
      churn.additions += Number(add) || 0
      churn.deletions += Number(del) || 0
    }
    return churn
  })
}

/**
 * Run `fn` against a throwaway index holding the worktree's full working tree,
 * with `range` diffing that index against the merge base with its checkout. The
 * worktree's own index and files are never touched while an agent works.
 */
async function withWorktreeIndex<T>(
  worktreeId: string,
  folderPath: string | undefined,
  fn: (wt: WorktreeInfo, range: string[], env: Record<string, string>) => Promise<T>
): Promise<T> {
  return withResolvedWorktreeIndex(await resolveWorktree(worktreeId, folderPath), fn)
}

async function withResolvedWorktreeIndex<T>(
  resolved: { wt: WorktreeInfo; checkout: string },
  fn: (wt: WorktreeInfo, range: string[], env: Record<string, string>) => Promise<T>
): Promise<T> {
  const { wt, checkout } = resolved
  const mergeBase = (await gitOk(checkout, ['merge-base', 'HEAD', wt.branch])).trim()
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'kleron-changes-'))
  try {
    const env = { GIT_INDEX_FILE: path.join(tmp, 'index') }
    await gitOk(wt.path, ['read-tree', 'HEAD'], env)
    await gitOk(wt.path, ['add', '-A'], env)
    return await fn(wt, ['--cached', mergeBase], env)
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}
