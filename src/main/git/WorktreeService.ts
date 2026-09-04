import path from 'path'
import { readFile, appendFile } from 'fs/promises'
import { getGit, createGit } from './gitService'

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

/**
 * Create a new git worktree with an isolated branch for an agent run.
 */
export async function createWorktree(opts: {
  projectPath: string
  agentLabel: string
  terminalId: string
}): Promise<WorktreeInfo> {
  const git = getGit()
  const now = Date.now()

  let shortHash: string
  try {
    shortHash = (await git.revparse(['--short', 'HEAD'])).trim()
  } catch {
    // No commits yet — create an initial empty commit so worktrees work
    await git.raw(['commit', '--allow-empty', '-m', 'chore: initial commit'])
    shortHash = (await git.revparse(['--short', 'HEAD'])).trim()
  }

  const id = `wt-${now}-${shortHash}`
  const branch = `wt/${now}-${shortHash}`
  const wtPath = path.join(opts.projectPath, '.claude', 'worktrees', id)

  await ensureGitignore(opts.projectPath)

  // Prune stale worktree refs before creating (handles leftover state from crashed sessions)
  await git.raw(['worktree', 'prune']).catch(() => {})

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
    if (!branchName.startsWith('wt/')) continue

    // Derive id from branch name: "wt/1711234567890-a1b2c3" → "wt-1711234567890-a1b2c3"
    const id = branchName.replace('/', '-')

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
 */
export async function mergeWorktree(
  branchName: string,
  worktreePath?: string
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
      await git.raw(['-C', worktreePath, 'commit', '-m', `chore: agent changes from ${branchName}`])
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
 */
export async function removeWorktree(wtPath: string, branchName: string): Promise<void> {
  const git = getGit()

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
      patches[file] = ''
    }
  }

  return { files, patches }
}
