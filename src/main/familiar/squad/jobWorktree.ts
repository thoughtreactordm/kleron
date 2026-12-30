// Names a job's worktree for its branch: `pip/ws9-4-dock-tabs` lives in
// `<repo>/.claude/worktrees/pip-ws9-4-dock-tabs`. A taken name takes `-2`, `-3`… No UUIDs. Every
// worktree it hands out carries the squad's pre-push hook. Electron-free.

import fs from 'fs'
import path from 'path'
import { createGit } from '../../git/gitService'
import { ensureGitignore, isGitWorkTree } from '../../git/WorktreeService'
import { worktreeDirFor } from '../../../shared/familiar/squad'
import type { PreparedWorktree } from '../../../shared/spaces'
import { familiarOfBranch, installSquadHooks } from './squadHooks'

const WORKTREES_DIR = path.join('.claude', 'worktrees')

/** The highest suffix tried before giving up: a sign something else is wrong. */
const MAX_SUFFIX = 50

/** A job's base branch isn't in the repo: retrying won't make it appear. */
export class MissingBaseError extends Error {
  constructor(repo: string, base: string) {
    super(
      `${base} isn't a local branch in ${path.basename(repo)}. Create it, or fix the workstream's integration branch, then retry.`
    )
    this.name = 'MissingBaseError'
  }
}

/** The job's folder isn't in a git repo: retrying won't make it one. */
export class NotARepoError extends Error {
  constructor(repo: string) {
    super(
      `${path.basename(repo)} isn't a git repo, so a job has no worktree to work in. Run \`git init\` there and commit, then retry.`
    )
    this.name = 'NotARepoError'
  }
}

async function branchExists(cwd: string, branch: string): Promise<boolean> {
  // simple-git only rejects a failed command that wrote to stderr, and
  // `--quiet` writes nothing: a missing branch resolves with empty output.
  const out = await createGit(cwd)
    .raw(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])
    .catch(() => '')
  return out.trim() !== ''
}

export interface PrepareJobWorktreeOptions {
  /** Install squad pre-push & hard-line hooks. Defaults to true for Familiar jobs. */
  squadHooks?: boolean
}

/**
 * Cut a worktree for `branch` from `base` (a local branch, else the repo's HEAD), or re-open the
 * `existing` path a parked job left (re-adding it when only the branch survived). When `squadHooks`
 * is enabled (the default), squad hooks are (re)installed first; a worktree they can't go in is
 * an error.
 */
export async function prepareJobWorktree(
  repo: string,
  branch: string,
  existing?: string,
  base?: string,
  options?: PrepareJobWorktreeOptions
): Promise<PreparedWorktree> {
  const installHooks = options?.squadHooks ?? true
  const familiar = installHooks ? familiarOfBranch(branch) : null
  const prepared = await cutOrReuse(repo, branch, existing, base)
  if (familiar) await installSquadHooks(prepared.path, familiar)
  return prepared
}

async function cutOrReuse(
  repo: string,
  branch: string,
  existing: string | undefined,
  base: string | undefined
): Promise<PreparedWorktree> {
  const git = createGit(repo)
  if (existing) {
    const id = path.basename(existing)
    if (fs.existsSync(existing)) return { id, branch, path: existing }
    if (await branchExists(repo, branch)) {
      await git.raw(['worktree', 'prune']).catch(() => {
        // pruning stale worktree records is housekeeping; a real problem fails the add below
      })
      await git.raw(['worktree', 'add', existing, branch])
      return { id, branch, path: existing }
    }
    // Both gone: start over under the same name.
  }

  if (base && !(await branchExists(repo, base))) throw new MissingBaseError(repo, base)
  // Worktrees need a repo, and a commit in it to branch from.
  try {
    await git.revparse(['--verify', 'HEAD'])
  } catch {
    if (!(await isGitWorkTree(repo))) throw new NotARepoError(repo)
    throw new Error(`${repo} has no commits yet, so there's nothing to branch a job from.`)
  }

  await ensureGitignore(repo)
  await git.raw(['worktree', 'prune']).catch(() => {
    // pruning stale worktree records is housekeeping; a real problem fails the add below
  })
  for (let n = 1; n <= MAX_SUFFIX; n++) {
    const name = n === 1 ? branch : `${branch}-${n}`
    const id = worktreeDirFor(name)
    const dir = path.join(repo, WORKTREES_DIR, id)
    if (fs.existsSync(dir) || (await branchExists(repo, name))) continue
    await git.raw(['worktree', 'add', '-b', name, dir, ...(base ? [`refs/heads/${base}`] : [])])
    return { id, branch: name, path: dir }
  }
  throw new Error(`Every name from ${branch} to ${branch}-${MAX_SUFFIX} is taken.`)
}
