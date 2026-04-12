// =============================================================================
// Phase X — WS-D — stashSnapshot
// =============================================================================
// Thin wrapper over `git stash push` / `git stash pop` for the apply-path
// rollback contract.
//
// Contract (from WS-D spec §Roll-back Semantics):
//   - Before every write: stashPush creates a named stash for the proposal.
//   - The write is atomic; stashPop reverts it cleanly via the named stash ref.
//   - -u flag is always passed: untracked files are included in the snapshot
//     (defense in depth — rare for an edit path, but correct).
//   - The stash message is 'allurbase/proposal/<proposalId>' for traceability.
//
// Reference: WS-D spec §The stash-based contract, §Known failure modes.
// =============================================================================

import { execFile } from 'child_process'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

/**
 * Thrown when a `git stash` operation exits non-zero. Callers surface this
 * as a hard stop — the apply path must not write the file if stash fails.
 */
export class GitStashError extends Error {
  constructor(
    message: string,
    public readonly stderr: string
  ) {
    super(message)
    this.name = 'GitStashError'
  }
}

/**
 * Runs `git stash push -u -m 'allurbase/proposal/<proposalId>'` in `cwd`.
 *
 * Returns `'stash@{0}'` — the stash is always at the top of the stack after a
 * successful push, so we don't need to parse the stash list.
 *
 * Throws `GitStashError` if git exits non-zero (e.g. dirty merge state,
 * not a git repo, git not found). The apply path must abort before writing.
 */
export async function stashPush(cwd: string, proposalId: string): Promise<string> {
  const label = `allurbase/proposal/${proposalId}`
  try {
    await execFileAsync('git', ['stash', 'push', '-u', '-m', label], { cwd })
  } catch (err: unknown) {
    const e = err as { stderr?: string; message?: string }
    throw new GitStashError(
      `git stash push failed for proposal "${proposalId}": ${e.message ?? String(err)}`,
      e.stderr ?? ''
    )
  }
  // After a successful push the new stash is always at stash@{0}.
  return 'stash@{0}'
}

/**
 * Runs `git stash pop <stashRef>` in `cwd`.
 *
 * Throws `GitStashError` if git exits non-zero. Callers (undo path, auto-
 * revert) surface this to the renderer — the user may need to resolve manually.
 */
export async function stashPop(cwd: string, stashRef: string): Promise<void> {
  try {
    await execFileAsync('git', ['stash', 'pop', stashRef], { cwd })
  } catch (err: unknown) {
    const e = err as { stderr?: string; message?: string }
    throw new GitStashError(
      `git stash pop failed for ref "${stashRef}": ${e.message ?? String(err)}`,
      e.stderr ?? ''
    )
  }
}
