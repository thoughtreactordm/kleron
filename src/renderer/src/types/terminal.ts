import type { ResolvedTerminalShellId, TerminalShellInfo } from '@shared/terminalShell'

export type TerminalShell = ResolvedTerminalShellId

export interface TerminalPane {
  id: string
  tabs: TerminalTab[]
  activeTabId: string | null
}

/**
 * A terminal group maps 1:1 to a Dockview terminal panel (its `id` mirrors the
 * panel id — `terminal` for the primary, `terminal-2`/`terminal-3`/… for
 * duplicates). Each group owns its own split panes + tabs.
 */
export interface TerminalGroup {
  id: string
  panes: TerminalPane[]
  activePaneId: string | null
  /** Its panel is in a layout that is not on screen; the shells still run. */
  putAway?: boolean
}

/**
 * `pending` — a user-created terminal whose PTY has not spawned yet, so its
 *   `cwd` is still retargetable (WS19-14). Spawns on first use, pinning cwd.
 * `running` — PTY is live. `exited` — PTY has exited.
 */
export type TerminalTabStatus = 'pending' | 'running' | 'exited'

export type ExecutionMode = 'auto' | 'confirm'

export interface TerminalTab {
  id: string
  title: string
  shell: TerminalShell
  shellLabel: string
  shellPath: string
  shellDialect: TerminalShellInfo['dialect']
  cwd: string
  agentId?: string
  status: TerminalTabStatus
  exitCode?: number
  /** Git HEAD SHA captured before the agent spawned — used by the review bridge. */
  baselineSha?: string
  /** Pre-existing untracked files at kick-off time — excluded from review diffs. */
  untrackedBaseline?: string[]
  executionMode?: ExecutionMode
  /** Worktree ID when this tab runs an agent in an isolated worktree. */
  worktreeId?: string
  /** ID of the chat user message that spawned this tab — used to scope diff cards per-turn. */
  userMsgId?: string
  /** Buffered output for tabs that ran while the panel was closed. Replayed when tab mounts. */
  outputBuffer?: string
  /** Command that was run (for agent tabs). Stored for error reporting. */
  command?: string
  /** User-provided title via double-click rename. When set, suppresses heuristic and Ollama title updates. */
  manualTitle?: string
  /** Remote-control session URL detected from terminal output. */
  remoteControlUrl?: string
  /**
   * A read-only log tab (WS43-11, K27): it shows a check run's log and has no
   * PTY, so nothing spawns, takes input or gets killed. Always `exited`.
   */
  log?: { pmRoot: string; runId: string }
}
