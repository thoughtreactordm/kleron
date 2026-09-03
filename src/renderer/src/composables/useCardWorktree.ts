// ---------------------------------------------------------------------------
// Card ↔ worktree join (D3)
// ---------------------------------------------------------------------------
// Resolves a kanban card to its live worktree work by joining three stores: the
// D1 binding (taskId → worktreeId), the worktree record, and the agent run. Both
// the card's worktree badge and the popover's status line + bound-card actions
// read from here, so the "what state is this card's work in" logic lives once.
// ---------------------------------------------------------------------------

import { computed, unref, type ComputedRef, type Ref } from 'vue'
import { isActiveRunStatus } from '@shared/agents/run'
import type { AgentRun } from '@shared/agents/run'
import type { TaskWorktreeBinding } from '@shared/kanban'
import type { WorktreeInfo } from '@renderer/types/worktree'
import { useTaskBindingsStore } from '../stores/taskBindings'
import { useWorktreesStore } from '../stores/worktrees'
import { useAgentRunsStore } from '../stores/agentRuns'

/** Lifecycle state of a card's worktree work. */
export type CardWorktreeState = 'unbound' | 'bound' | 'running' | 'merge-ready'

/** Presentation metadata for a card's binding badge. */
export interface CardBadge {
  label: string
  icon: string
  color: 'neutral' | 'primary' | 'success'
}

export interface CardWorktree {
  binding: ComputedRef<TaskWorktreeBinding | undefined>
  worktree: ComputedRef<WorktreeInfo | undefined>
  run: ComputedRef<AgentRun | undefined>
  isRunning: ComputedRef<boolean>
  isMergeReady: ComputedRef<boolean>
  state: ComputedRef<CardWorktreeState>
  /** True when the card is a chat-only checkout (WS1-15), not a worktree bind. */
  isChatOnly: ComputedRef<boolean>
  /** The badge to render for the current binding, or null when unbound. */
  badge: ComputedRef<CardBadge | null>
}

export function useCardWorktree(taskId: Ref<string> | string): CardWorktree {
  const bindings = useTaskBindingsStore()
  const worktrees = useWorktreesStore()
  const agentRuns = useAgentRunsStore()

  const binding = computed(() => bindings.bindingForTask(unref(taskId)))

  const worktree = computed(() =>
    binding.value?.worktreeId ? worktrees.byId(binding.value.worktreeId) : undefined
  )

  const run = computed(() =>
    binding.value?.conversationId
      ? agentRuns.byConversationId(binding.value.conversationId)
      : undefined
  )

  // Driven by the agent run, not the worktree record: a worktree stays `running`
  // in the store for its whole life, while the run reflects live activity.
  const isRunning = computed(() => !!run.value && isActiveRunStatus(run.value.status))

  // Bound, idle, and the agent touched files — ready for a human to merge.
  const isMergeReady = computed(
    () => !!binding.value && !isRunning.value && (run.value?.filesChanged ?? 0) > 0
  )

  // A chat-only checkout has a binding but no worktree id: the agent works the
  // card in the main checkout rather than an isolated worktree (WS1-15).
  const isChatOnly = computed(() => !!binding.value && binding.value.worktreeId == null)

  const state = computed<CardWorktreeState>(() => {
    if (!binding.value) return 'unbound'
    if (isRunning.value) return 'running'
    // A chat-only checkout has nothing to merge — never surface merge-ready.
    if (!isChatOnly.value && isMergeReady.value) return 'merge-ready'
    return 'bound'
  })

  const badge = computed<CardBadge | null>(() => {
    if (state.value === 'unbound') return null
    if (isChatOnly.value) {
      return isRunning.value
        ? { label: 'Working in this chat', icon: 'i-lucide-loader-circle', color: 'primary' }
        : { label: 'Assigned to a chat', icon: 'i-lucide-user-round-check', color: 'neutral' }
    }
    return CARD_WORKTREE_BADGE[state.value as Exclude<CardWorktreeState, 'unbound'>]
  })

  return { binding, worktree, run, isRunning, isMergeReady, state, isChatOnly, badge }
}

/** Presentation metadata for each worktree state — shared by the badge and popover. */
export const CARD_WORKTREE_BADGE: Record<
  Exclude<CardWorktreeState, 'unbound'>,
  { label: string; icon: string; color: 'neutral' | 'primary' | 'success' }
> = {
  bound: { label: 'Bound', icon: 'i-lucide-git-branch', color: 'neutral' },
  running: { label: 'Running', icon: 'i-lucide-loader-circle', color: 'primary' },
  'merge-ready': { label: 'Merge ready', icon: 'i-lucide-git-merge', color: 'success' }
}
