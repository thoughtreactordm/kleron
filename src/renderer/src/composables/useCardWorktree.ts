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
import type { KanbanCardWorkState, TaskWorktreeBinding } from '@shared/kanban'
import {
  isFamiliarConversationId,
  isFamiliarWorktreeId,
  type Run,
  type RunState
} from '@shared/familiar/types'
import type { WorktreeInfo } from '@renderer/types/worktree'
import { useFamiliarStore } from '../stores/familiar'
import { useTaskBindingsStore } from '../stores/taskBindings'
import { useWorktreesStore } from '../stores/worktrees'
import { useAgentRunsStore } from '../stores/agentRuns'

/** Lifecycle state of a card's worktree work (the board filter's "Work" facet). */
export type CardWorktreeState = KanbanCardWorkState

/** Presentation metadata for a card's binding badge. */
export interface CardBadge {
  label: string
  icon: string
  color: 'neutral' | 'primary' | 'success' | 'warning' | 'error'
  /** The icon is a live spinner: render it with `animate-spin`. */
  spin?: boolean
}

/** Text colour for a badge's icon shown on its own. */
export const BADGE_COLOR_CLASS: Record<CardBadge['color'], string> = {
  neutral: 'text-dimmed',
  primary: 'text-primary',
  success: 'text-success',
  warning: 'text-warning',
  error: 'text-error'
}

export interface CardWorktree {
  binding: ComputedRef<TaskWorktreeBinding | undefined>
  worktree: ComputedRef<WorktreeInfo | undefined>
  run: ComputedRef<AgentRun | undefined>
  /** The card's newest Familiar run, when Familiar holds it. */
  familiarRun: ComputedRef<Run | undefined>
  isRunning: ComputedRef<boolean>
  isMergeReady: ComputedRef<boolean>
  state: ComputedRef<CardWorktreeState>
  /** True when the card is a chat-only checkout (WS1-15), not a worktree bind. */
  isChatOnly: ComputedRef<boolean>
  /** True when Familiar holds the card (§13 Q5), with or without its worktree. */
  isFamiliar: ComputedRef<boolean>
  /**
   * True when the card's worktree is the one Familiar shares across its cards,
   * held by Familiar or by a chat a run continued in (Q6). Deleting or re-running
   * it would take other cards' work with it.
   */
  inFamiliarWorktree: ComputedRef<boolean>
  /** The badge to render for the current binding, or null when unbound. */
  badge: ComputedRef<CardBadge | null>
}

export type CardWorktreeSnapshot = {
  [K in keyof CardWorktree]: CardWorktree[K] extends ComputedRef<infer T> ? T : never
}

/**
 * Non-reactive read of a card's worktree state, straight from the stores. For
 * callers that need it once (a menu built on open) rather than a live computed.
 */
export function cardWorktreeSnapshot(taskId: string): CardWorktreeSnapshot {
  const bindings = useTaskBindingsStore()
  const worktrees = useWorktreesStore()
  const agentRuns = useAgentRunsStore()
  const familiar = useFamiliarStore()

  const binding = bindings.bindingForTask(taskId)
  const worktree = binding?.worktreeId ? worktrees.byId(binding.worktreeId) : undefined
  // Familiar holds a card the way a chat does, under `familiar:<runId>` (Q5).
  const isFamiliar = isFamiliarConversationId(binding?.conversationId)
  const familiarRun = isFamiliar ? familiar.latestRunForCard(taskId) : undefined
  const run =
    binding?.conversationId && !isFamiliar
      ? agentRuns.byConversationId(binding.conversationId)
      : undefined
  const isRunning = isFamiliar
    ? familiarRun?.state === 'running'
    : !!run && isActiveRunStatus(run.status)
  const isMergeReady = !!binding && !isRunning && (run?.filesChanged ?? 0) > 0
  const isChatOnly = !!binding && binding.worktreeId == null && !isFamiliar
  const inFamiliarWorktree = isFamiliar || isFamiliarWorktreeId(binding?.worktreeId)

  let state: CardWorktreeState = 'bound'
  if (!binding) state = 'unbound'
  else if (isRunning) state = 'running'
  else if (!isChatOnly && isMergeReady) state = 'merge-ready'

  let badge: CardBadge | null = null
  if (state !== 'unbound') {
    if (isFamiliar) {
      const meta = FAMILIAR_RUN_BADGE[familiarRun?.state ?? 'none']
      badge = { ...meta, label: `${familiar.name} · ${meta.label}` }
    } else if (isChatOnly) {
      badge = isRunning
        ? { label: 'Working in this chat', icon: 'i-lucide-loader-circle', color: 'primary' }
        : { label: 'Assigned to a chat', icon: 'i-lucide-user-round-check', color: 'neutral' }
    } else {
      badge = CARD_WORKTREE_BADGE[state]
    }
  }

  return {
    binding,
    worktree,
    run,
    familiarRun,
    isRunning,
    isMergeReady,
    state,
    isChatOnly,
    isFamiliar,
    inFamiliarWorktree,
    badge
  }
}

export function useCardWorktree(taskId: Ref<string> | string): CardWorktree {
  const snapshot = computed(() => cardWorktreeSnapshot(unref(taskId)))
  return {
    binding: computed(() => snapshot.value.binding),
    worktree: computed(() => snapshot.value.worktree),
    run: computed(() => snapshot.value.run),
    familiarRun: computed(() => snapshot.value.familiarRun),
    isRunning: computed(() => snapshot.value.isRunning),
    isMergeReady: computed(() => snapshot.value.isMergeReady),
    state: computed(() => snapshot.value.state),
    isChatOnly: computed(() => snapshot.value.isChatOnly),
    isFamiliar: computed(() => snapshot.value.isFamiliar),
    inFamiliarWorktree: computed(() => snapshot.value.inFamiliarWorktree),
    badge: computed(() => snapshot.value.badge)
  }
}

/** The assignee chip per Familiar run state; `none` when the store has no run yet. */
export const FAMILIAR_RUN_BADGE: Record<RunState | 'none', CardBadge> = {
  none: { label: 'assigned', icon: 'i-lucide-cat', color: 'neutral' },
  queued: { label: 'queued', icon: 'i-lucide-clock', color: 'neutral' },
  running: { label: 'running', icon: 'i-lucide-loader-circle', color: 'primary', spin: true },
  'waiting-approval': {
    label: 'waiting approval',
    icon: 'i-lucide-shield-question',
    color: 'warning'
  },
  parked: { label: 'parked', icon: 'i-lucide-circle-pause', color: 'warning' },
  done: { label: 'done', icon: 'i-lucide-circle-check', color: 'success' },
  failed: { label: 'failed', icon: 'i-lucide-circle-x', color: 'error' },
  interrupted: { label: 'interrupted', icon: 'i-lucide-circle-pause', color: 'warning' }
}

/**
 * A run's badge. One you resumed or discarded keeps the state it stopped in,
 * so say what became of it instead.
 */
export function familiarRunBadge(run: Run): CardBadge {
  const resolution = run.recovery?.resolution
  if (resolution === 'resumed') {
    return { label: 'resumed', icon: 'i-lucide-redo-2', color: 'neutral' }
  }
  if (resolution === 'discarded') {
    return { label: 'discarded', icon: 'i-lucide-trash-2', color: 'neutral' }
  }
  return FAMILIAR_RUN_BADGE[run.state]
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
