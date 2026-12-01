// familiar/worktree.ts — the git side of a Familiar run (spec-familiar D15): one
// long-lived worktree per project at `.claude/worktrees/familiar`, a fresh
// `wt/familiar-<card>` branch per card. The `wt/` prefix keeps the branch in
// `listWorktrees`, so card bindings survive the project-open prune and the
// merge/discard handlers find them. Every command runs against the access's
// project, never the window's active repo.

import fs from 'fs'
import path from 'path'
import { createGit } from '../git/gitService'
import { ensureGitignore } from '../git/WorktreeService'

/** What a worktree holds right now, against the commit its branch was cut from. */
export interface WorktreeState {
  branch: string | null
  commits: string[]
  dirtyFiles: string[]
}

/** The worktree has uncommitted changes and isn't on the run's branch. */
export class DirtyWorktreeError extends Error {
  constructor(readonly files: string[]) {
    super(`The Familiar worktree has uncommitted changes (${files.slice(0, 5).join(', ')})`)
  }
}

/** Git, always against the access's project (see `worktree.ts`). */
export interface FamiliarGit {
  /** Create the project's Familiar worktree if it's missing; returns its path. */
  ensureWorktree(projectRoot: string): Promise<string>
  /** The main checkout's HEAD commit. */
  head(projectRoot: string): Promise<string>
  /** The branch the main checkout has checked out; null on a detached HEAD. */
  checkedOutBranch(projectRoot: string): Promise<string | null>
  /** The project's default branch tip (`origin/HEAD`, else `main` / `master`), else HEAD. */
  defaultHead(projectRoot: string): Promise<string>
  /** Detach a clean worktree at `commit`, for an upkeep run. Throws `DirtyWorktreeError`. */
  detach(worktree: string, commit: string): Promise<void>
  /** Check `branch` out in the worktree, cutting it from `base` when new. Throws `DirtyWorktreeError`. */
  checkout(worktree: string, branch: string, base: string): Promise<void>
  inspect(worktree: string, base: string | undefined): Promise<WorktreeState>
  /** Drop the branch's work: reset the worktree off it and delete it. */
  discard(projectRoot: string, worktree: string, branch: string): Promise<void>
  /**
   * Drop the worktree's uncommitted changes, keeping `branch` and its commits.
   * Throws when the worktree isn't on `branch`.
   */
  resetChanges(worktree: string, branch: string): Promise<void>
  /**
   * Detach a clean worktree from `branch` so you can check the branch out
   * elsewhere. A dirty worktree keeps it, for the inbox's Resume.
   */
  release(worktree: string, branch: string): Promise<void>
  branchExists(projectRoot: string, branch: string): Promise<boolean>
  /** `git diff <base>` in the worktree: the branch's commits plus its uncommitted edits. */
  patch(worktree: string, base: string): Promise<string>
  /** A local branch's tip commit; null when there's no such branch. */
  branchTip(projectRoot: string, branch: string): Promise<string | null>
  /** Create `branch` at `sha` without checking it out. Throws when it exists. */
  cutBranch(projectRoot: string, branch: string, sha: string): Promise<void>
  /** Commits on `to` that `from` lacks (`git log from..to`), newest first. */
  commitsBetween(projectRoot: string, from: string, to: string): Promise<string[]>
  /** `git log --oneline from..to`, newest first, at most `max` lines. */
  onelineLog(projectRoot: string, from: string, to: string, max: number): Promise<string[]>
  /**
   * `git merge --ff-only <branch>` into `target`, in a clean worktree that
   * ends detached; returns `target`'s new tip. Throws when it can't fast-forward.
   */
  fastForward(worktree: string, target: string, branch: string): Promise<string>
  /** Delete a local branch no worktree has out. A missing one is fine. */
  deleteBranch(projectRoot: string, branch: string): Promise<void>
  /** Whether `commit` is an ancestor of (or is) `ref`: `git merge-base --is-ancestor`. */
  isAncestor(projectRoot: string, commit: string, ref: string): Promise<boolean>
  /**
   * Merge `commit` into `branch` in a clean worktree that ends detached. On a
   * conflict the merge is aborted and the conflicted files come back.
   */
  mergeInto(worktree: string, branch: string, commit: string, message: string): Promise<MergeResult>
  /** Write `content` to `name` in the worktree's own git dir (never committed); returns its path. */
  writeGitFile(worktree: string, name: string, content: string): Promise<string>
}

/** A merge's outcome: the branch's new tip, or the files that conflicted. */
export type MergeResult = { ok: true; sha: string } | { ok: false; conflicts: string[] }

export const FAMILIAR_WORKTREE_DIR = path.join('.claude', 'worktrees', 'familiar')

