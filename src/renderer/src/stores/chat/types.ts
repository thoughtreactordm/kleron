import type { ChatPlacement } from '@shared/chatPlacement'
import type { AgentBrand } from '@shared/adapters/types'
import type { ChatMessage, EffortLevel } from '../../types'
import type { AgentConfigReport, BackgroundTask, RewindTarget } from '@shared/streamEvents'
import type { QueuedChatMessage } from './shared'

// currentConversationId is pure UI focus, decoupled from stream and session routing. Stream events
// go to the conversation that owns the emitting terminal, never the focused one, so several
// conversations can stream at once.

/**
 * A thread binds to one worktree on its first agent run, so later turns share its files.
 * claudeSessionId comes from the CLI's stream-json `system/init` event and is replayed with
 * `--resume` on the next turn, only while the agent id is unchanged.
 */
export interface ChatSession {
  worktreeId?: string
  worktreePath?: string
  /** Agent id at session creation. Resume only applies when the agent matches. */
  agentId?: string
  /**
   * Brand captured when a stream actually starts or is restored on hydration; it decides which
   * `sessionIds` slot a session id belongs to. Not re-derived from the composer at write time,
   * since the composer can switch brand mid-turn and misfile the running turn's session id.
   */
  brand?: AgentBrand
  /** Most recent CLI session id seen via stream-json init. */
  claudeSessionId?: string
  /**
   * One resumable session id per agent brand, e.g. `{ claude: '...', claudeAgentId: '...' }`.
   * `claudeSessionId` and `agentId` stay the single last-run slot that read sites use.
   * `chatUpdateConversation` replaces the whole column and does not merge.
   */
  sessionIds?: Record<string, string>
}

