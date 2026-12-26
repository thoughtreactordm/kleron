// Types for the chat store's internal modules (WS47-6).

import type { ChatPlacement } from '@shared/chatPlacement'
import type { AgentBrand } from '@shared/adapters/types'
import type { ChatMessage, EffortLevel } from '../../types'
import type { AgentConfigReport, BackgroundTask } from '@shared/streamEvents'
import type { QueuedChatMessage } from './shared'

// ── Per-conversation state (B2) ─────────────────────────────────────────
//
// The main process is already fully per-conversation (ClaudeStreamSession
// keys by conversationId, a parser per terminalId, events stamped with
// `stream:{convId}`). This store mirrors that: every conversation owns its
// own messages, session, and live terminal pointers, keyed by conversation
// id. `currentConversationId` is *pure UI focus* — it selects which
// conversation the foreground accessors below project, and is fully
// decoupled from stream/session routing. Ingestion events route to the
// conversation that OWNS the emitting terminal, never to whatever is focused,
// so N conversations can stream concurrently and correctly.

/**
 * Per-thread CLI session state. A chat thread binds to a single worktree the
 * first time an agent runs in it, so subsequent turns share the same filesystem
 * (the agent can `ls`, run tests, and edit files the prior turn produced).
 * `claudeSessionId` is captured from the CLI's stream-json `system/init` event
 * and replayed via `--resume` on the next turn so the agent itself stays
 * conversationally stateful — provided the agent's id hasn't changed.
 */
export interface ChatSession {
  worktreeId?: string
  worktreePath?: string
  /** Agent id at session creation. Resume only applies when the agent matches. */
  agentId?: string
  /**
   * Brand captured at the moment a stream actually started (or restored on
   * hydration) — the source of truth for which `sessionIds` slot a session id
   * belongs to. Deliberately NOT re-derived from the composer's current
   * selection at write time: the composer can move to a different brand
   * mid-turn, and re-deriving would attribute the running turn's session id
   * to the wrong brand's slot.
   */
  brand?: AgentBrand
  /** Most recent CLI session id seen via stream-json init. */
  claudeSessionId?: string
  /**
   * Raw mirror of the persisted `sessionIds` column — one resumable session id
   * per agent BRAND (`{ [brand]: sessionId, [brand]AgentId: agentId }`), e.g.
   * `{ claude: '...', claudeAgentId: '...', antigravity: '...',
   * antigravityAgentId: '...' }`. `claudeSessionId`/`agentId` above stay as the
   * single "last-run" slot every existing read site already keys off — this
   * map exists so a brand switch mid-conversation persists without clobbering
   * another brand's own resumable session under the legacy fixed `claude` key
   * (`chatUpdateConversation` replaces the whole column, it does not merge).
   * See 001_init.sql: `sessionIds TEXT -- JSON: { agentBrand: resumeSessionId }`.
   */
  sessionIds?: Record<string, string>
}