function samePath(a: string, b: string): boolean {
  const real = (p: string): string => {
    try {
      return fs.realpathSync(p)
    } catch {
      // the path doesn't exist (yet): compare it as a resolved path instead
      return path.resolve(p)
    }
  }
  return real(a) === real(b)
}

async function dirtyFiles(cwd: string): Promise<string[]> {
  const out = await createGit(cwd).raw(['status', '--porcelain'])
  return out
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => line.slice(3).trim())
}

export async function branchExists(cwd: string, branch: string): Promise<boolean> {
  // simple-git only rejects a failed command that wrote to stderr, and
  // `--quiet` writes nothing: a missing branch resolves with empty output.
  const out = await createGit(cwd)
    .raw(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])
    .catch(() => '') // a missing branch reads as empty: it doesn't exist
  return out.trim() !== ''
}

/** A project's default branch: its name and the ref its tip is read from. */
export interface DefaultBranch {
  /** `main`. */
  name: string
  /** `refs/heads/main`, or `refs/remotes/origin/main` when there's no local branch. */
  ref: string
}

async function refExists(cwd: string, ref: string): Promise<boolean> {
  const out = await createGit(cwd)
    .raw(['rev-parse', '--verify', '--quiet', ref])
    .catch(() => '') // a missing ref reads as empty: it doesn't exist
  return out.trim() !== ''
}

/**
 * The default branch: what `origin/HEAD` points at, else `init.defaultBranch`,
 * `main` or `master`. Null when none exists (a repo with no commits on them).
 */
