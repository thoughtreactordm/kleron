import type { WorktreeKept } from '@shared/worktree'

function whyKept(kept: WorktreeKept, next: string): string {
  switch (kept.reason) {
    case 'new-changes':
      return `It has new changes that are not in your checkout yet. ${next}`
    case 'nested-worktrees':
      return `${kept.detail} You can remove this one after that.`
    case 'refused':
      return `Git would not remove it: ${kept.detail ?? 'no reason given'}. Discard the worktree if you no longer need it.`
  }
}

/** The work landed, but its worktree is still there. `next` says how to bring over the new changes. */
export function notifyWorktreeKept(title: string, kept: WorktreeKept, next: string): void {
  useToast().add({
    title,
    description: whyKept(kept, next),
    color: 'warning',
    icon: 'i-tabler-alert-triangle'
  })
}