export interface ConversationState {
  /**
   * True once messages and session are loaded from persistence, or the conversation was minted
   * in-session. Without it, `hydrateConversation` treats the empty placeholder that
   * `ensureConvState` inserts as hydrated, skips the DB load and leaves the chat blank.
   */
  hydrated: boolean
  /**
   * True while a cold DB hydrate is in flight; drives skeleton rows and spinners. Per conversation
   * on purpose, since several chat panels mount at once and a global flag would leak loading
   * chrome across threads. Resets on every exit of `hydrateConversation` (try/finally).
   */
  hydrating: Promise<void> | null
  messages: ChatMessage[]
  chatSession: ChatSession
  /**
   * Working directory pinned to this conversation, seeded per `chat.defaultCwd` at creation and
   * persisted, so a Picker switch never redirects it. `null` on an unsent draft until
   * `ensureConversation` pins it. A worktree binding (`chatSession.worktreePath`) layers on top.
   */
  cwd: string | null
  /** Terminal tab ID of a streaming one-shot agent response in this conversation. */
  activeTerminalId: string | null
  /** Terminal ID of the active turn within this conversation's stream-session. */
  streamingTurnTerminalId: string | null
  /**
   * Main started a turn here that hasn't ended or been stopped. Unlike an open reply, this can't be
   * lost while the agent works, so it tells output of a running turn from a late event.
   */
  turnRunning: boolean
  /** The dispatched bubble the queue waits on; its own completion releases the next queued message. */
  awaitingPlaceholderId: string | null
  /** Terminal ID whose output should be discarded after a soft stop in this conversation. */
  softStopTerminal: string | null
  /**
   * How many times the user has stopped a stream turn here. A send compares
   * it across its session setup to tell a Stop from a bubble that closed for
   * another reason (see `useChatSend`).
   */
  stopCount: number
  /** The last user-submitted prompt text — cleared on natural completion. */
  lastSubmittedPrompt: string
  /**
   * Set once the current turn's user prompt has been accepted by the agent
   * session (`claudeStreamSendUser` returned true or one-shot tab spawned).
   * Distinguishes a Stop after dispatch (which advances `<brand>SyncedMsgId`)
   * from a Stop during setup or a rejected send (which must not).
   */
  acceptedTurn: { brand: AgentBrand; userMsgId?: string } | null
  /**
   * Background tasks parking the last turn. Non-empty means the CLI ended a turn while background
   * work was still running and will auto-resume when it completes. Set on `turn:waiting`; cleared
   * when the next turn starts or the session ends.
   */
  backgroundWaitTasks: BackgroundTask[]
  /**
   * Messages typed while a turn was running, in send order. Drains FIFO when the turn completes,
   * or immediately via push. The composer is never disabled; this is where those keystrokes go.
   */
  messageQueue: QueuedChatMessage[]
  /**
   * Suppresses auto-drain. Set when the user stops a turn by hand, since Stop means taking over
   * and the backlog must not fire straight away. Queued text is kept, never discarded, and shown
   * with an explicit send affordance. Any dispatch clears it.
   */
  queuePaused: boolean
  /**
   * A queued message is mid-dispatch. The drain watcher lives per Chat panel, so a conversation
   * open in two panels would otherwise fire two drains and start two concurrent turns from one
   * queue.
   */
  queueDispatching: boolean
  /** Catalog agent id for this conversation's composer. Resolved through the catalog on read. */
  agentId: string | null
  effort: EffortLevel | null
  /**
   * The model/mode the agent itself last reported (`agent:config`), merged
   * across updates. Not the user's choice: that is `agentId`/`effort`.
   */
  agentReportedConfig: AgentConfigReport | null
  /**
   * Next kickoff runs in the project root on the current branch, bypassing worktree isolation. Per
   * chat. A restart sets it back to what `placement` last ran with.
   */
  fafoMode: boolean
  autoContinue: boolean | null
  /** Where this chat's agent last ran, and why. Null until a session has started. */
  placement: ChatPlacement | null
  /** Unsent composer text. Survives panel unmount/remount for this conversation. */
  draft: string
  /** Prior submitted prompts for up/down navigation in this conversation. */
  promptHistory: string[]
  /** -1 when not navigating; otherwise an index into `promptHistory`. */
  promptHistoryIndex: number
  /** Composer text stashed when prompt-history navigation began. */
  promptHistoryDraft: string
  /**
   * Persisted `sortOrder` of the oldest message loaded into `messages`, used as the exclusive
   * `beforeSortOrder` cursor for the next older page. 0 for the draft, empty threads, and
   * in-session-minted conversations.
   */
  windowBaseSortOrder: number
  /** Row id of that same message, for a chat with two rows at one position. */
  windowBaseRowId?: number
  /** Older (unloaded) messages exist below the loaded window. */
  hasMoreOlder: boolean
  /** A "Show earlier messages" page fetch is in flight. */
  loadingOlder: boolean
}

/**
 * Latest agent identity per conversation: label, icon and the exact model id. Populated by
 * `startAgentMessage`, the single chokepoint every brand hits. When `model` changes, the agentRuns
 * store treats the previous model's run as completed and opens a new one.
 */
export interface AgentActivity {
  agentLabel: string
  agentIcon?: string
  brand?: AgentBrand
  model: string
}

export type SessionEndReason = 'completed' | 'error' | 'idle-timeout'

export type SessionStatus = 'streaming' | 'idle' | 'error' | 'timed-out' | 'closed' | null

// Coarse per-conversation status for the panel tab and global attention chrome, keyed by
// conversation id and never the focused projection. Priority: a pending permission or question
// outranks streaming, which outranks waiting on background work, which outranks idle.
export type ConversationChrome = 'permission' | 'streaming' | 'waiting' | 'idle'

// Auto / Plan / Default toggle for Claude stream agents. `auto` allows generic tools but
// AskUserQuestion and ExitPlanMode still surface, and it also sets the CLI to `acceptEdits`. Sent
// to the live session as `set_permission_mode` and re-applied on session start by
// `syncPermissionMode`.
export type PermissionMode = 'default' | 'auto' | 'plan'
export type ClaudeCliMode = 'plan' | 'acceptEdits' | 'default' | 'bypassPermissions'

export interface LastTurn {
  question: ChatMessage
  replies: ChatMessage[]
  notes: ChatMessage[]
}

export type RetryRoute = { rewind: RewindTarget } | { rewind?: undefined; why: string }
