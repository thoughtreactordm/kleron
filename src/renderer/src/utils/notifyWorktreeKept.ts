import type { WorktreeKept } from '@shared/worktree'

/** The work landed, but its worktree is still there. `next` says how to bring over the new changes. */
export function notifyWorktreeKept(title: string, kept: WorktreeKept, next: string): void {
  useToast().add({
    title,
    description:
      kept.reason === 'new-changes'
        ? `It has new changes that are not in your checkout yet. ${next}`
        : `Git would not remove it: ${kept.detail ?? 'no reason given'}. Discard the worktree if you no longer need it.`,
    color: 'warning',
    icon: 'i-tabler-alert-triangle'
  })
}
