import path from 'path'
import { readFile, appendFile } from 'fs/promises'
import { getGit } from './gitService'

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
  const shortHash = (await git.revparse(['--short', 'HEAD'])).trim()

  const id = `wt-${now}-${shortHash}`
  const branch = `wt/${now}-${shortHash}`
  const wtPath = path.join(opts.projectPath, '.claude', 'worktrees', id)

  await ensureGitignore(opts.projectPath)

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
 */
export async function listWorktrees(): Promise<WorktreeInfo[]> {
  const git = getGit()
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
 * Detects conflicts, aborts automatically, and returns a structured result.
 */
export async function mergeWorktree(
  branchName: string
): Promise<{ success: boolean; error?: string }> {
  try {
    await getGit().merge([branchName])
    return { success: true }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    const isConflict =
      /CONFLICTS|Automatic merge failed|merge conflict/i.test(message)

    if (isConflict) {
      try {
        await getGit().merge(['--abort'])
      } catch {
        // abort failed — the repo may already be in a clean state
      }
      return {
        success: false,
        error:
          'Merge conflicts detected \u2014 resolve manually in the terminal, then merge again.'
      }
    }

    return { success: false, error: message }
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
 * Returns file names and per-file patch strings.
 */
export async function getWorktreeDiff(
  branchName: string
): Promise<{ files: string[]; patches: Record<string, string> }> {
  const git = getGit()
  const status = await git.status()
  const currentBranch = status.current ?? 'HEAD'

  const range = `${currentBranch}...${branchName}`

  const namesRaw = await git.raw(['diff', '--name-only', range])
  const files = namesRaw.trim().split('\n').filter(Boolean)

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