export interface ConversationState {
  /**
   * True once this state's messages/session have been loaded from persistence
   * (or the conversation was minted in-session, making memory authoritative).
   * Distinguishes a real hydrated state from the empty placeholder that
   * `ensureConvState` inserts when a panel is opened — without this flag,
   * `hydrateConversation` would see the placeholder and skip the DB load,
   * leaving the chat blank.
   */
  hydrated: boolean
  /**
   * A cold DB hydrate for this conversation is in flight (WS20-3). Drives the
   * chat panel's skeleton rows and the sidebar/Agents spinners. Per-conversation
   * on purpose — N chat panels are mounted at once, so a global flag would
   * leak loading chrome across threads. Guaranteed to reset on every exit
   * path of `hydrateConversation` (try/finally).
   */
  hydrating: Promise<void> | null
  messages: ChatMessage[]
  chatSession: ChatSession
  /**
   * Working directory pinned to this conversation. Seeded at creation from the
   * active repo (per `chat.defaultCwd`) and persisted, so a later Picker switch
   * never redirects it (WS19-14). `null` on an unsent draft — the composer then
   * shows the live default and pinning happens at `ensureConversation`. A
   * worktree binding (chatSession.worktreePath) still layers on top of this.
   */
  cwd: string | null
  /** Terminal tab ID of a streaming one-shot agent response in this conversation. */
  activeTerminalId: string | null
  /** Terminal ID of the active turn within this conversation's stream-session. */
  streamingTurnTerminalId: string | null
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
   * Background tasks parking the last turn. Non-empty means the CLI ended a
   * turn while background work was still running and will auto-resume when it
   * completes. Set on `turn:waiting`; cleared when the next turn starts or the
   * session ends. Drives the "waiting on N tasks" chip above the composer.
   */
  backgroundWaitTasks: BackgroundTask[]
  /**
   * Messages typed while a turn was running, in send order. Drains FIFO when
   * the turn completes (or immediately, via push). Never disabling the
   * composer is the point: this is where those keystrokes go.
   */
  messageQueue: QueuedChatMessage[]
  /**
   * Suppresses auto-drain. Set when the user stops a turn by hand: Stop means
   * "I'm taking over", so firing the backlog at the agent immediately after
   * would defeat it. Queued text is kept (never silently discarded) and
   * surfaced with an explicit send affordance. Cleared by any dispatch.
   */
  queuePaused: boolean
  /**
   * A queued message is mid-dispatch. The composer's drain watcher lives per
   * Chat panel, so a conversation open in two panels would otherwise fire two
   * drains at once and start two concurrent turns from one queue.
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
   * FAFO ("Fuck Around and Find Out") — next kickoff runs in the project root
   * on the current branch, bypassing worktree isolation. Per chat. What the
   * user asked for next; a restart sets it back to what `placement` last ran with.
   */
  fafoMode: boolean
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
   * Windowed rendering (WS20-9). Persisted `sortOrder` of the oldest message
   * currently loaded into `messages`: the exclusive `beforeSortOrder` cursor
   * for fetching the next older page.
   * 0 for the draft, empty threads, and in-session-minted conversations.
   */
  windowBaseSortOrder: number
  /** Older (unloaded) messages exist below the loaded window (WS20-9). */
  hasMoreOlder: boolean
  /** A "Show earlier messages" page fetch is in flight (WS20-9). */
  loadingOlder: boolean
}

/**
 * Latest agent identity per conversation — label, icon, and the *exact* model
 * id. Populated by `startAgentMessage` (the single chokepoint hit by every
 * brand: stream, one-shot, and ollama), so the Agents panel can surface a run
 * for every brand and key runs by conversation + model. The `model` here is
 * the conversation's *current* model; when it changes, the agentRuns store
 * treats the previous model's run as completed and opens a new one.
 */
export interface AgentActivity {
  agentLabel: string
  agentIcon?: string
  brand?: AgentBrand
  model: string
}

export type SessionEndReason = 'completed' | 'error' | 'idle-timeout'

export type SessionStatus = 'streaming' | 'idle' | 'error' | 'timed-out' | 'closed' | null

// ── Panel-tab chrome status (WS17-5) ────────────────────────────────────
//
// A coarse per-conversation status for the panel tab and global attention
// chrome. Keyed by conversation id — never the focused projection — so every
// mounted panel tab reflects its own thread while N conversations run at once.
// Priority order: a pending permission/question (needs the user *now*) outranks
// active streaming, which outranks a turn parked on background work, which
// outranks idle. These map to the four tab states: idle · streaming · waiting
// on permission/question · waiting on the user.
export type ConversationChrome = 'permission' | 'streaming' | 'waiting' | 'idle'

// ── Permission mode (per-conversation) ─────────────────────────────────
//
// The composer's Auto / Plan / Default toggle (Claude stream agents only).
// - `default`: every gated tool surfaces a permission card.
// - `auto`: generic tool requests are auto-allowed; AskUserQuestion and
//   ExitPlanMode still surface (they need the user). Also pushes the CLI to
//   `acceptEdits` so edits don't even round-trip.
// - `plan`: the live session is switched to `plan` mode so the agent presents
//   a plan via ExitPlanMode instead of executing.
// The choice is applied to the live session as a `set_permission_mode` control
// request; it is re-applied on session (re)start by `syncPermissionMode`.
export type PermissionMode = 'default' | 'auto' | 'plan'
export type ClaudeCliMode = 'plan' | 'acceptEdits' | 'default' | 'bypassPermissions'

export interface RemovedTurn {
  userMsg: ChatMessage | null
  agentMsg: ChatMessage | null
}
