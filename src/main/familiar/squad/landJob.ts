// familiar/squad/landJob.ts — a finished card job lands on its workstream's
// integration branch: the base is fast-forwarded to the job's branch, never
// merged into. A base that moved on since the job was cut gets the job's
// commits rebased onto it first; a rebase that conflicts is left for you.
// Electron-free.

import { execFile } from '../../platform/process'
import path from 'path'

export type LandResult =
  | { ok: true; moved: boolean }
  | {
      ok: false
      /** Short, for the job's wait reason. */
      reason: string
      /** What happened and what to do, for the stuck ask. */
      note: string
    }

/** One landing at a time: two jobs fast-forwarding one base would race. */
let queue: Promise<unknown> = Promise.resolve()

/** Fast-forward `base` to the job's `branch`, checked out in `worktree`. */
export function landOnBase(worktree: string, branch: string, base: string): Promise<LandResult> {
  const run = queue.then(() => land(worktree, branch, base))
  queue = run.catch(() => {
    // the caller gets this landing's error; the queue only keeps landings one at a time
  })
  return run
}

interface GitRun {
  ok: boolean
  out: string
  /** The first line git complained with. */
  error: string
}

/**
 * Run git for its exit code. simple-git doesn't reject a command that fails
 * quietly (`merge-base --is-ancestor`), so this goes to git directly.
 */
function git(cwd: string, args: string[]): Promise<GitRun> {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, timeout: 60_000, windowsHide: true }, (err, out, stderr) => {
      const error =
        [String(stderr), String(out), err?.message ?? '']
          .flatMap((t) => t.split('\n'))
          .map((l) => l.trim())
          .find(Boolean) ?? 'git failed'
      resolve({ ok: !err, out: String(out), error })
    })
  })
}

async function tipOf(cwd: string, branch: string): Promise<string | null> {
  const run = await git(cwd, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])
  return run.ok ? run.out.trim() || null : null
}

async function isAncestor(cwd: string, a: string, b: string): Promise<boolean> {
  return (await git(cwd, ['merge-base', '--is-ancestor', a, b])).ok
}

/** The worktree `branch` is checked out in, or null. */
async function checkedOutAt(cwd: string, branch: string): Promise<string | null> {
  const { out } = await git(cwd, ['worktree', 'list', '--porcelain'])
  let dir: string | null = null
  for (const line of out.split('\n')) {
    if (line.startsWith('worktree ')) dir = line.slice('worktree '.length).trim()
    else if (line.trim() === `branch refs/heads/${branch}`) return dir
  }
  return null
}

async function land(worktree: string, branch: string, base: string): Promise<LandResult> {
  // Tracked changes left out of a commit would be left behind.
  const status = await git(worktree, ['status', '--porcelain', '--untracked-files=no'])
  if (!status.ok) {
    return {
      ok: false,
      reason: "Its worktree can't be read",
      note: `git couldn't read ${worktree} (${status.error}), so nothing landed on ${base}.`
    }
  }
  if (status.out.trim()) {
    return {
      ok: false,
      reason: 'It left uncommitted changes',
      note: `${branch} has uncommitted changes in ${worktree}, so nothing landed on ${base}. Retry with a hint to commit them, or take it over.`
    }
  }

  const baseTip = await tipOf(worktree, base)
  if (!baseTip) {
    return {
      ok: false,
      reason: `${base} is gone`,
      note: `${base} isn't a local branch any more, so ${branch} has nowhere to land. Recreate it or fix the workstream's integration branch, then retry.`
    }
  }
  let tip = await tipOf(worktree, branch)
  if (!tip) {
    return {
      ok: false,
      reason: `${branch} is gone`,
      note: `The job's branch ${branch} is gone, so nothing landed on ${base}.`
    }
  }

  // Nothing of its own: the job changed no code.
  if (await isAncestor(worktree, tip, baseTip)) return { ok: true, moved: false }

  // The base moved on (another card landed): replay this job's commits on it.
  if (!(await isAncestor(worktree, baseTip, tip))) {
    const rebase = await git(worktree, ['rebase', `refs/heads/${base}`])
    if (!rebase.ok) {
      await git(worktree, ['rebase', '--abort'])
      return {
        ok: false,
        reason: `It conflicts with ${base}`,
        note: `${base} moved on since this job started, and ${branch} doesn't rebase onto it cleanly (${rebase.error}). Retry with a hint to rebase onto ${base} and resolve the conflicts, or take it over.`
      }
    }
    tip = (await tipOf(worktree, branch)) ?? tip
  }

  const at = await checkedOutAt(worktree, base)
  if (at) {
    // Checked out (often your main checkout): a fast-forward there updates its
    // files too, and git refuses it rather than touch a change of yours.
    const ff = await git(at, ['merge', '--ff-only', `refs/heads/${branch}`])
    if (!ff.ok) {
      return {
        ok: false,
        reason: `${base} couldn't be fast-forwarded in ${path.basename(at)}`,
        note: `${base} is checked out in ${at}, and git wouldn't fast-forward it to ${branch} (${ff.error}). Commit or stash your changes there and retry, or merge ${branch} yourself.`
      }
    }
  } else {
    // Compare-and-swap: refused if the base moved while this ran.
    const moved = await git(worktree, ['update-ref', `refs/heads/${base}`, tip, baseTip])
    if (!moved.ok) {
      return {
        ok: false,
        reason: `${base} moved while landing`,
        note: `${base} changed while ${branch} was landing on it (${moved.error}). Retry to land it again.`
      }
    }
  }
  return { ok: true, moved: true }
}
