import { useCommandRegistry } from '../useCommandRegistry'
import { useCommandPaletteStore } from '@renderer/stores/commandPalette'
import { useGitStore } from '@renderer/stores/git'
import { useAppStore } from '@renderer/stores/app'
import { notifyError } from '@renderer/utils/notifyError'
import { notifyGitSyncFailure, type GitSyncOp } from '../gitSyncFailure'

/**
 * Git command palette wiring.
 *
 * Zero-arg ops (pull/push/fetch/stash/stash-pop) are registered as command
 * actions and run when their palette entry is selected. The input/confirm ops
 * are driven by CommandPalette.vue's in-palette git sub-phase, which collects
 * the branch/text/confirmation and then calls the exported `run*` helpers
 * below.
 *
 * Unlike `useGitActions` (panel-bound, surfaces errors into inline refs and
 * queues diffs for review), these helpers are headless: feedback is via toast
 * because the palette closes before the op resolves.
 */

/** True (and warns) when no project is open — callers should bail. */
function noProject(): boolean {
  if (useAppStore().currentProject) return false
  useToast().add({
    title: 'No project open',
    color: 'warning',
    icon: 'i-lucide-alert-triangle'
  })
  return true
}

/**
 * Run a git op, refresh panel state, and toast the outcome. The catch is where
 * merge/rebase conflicts and push/pull rejections surface to the user.
 */
async function runGitOp(
  fn: () => Promise<void>,
  ok: { title: string; icon: string },
  failTitle: string,
  /** Push, pull and fetch failures offer Retry and Copy git command. */
  sync?: GitSyncOp
): Promise<void> {
  if (noProject()) return
  const gitStore = useGitStore()
  const toast = useToast()
  try {
    await fn()
    await gitStore.refreshPanel()
    toast.add({ title: ok.title, icon: ok.icon, color: 'success' })
  } catch (e) {
    if (sync) notifyGitSyncFailure(sync, e, () => runGitOp(fn, ok, failTitle, sync))
    else notifyError({ title: failTitle, error: e })
  }
}

// ── Exported run* helpers — called by CommandPalette after collecting input ──

export async function runCheckout(branch: string): Promise<void> {
  if (!branch.trim()) return
  await runGitOp(
    () => window.api.gitCheckoutBranch(branch),
    { title: `Checked out ${branch}`, icon: 'i-lucide-git-branch' },
    'Checkout failed'
  )
}

export async function runMerge(branch: string): Promise<void> {
  if (!branch.trim()) return
  await runGitOp(
    () => window.api.gitMerge(branch),
    { title: `Merged ${branch}`, icon: 'i-lucide-git-merge' },
    'Merge failed'
  )
}

export async function runRebase(branch: string): Promise<void> {
  if (!branch.trim()) return
  await runGitOp(
    () => window.api.gitRebase(branch),
    { title: `Rebased onto ${branch}`, icon: 'i-lucide-git-pull-request-arrow' },
    'Rebase failed'
  )
}

export async function runCreateBranch(name: string): Promise<void> {
  const n = name.trim()
  if (!n) {
    useToast().add({
      title: 'Branch name required',
      color: 'warning',
      icon: 'i-lucide-alert-triangle'
    })
    return
  }
  await runGitOp(
    () => window.api.gitCreateBranch(n, true),
    { title: `Created & checked out ${n}`, icon: 'i-lucide-git-branch-plus' },
    'Create branch failed'
  )
}

export async function runCommit(message: string): Promise<void> {
  const msg = message.trim()
  if (!msg) {
    useToast().add({
      title: 'Commit message required',
      color: 'warning',
      icon: 'i-lucide-alert-triangle'
    })
    return
  }
  if (useGitStore().stagedFiles.length === 0) {
    useToast().add({
      title: 'Nothing staged to commit',
      color: 'warning',
      icon: 'i-lucide-alert-triangle'
    })
    return
  }
  await runGitOp(
    () => window.api.gitCommit(msg),
    { title: 'Committed', icon: 'i-lucide-git-commit-horizontal' },
    'Commit failed'
  )
}

export async function runDiscardAll(): Promise<void> {
  await runGitOp(
    () => window.api.gitDiscardAll(),
    { title: 'Discarded all changes', icon: 'i-lucide-trash-2' },
    'Discard failed'
  )
}

// ── Composable: registers the zero-arg ops ──────────────────────────────────

export function useGitCommands(): void {
  const { registerAction } = useCommandRegistry()

  registerAction('git:pull', () =>
    runGitOp(
      () => window.api.gitPull(),
      { title: 'Pulled', icon: 'i-lucide-arrow-down' },
      'Pull failed',
      'pull'
    )
  )
  registerAction('git:push', () =>
    runGitOp(
      () => window.api.gitPush(),
      { title: 'Pushed', icon: 'i-lucide-arrow-up' },
      'Push failed',
      'push'
    )
  )
  registerAction('git:fetch', () =>
    runGitOp(
      () => window.api.gitFetch(),
      { title: 'Fetched', icon: 'i-lucide-refresh-cw' },
      'Fetch failed',
      'fetch'
    )
  )
  registerAction('git:stash', () =>
    runGitOp(
      () => window.api.gitStash(),
      { title: 'Stashed', icon: 'i-lucide-archive' },
      'Stash failed'
    )
  )
  registerAction('git:stash-pop', () =>
    runGitOp(
      () => window.api.gitStashPop(),
      { title: 'Stash popped', icon: 'i-lucide-archive-restore' },
      'Stash pop failed'
    )
  )

  // Input/confirm git ops: in-palette selection intercepts them before cmd.action(),
  // while keyboard shortcuts / external invocations open the palette directly into
  // that git sub-phase.
  const palette = useCommandPaletteStore()
  for (const id of [
    'git:commit',
    'git:create-branch',
    'git:checkout-branch',
    'git:merge',
    'git:rebase',
    'git:discard-all'
  ]) {
    registerAction(id, () => {
      if (noProject()) return
      palette.openGitCommand(id)
    })
  }
}
