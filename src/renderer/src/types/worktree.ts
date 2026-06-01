export type WorktreeStatus = 'running' | 'done' | 'error' | 'discarding'

export interface WorktreeInfo {
  /** Unique worktree identifier, e.g. 'wt-1711234567890-a1b2c3' */
  id: string
  /** Git branch name, e.g. 'wt/1711234567890-a1b2c3' */
  branch: string
  /** Absolute filesystem path to the worktree directory */
  path: string
  /** Current lifecycle status */
  status: WorktreeStatus
  /** Agent label (e.g. 'claude', 'cursor') */
  agentLabel: string
  /** Terminal tab ID associated with this worktree */
  terminalId: string
  /**
   * Conversation that owns this worktree, when it was created from the chat /
   * stream-session path. Lets the store group worktrees by the chat that owns
   * them (`byConversationId`) — the bridge the Agents panel (Workstream C) needs.
   * Undefined for worktrees rehydrated from git that predate a binding.
   */
  conversationId?: string
  /** ISO 8601 creation timestamp */
  createdAt: string
}
