import { computed, ref, type ComputedRef, type Ref } from 'vue'
import { useGitStore } from '@renderer/stores/git'
import { notifyError } from '@renderer/utils/notifyError'
import { fuzzyScore } from '@renderer/utils/fuzzyScore'
import {
  runCheckout,
  runMerge,
  runRebase,
  runCreateBranch,
  runCommit,
  runDiscardAll
} from '@renderer/composables/commands/useGitCommands'
import type { PaletteContext, PaletteGroup } from './types'

// Reached only from command mode: selecting an input/confirm git command enters
// a sub-phase that collects a branch pick, free text, or a confirmation before
// running the op. Mirrors the chat agent→prompt two-phase pattern.
export type GitPhase = 'none' | 'branch' | 'text' | 'confirm'
export type GitOp = 'checkout' | 'merge' | 'rebase' | 'create-branch' | 'commit' | 'discard-all'

/** Git command ids that need input/confirmation — intercepted into the sub-phase. */
const GIT_INPUT_OPS: Record<string, GitOp> = {
  'git:checkout-branch': 'checkout',
  'git:merge': 'merge',
  'git:rebase': 'rebase',
  'git:create-branch': 'create-branch',
  'git:commit': 'commit',
  'git:discard-all': 'discard-all'
}

const GIT_OP_META: Record<GitOp, { label: string; icon: string }> = {
  checkout: { label: 'Checkout', icon: 'i-lucide-git-branch' },
  merge: { label: 'Merge', icon: 'i-lucide-git-merge' },
  rebase: { label: 'Rebase', icon: 'i-lucide-git-pull-request-arrow' },
  'create-branch': { label: 'New Branch', icon: 'i-lucide-git-branch-plus' },
  commit: { label: 'Commit', icon: 'i-lucide-git-commit-horizontal' },
  'discard-all': { label: 'Discard', icon: 'i-lucide-trash-2' }
}

export interface GitMode {
  phase: Ref<GitPhase>
  op: Ref<GitOp | null>
  active: ComputedRef<boolean>
  opMeta: ComputedRef<{ label: string; icon: string } | null>
  /** Whether a command id collects input here instead of running outright. */
  handles: (commandId: string) => boolean
  enter: (commandId: string) => void
  exit: () => void
  /** Leave the sub-phase without touching the search box (mode resets). */
  clear: () => void
  submitText: (value: string) => void
  submitConfirm: () => void
  placeholder: () => string
  emptyLabel: () => string
  groups: (query: string) => PaletteGroup[]
}

/** The git sub-phase under command mode: branch pick, text entry or confirm. */
export function useGitMode(ctx: PaletteContext): GitMode {
  const gitStore = useGitStore()
  const phase = ref<GitPhase>('none')
  const op = ref<GitOp | null>(null)
  const active = computed(() => phase.value !== 'none')
  const opMeta = computed(() => (op.value ? GIT_OP_META[op.value] : null))

  function handles(commandId: string): boolean {
    return !!GIT_INPUT_OPS[commandId]
  }

  function enter(commandId: string): void {
    const next = GIT_INPUT_OPS[commandId]
    if (!next) return
    op.value = next
    phase.value =
      next === 'discard-all'
        ? 'confirm'
        : next === 'create-branch' || next === 'commit'
          ? 'text'
          : 'branch'
    ctx.searchTerm.value = ''
    // Refresh branch data so the picker reflects branches created elsewhere.
    if (phase.value === 'branch') {
      gitStore.refreshPanel().catch((error: unknown) => {
        notifyError({ title: "Couldn't refresh the branch list", error })
      })
    }
    ctx.remeasure()
  }

  function clear(): void {
    phase.value = 'none'
    op.value = null
  }

  function exit(): void {
    clear()
    ctx.searchTerm.value = ''
    ctx.remeasure()
  }

  function submitBranch(branch: string): void {
    const current = op.value
    ctx.close()
    if (current === 'checkout') void runCheckout(branch)
    else if (current === 'merge') void runMerge(branch)
    else if (current === 'rebase') void runRebase(branch)
  }

  function submitText(value: string): void {
    const current = op.value
    ctx.close()
    if (current === 'create-branch') void runCreateBranch(value)
    else if (current === 'commit') void runCommit(value)
  }

  function submitConfirm(): void {
    ctx.close()
    void runDiscardAll()
  }

  function placeholder(): string {
    if (phase.value === 'branch') return 'Select branch…'
    if (phase.value === 'text') {
      return op.value === 'commit' ? 'Commit message…' : 'New branch name…'
    }
    return 'Discard ALL changes? Enter to confirm'
  }

  function emptyLabel(): string {
    if (phase.value === 'branch') return 'No branches found'
    if (phase.value === 'text') {
      return op.value === 'commit' ? 'Type a commit message' : 'Type a branch name'
    }
    return ''
  }

  function branchGroups(rawQuery: string): PaletteGroup[] {
    const current = gitStore.branch
    const query = rawQuery.trim()
    const filterAndScore = (names: string[]): string[] =>
      names
        .filter((n) => n !== current)
        .map((n) => ({ n, score: fuzzyScore(query, n) }))
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score)
        .map(({ n }) => n)

    const local = filterAndScore(gitStore.branches.local)
    const remote = filterAndScore(gitStore.branches.remote)

    // Git refuses to check out a branch another worktree holds; merge and
    // rebase can still use it.
    const held: Record<string, string> =
      op.value === 'checkout' ? gitStore.branches.heldByWorktree : {}

    const result: PaletteGroup[] = []
    if (local.length) {
      result.push({
        id: 'git-branches-local',
        label: 'Local Branches',
        ignoreFilter: true,
        items: local.map((n) => ({
          id: `git-branch-local-${n}`,
          label: n,
          icon: held[n] ? 'i-lucide-git-fork' : 'i-lucide-git-branch',
          description: held[n] ? `Checked out in worktree at ${held[n]}` : undefined,
          disabled: !!held[n],
          onSelect: () => submitBranch(n)
        }))
      })
    }
    if (remote.length) {
      result.push({
        id: 'git-branches-remote',
        label: 'Remote Branches',
        ignoreFilter: true,
        items: remote.map((n) => ({
          id: `git-branch-remote-${n}`,
          label: n,
          icon: 'i-lucide-cloud',
          onSelect: () => submitBranch(n)
        }))
      })
    }
    return result
  }

  function groups(query: string): PaletteGroup[] {
    if (phase.value === 'branch') return branchGroups(query)
    if (phase.value === 'confirm') {
      return [
        {
          id: 'git-confirm',
          label: 'Confirm',
          ignoreFilter: true,
          items: [
            {
              id: 'git-discard-confirm',
              label: 'Discard ALL changes — this cannot be undone',
              icon: 'i-lucide-trash-2',
              onSelect: () => submitConfirm()
            }
          ]
        }
      ]
    }
    // text phase — no list; Enter submits via the palette's keydown
    return []
  }

  return {
    phase,
    op,
    active,
    opMeta,
    handles,
    enter,
    exit,
    clear,
    submitText,
    submitConfirm,
    placeholder,
    emptyLabel,
    groups
  }
}
