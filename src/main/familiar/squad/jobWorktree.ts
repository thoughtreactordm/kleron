// familiar/squad/jobWorktree.ts — a job's worktree, named for its branch
// (spec-familiar-squad R17): `vivi/ws9-4-dock-tabs` lives in
// `<repo>/.claude/worktrees/vivi-ws9-4-dock-tabs`. A taken name takes `-2`,
// `-3`… No UUIDs. Every worktree it hands out carries the squad's pre-push
// hook (`squadHooks.ts`, R3). Electron-free.

import fs from 'fs'
import path from 'path'
import { createGit } from '../../git/gitService'
import { ensureGitignore } from '../../git/WorktreeService'
import { worktreeDirFor } from '../../../shared/familiar/squad'
import type { PreparedWorktree } from '../../../shared/spaces'
import { branchExists } from '../worktree'
import { familiarOfBranch, installSquadHooks } from './squadHooks'

/** Where agent worktrees live, under the repo. */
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

/**
 * Cut a worktree for `branch` from `base` (a local branch, else the repo's HEAD), or, given the `path` a
 * parked job left, pick that one back up (re-adding it when only the branch
 * survived). Either way its squad hooks are (re)installed first, and a
 * worktree they can't go in is an error.
 */
export async function prepareJobWorktree(
  repo: string,
  branch: string,
  existing?: string,
  base?: string
): Promise<PreparedWorktree> {
  const familiar = familiarOfBranch(branch)
  const prepared = await cutOrReuse(repo, branch, existing, base)
  await installSquadHooks(prepared.path, familiar)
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
      await git.raw(['worktree', 'prune']).catch(() => {})
      await git.raw(['worktree', 'add', existing, branch])
      return { id, branch, path: existing }
    }
    // Both gone: start over under the same name.
  }

  if (base && !(await branchExists(repo, base))) throw new MissingBaseError(repo, base)
  // Worktrees need a commit to branch from.
  try {
    await git.revparse(['--verify', 'HEAD'])
  } catch {
    throw new Error(`${repo} has no commits yet, so there's nothing to branch a job from.`)
  }

  await ensureGitignore(repo)
  await git.raw(['worktree', 'prune']).catch(() => {})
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
