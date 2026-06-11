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

export interface CardWorktree {
  binding: ComputedRef<TaskWorktreeBinding | undefined>
  worktree: ComputedRef<WorktreeInfo | undefined>
  run: ComputedRef<AgentRun | undefined>
  isRunning: ComputedRef<boolean>
  isMergeReady: ComputedRef<boolean>
  state: ComputedRef<CardWorktreeState>
}

export function useCardWorktree(taskId: Ref<string> | string): CardWorktree {
  const bindings = useTaskBindingsStore()
  const worktrees = useWorktreesStore()
  const agentRuns = useAgentRunsStore()

  const binding = computed(() => bindings.bindingForTask(unref(taskId)))

  const worktree = computed(() =>
    binding.value ? worktrees.byId(binding.value.worktreeId) : undefined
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

  const state = computed<CardWorktreeState>(() => {
    if (!binding.value) return 'unbound'
    if (isRunning.value) return 'running'
    if (isMergeReady.value) return 'merge-ready'
    return 'bound'
  })

  return { binding, worktree, run, isRunning, isMergeReady, state }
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
