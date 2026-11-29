import { useGitStore } from '@renderer/stores/git'
import { copyCommandAction, notifyError } from '@renderer/utils/notifyError'

export type GitSyncOp = 'push' | 'pull' | 'fetch'

const TITLES: Record<GitSyncOp, string> = {
  push: 'Push failed',
  pull: 'Pull failed',
  fetch: 'Fetch failed'
}

/** The git command main runs for `op` (`git:push` sets an upstream when there is none). */
export function gitSyncCommand(op: GitSyncOp): string {
  if (op !== 'push') return `git ${op}`
  const git = useGitStore()
  return !git.hasUpstream && git.branch
    ? `git push --set-upstream origin ${git.branch}`
    : 'git push'
}

/**
 * Report a failed push, pull or fetch with Retry and Copy git command, shared
 * by the Git panel (`useGitActions`) and the palette (`useGitCommands`).
 */
export function notifyGitSyncFailure(
  op: GitSyncOp,
  error: unknown,
  retry: () => Promise<void>
): void {
  notifyError({
    title: TITLES[op],
    error,
    icon: 'i-lucide-git-branch',
    actions: [
      { label: 'Retry', icon: 'i-lucide-rotate-ccw', onClick: retry },
      copyCommandAction(gitSyncCommand(op), 'Copy git command')
    ]
  })
}