export async function defaultBranch(projectRoot: string): Promise<DefaultBranch | null> {
  const git = createGit(projectRoot)
  // no origin/HEAD (no remote, or never set): fall through to the other names
  const remoteHead = (
    await git.raw(['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']).catch(() => '')
  ).trim()
  // an unset init.defaultBranch exits non-zero: no configured name
  const configured = (await git.raw(['config', 'init.defaultBranch']).catch(() => '')).trim()
  const names = [remoteHead.replace(/^refs\/remotes\/origin\//, ''), configured, 'main', 'master']
  for (const name of names.filter(Boolean)) {
    if (await refExists(projectRoot, `refs/heads/${name}`))
      return { name, ref: `refs/heads/${name}` }
    if (await refExists(projectRoot, `refs/remotes/origin/${name}`)) {
      return { name, ref: `refs/remotes/origin/${name}` }
    }
  }
  return null
}

export function createFamiliarGit(): FamiliarGit {
  return {
    async ensureWorktree(projectRoot) {
      const wt = path.join(projectRoot, FAMILIAR_WORKTREE_DIR)
      const git = createGit(projectRoot)
      const listed = (await git.raw(['worktree', 'list', '--porcelain']))
        .split('\n')
        .filter((line) => line.startsWith('worktree '))
        .some((line) => samePath(line.slice('worktree '.length).trim(), wt))
      if (listed && fs.existsSync(wt)) return wt
      await ensureGitignore(projectRoot)
      await git.raw(['worktree', 'prune']).catch(() => {
        // pruning stale worktree records is housekeeping; a real problem fails the add below
      })
      await git.raw(['worktree', 'add', '--detach', wt, 'HEAD'])
      return wt
    },

    async head(projectRoot) {
      return (await createGit(projectRoot).revparse(['HEAD'])).trim()
    },

    async checkedOutBranch(projectRoot) {
      const ref = await createGit(projectRoot)
        .raw(['symbolic-ref', '--quiet', '--short', 'HEAD'])
        .catch(() => '') // detached HEAD: no checked-out branch (null)
      return ref.trim() || null
    },

    async defaultHead(projectRoot) {
      const branch = await defaultBranch(projectRoot)
      return (await createGit(projectRoot).revparse([branch?.ref ?? 'HEAD'])).trim()
    },

    async detach(worktree, commit) {
      const dirty = await dirtyFiles(worktree)
      if (dirty.length) throw new DirtyWorktreeError(dirty)
      await createGit(worktree).raw(['switch', '--detach', commit])
    },

    async checkout(worktree, branch, base) {
      const git = createGit(worktree)
      const current = (await git.raw(['branch', '--show-current'])).trim()
      // Resuming on its own branch keeps whatever the last run left.
      if (current === branch) return
      const dirty = await dirtyFiles(worktree)
      if (dirty.length) throw new DirtyWorktreeError(dirty)
      await git.raw(
        (await branchExists(worktree, branch)) ? ['switch', branch] : ['switch', '-c', branch, base]
      )
    },

    async inspect(worktree, base): Promise<WorktreeState> {
      if (!fs.existsSync(worktree)) return { branch: null, commits: [], dirtyFiles: [] }
      const git = createGit(worktree)
      const branch = (await git.raw(['branch', '--show-current'])).trim() || null
      // a base that no longer resolves leaves no commits to list
      const log = base ? await git.raw(['log', '--format=%H', `${base}..HEAD`]).catch(() => '') : ''
      return {
        branch,
        commits: log.split('\n').filter(Boolean),
        dirtyFiles: await dirtyFiles(worktree)
      }
    },

    async release(worktree, branch) {
      if (!fs.existsSync(worktree)) return
      const git = createGit(worktree)
      if ((await git.raw(['branch', '--show-current'])).trim() !== branch) return
      if ((await dirtyFiles(worktree)).length) return
      await git.raw(['switch', '--detach'])
    },

    branchExists,

    async patch(worktree, base) {
      return createGit(worktree).raw(['diff', base])
    },

    async branchTip(projectRoot, branch) {
      const out = await createGit(projectRoot)
        .raw(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])
        .catch(() => '') // no such branch: no tip (null)
      return out.trim() || null
    },

    async cutBranch(projectRoot, branch, sha) {
      await createGit(projectRoot).raw(['branch', '--no-track', branch, sha])
    },

    async commitsBetween(projectRoot, from, to) {
      const out = await createGit(projectRoot).raw(['log', '--format=%H', `${from}..${to}`])
      return out.split('\n').filter(Boolean)
    },

    async onelineLog(projectRoot, from, to, max) {
      const out = await createGit(projectRoot).raw([
        'log',
        '--oneline',
        '--no-decorate',
        `--max-count=${max}`,
        `${from}..${to}`
      ])
      return out.split('\n').filter(Boolean)
    },

    async fastForward(worktree, target, branch) {
      const dirty = await dirtyFiles(worktree)
      if (dirty.length) throw new DirtyWorktreeError(dirty)
      const git = createGit(worktree)
      await git.raw(['switch', target])
      try {
        await git.raw(['merge', '--ff-only', '--quiet', branch])
        return (await git.revparse(['HEAD'])).trim()
      } finally {
        await git.raw(['switch', '--detach'])
      }
    },

    async deleteBranch(projectRoot, branch) {
      if (await branchExists(projectRoot, branch)) {
        await createGit(projectRoot).raw(['branch', '-D', branch])
      }
    },

    async isAncestor(projectRoot, commit, ref) {
      // `--is-ancestor` answers by exit code alone, which simple-git doesn't
      // reject on, so ask for the merge base: it is `commit` exactly when it's an ancestor.
      const git = createGit(projectRoot)
      const [full, base] = await Promise.all([
        git.revparse([commit]),
        git.raw(['merge-base', commit, ref]).catch(() => '') // no common ancestor: not an ancestor
      ])
      return base.trim() === full.trim()
    },

    async mergeInto(worktree, branch, commit, message) {
      const dirty = await dirtyFiles(worktree)
      if (dirty.length) throw new DirtyWorktreeError(dirty)
      const git = createGit(worktree)
      await git.raw(['switch', branch])
      try {
        let failure: unknown = null
        await git.raw(['merge', '--no-ff', '--no-edit', '-m', message, commit]).catch((err) => {
          // kept and rethrown below unless the merge left conflicts, which are returned instead
          failure = err
        })
        // A conflict exits non-zero with its report on stdout, which simple-git may not reject.
        const conflicts = (await git.raw(['diff', '--name-only', '--diff-filter=U']))
          .split('\n')
          .filter(Boolean)
        // no MERGE_HEAD means no merge in progress
        const merging = (
          await git.raw(['rev-parse', '--verify', '--quiet', 'MERGE_HEAD']).catch(() => '')
        ).trim()
        if (conflicts.length || merging) {
          await git.raw(['merge', '--abort'])
          return { ok: false, conflicts }
        }
        if (failure) throw failure
        return { ok: true, sha: (await git.revparse(['HEAD'])).trim() }
      } finally {
        await git.raw(['switch', '--detach'])
      }
    },

    async writeGitFile(worktree, name, content) {
      const dir = (await createGit(worktree).raw(['rev-parse', '--absolute-git-dir'])).trim()
      const file = path.join(dir, name)
      await fs.promises.writeFile(file, content, 'utf8')
      return file
    },

    async resetChanges(worktree, branch) {
      const git = createGit(worktree)
      if ((await git.raw(['branch', '--show-current'])).trim() !== branch) {
        throw new Error(`The Familiar worktree isn't on ${branch} anymore`)
      }
      await git.raw(['reset', '--hard'])
      await git.raw(['clean', '-fd'])
    },

    async discard(projectRoot, worktree, branch) {
      if (fs.existsSync(worktree)) {
        const git = createGit(worktree)
        if ((await git.raw(['branch', '--show-current'])).trim() === branch) {
          await git.raw(['reset', '--hard'])
          await git.raw(['clean', '-fd'])
          await git.raw(['switch', '--detach'])
        }
      }
      if (await branchExists(projectRoot, branch)) {
        await createGit(projectRoot).raw(['branch', '-D', branch])
      }
    }
  }
}
