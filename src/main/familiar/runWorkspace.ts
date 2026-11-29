// familiar/runWorkspace.ts — a run's branch as the FamiliarPanel works with it
// (WS31-15). Familiar shares one worktree per project and detaches it between
// runs (D15), so what a run changed is read from git (`base..branch`), not from
// the worktree folder; only a worktree still holding the branch adds its
// uncommitted files. Everything runs against the access's project, never the
// window's active repo. Electron-free.

import fs from 'fs'
import path from 'path'
import { createGit } from '../git/gitService'
import type { Run, RunChangedFile, RunFileDiff, RunWorkspace } from '../../shared/familiar/types'
import { findPullRequest } from './github'
import { branchExists } from './worktree'

/** Review opens one tab per file; past this the diff is better read on the PR. */
export const MAX_DIFF_FILES = 100

/** What the readers need: the run's branch and the project it lives in. */
export interface RunBranchRef {
  run: Run
  projectRoot: string
}

const STATUS: Readonly<Record<string, RunChangedFile['status']>> = {
  A: 'added',
  M: 'modified',
  D: 'deleted',
  R: 'renamed',
  C: 'added',
  T: 'modified'
}

async function currentBranch(cwd: string): Promise<string | null> {
  const out = await createGit(cwd)
    .raw(['branch', '--show-current'])
    .catch(() => '') // not a git checkout, or detached: no current branch (null)
  return out.trim() || null
}

/** `git diff --name-status base branch`: the run's committed changes. */
async function committedFiles(
  projectRoot: string,
  base: string,
  branch: string
): Promise<RunChangedFile[]> {
  const out = await createGit(projectRoot).raw(['diff', '--name-status', '-M', base, branch])
  return out
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const parts = line.split('\t')
      return {
        path: parts[parts.length - 1],
        status: STATUS[parts[0][0]] ?? 'modified',
        uncommitted: false
      }
    })
}

/** `git status --porcelain` in the worktree, while it holds the run's branch. */
async function uncommittedFiles(worktree: string): Promise<RunChangedFile[]> {
  const out = await createGit(worktree).raw(['status', '--porcelain'])
  return out
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const code = line.slice(0, 2)
      const file = line.slice(3).trim()
      const status: RunChangedFile['status'] =
        code.includes('?') || code.includes('A')
          ? 'added'
          : code.includes('D')
            ? 'deleted'
            : code.includes('R')
              ? 'renamed'
              : 'modified'
      return {
        path: file.includes(' -> ') ? file.split(' -> ')[1] : file,
        status,
        uncommitted: true
      }
    })
}

/** The run's branch and its changes, without the PR lookup. */
async function inspectRun({
  run,
  projectRoot
}: RunBranchRef): Promise<Omit<RunWorkspace, 'pr' | 'prError'>> {
  const branch = run.recovery?.branch ?? null
  const base = run.recovery?.base ?? null
  const worktree = run.worktree ?? run.recovery?.worktree ?? null
  const worktreeExists = !!worktree && fs.existsSync(worktree)
  const [exists, worktreeBranch, checkoutBranch] = await Promise.all([
    branch ? branchExists(projectRoot, branch) : Promise.resolve(false),
    worktreeExists ? currentBranch(worktree!) : Promise.resolve(null),
    currentBranch(projectRoot)
  ])

  const files = new Map<string, RunChangedFile>()
  if (branch && base && exists) {
    for (const f of await committedFiles(projectRoot, base, branch)) files.set(f.path, f)
  }
  if (worktreeExists && branch && worktreeBranch === branch) {
    for (const f of await uncommittedFiles(worktree!)) files.set(f.path, f)
  }

  return {
    runId: run.id,
    projectRoot,
    branch,
    base,
    branchExists: exists,
    worktree,
    worktreeExists,
    worktreeBranch,
    checkoutBranch,
    files: [...files.values()].sort((a, b) => a.path.localeCompare(b.path))
  }
}

export async function readRunWorkspace(ref: RunBranchRef): Promise<RunWorkspace> {
  const branch = ref.run.recovery?.branch
  const [ws, found] = await Promise.all([
    inspectRun(ref),
    branch ? findPullRequest(ref.projectRoot, branch) : Promise.resolve({ pr: null, error: null })
  ])
  return { ...ws, pr: found.pr, prError: found.error }
}

async function showAt(projectRoot: string, ref: string, file: string): Promise<string> {
  // A file missing on one side (added or deleted) diffs against empty.
  return createGit(projectRoot)
    .show([`${ref}:${file}`])
    .catch(() => '') // absent on that side: diffs against empty
}

/** Each changed file's base and branch content; uncommitted files read from the worktree. */
export async function readRunDiff(ref: RunBranchRef): Promise<RunFileDiff[]> {
  const ws = await inspectRun(ref)
  if (!ws.branch || !ws.base) throw new Error('This run never cut a branch, so it has no changes.')
  if (!ws.branchExists) {
    throw new Error(
      `Branch ${ws.branch} no longer exists: it was discarded, or deleted after its PR merged.`
    )
  }
  if (ws.files.length > MAX_DIFF_FILES) {
    throw new Error(
      `The run changed ${ws.files.length} files, more than the ${MAX_DIFF_FILES} Review opens. ` +
        'Read it on the PR, or check out the branch and diff it there.'
    )
  }
  const { projectRoot, base, branch, worktree } = ws
  return Promise.all(
    ws.files.map(async (f) => ({
      path: f.path,
      original: await showAt(projectRoot, base, f.path),
      modified: f.uncommitted
        ? // a file deleted in the worktree reads as empty
          await fs.promises.readFile(path.join(worktree!, f.path), 'utf8').catch(() => '')
        : await showAt(projectRoot, branch, f.path)
    }))
  )
}

/** Switch the project's main checkout to the run's branch, saying why when git refuses. */
export async function checkoutRunBranch({ run, projectRoot }: RunBranchRef): Promise<void> {
  const branch = run.recovery?.branch
  if (!branch) throw new Error('This run never cut a branch.')
  if (!(await branchExists(projectRoot, branch))) {
    throw new Error(
      `Branch ${branch} no longer exists: it was discarded, or deleted after its PR merged.`
    )
  }
  try {
    await createGit(projectRoot).raw(['switch', branch])
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (/already (checked out|used by worktree)/i.test(message)) {
      throw new Error(
        `The Familiar worktree still holds ${branch}: a run is working it, or stopped with ` +
          'uncommitted changes. Wait for the run to end, or resume or discard it.'
      )
    }
    if (/would be overwritten|local changes/i.test(message)) {
      throw new Error(
        `Your main checkout has uncommitted changes that ${branch} would overwrite. ` +
          'Commit or stash them, then try again.'
      )
    }
    throw err
  }
}
