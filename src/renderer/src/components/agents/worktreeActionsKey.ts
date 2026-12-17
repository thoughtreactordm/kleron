import type { InjectionKey } from 'vue'
import type { useWorktreeActions } from '@renderer/composables/useWorktreeActions'

/**
 * Panel-level worktree actions shared by every `AgentRunMenu` so `AgentsPanel`
 * mounts one `WorktreeDiscardDialog` and one `useWorktreeActions()` instead of
 * one per row (WS25-20).
 */
export type AgentWorktreeActions = Pick<
  ReturnType<typeof useWorktreeActions>,
  'previewWorktree' | 'mergeWorktree' | 'openDiscardDialog'
>

export const AGENT_WORKTREE_ACTIONS_KEY: InjectionKey<AgentWorktreeActions> =
  Symbol('agent-worktree-actions')
