import type { ChatMessagePart, ChatMessageRole } from './chat'
import type { ChatPlacement } from './chatPlacement'
import type { BackgroundTask, CompactionTrigger, SubagentStep, UsageSource } from './streamEvents'

/** Composer agent + effort for a conversation. FAFO is not here: `ChatPlacement` says what the chat last ran with. */
export interface PersistedComposerSelection {
  agentId: string | null
  effort: string | null
}

export interface Conversation {
  id: string
  title: string
  pinned: boolean
  agentIcon: string
  createdAt: number
  updatedAt: number
  sessionIds: Record<string, string> | null
  titleManuallySet: boolean
  composerSelection: PersistedComposerSelection | null
  /** Absolute working directory pinned at creation. Null on pre-WS19-14 rows. */
  cwd: string | null
  /** Where the conversation was started from, when not its own space (spec-hub H35). */
  origin: ConversationOrigin | null
  /** Optional chat group id (WS57-1). Null when ungrouped. */
  groupId?: string | null
  /** Parent conversation id for handoffs and spin-offs (WS65-1; WS62 handoffs reuse it). Null when none. */
  handoffFromId?: string | null
  /** Element-level spin-off provenance metadata (WS65-1). Null when not spun off. */
  spinOffSource?: ChatSpinOffSource | null
  /** Context compactions recorded on this chat (spec-chat-compaction CC3). */
  compactionCount?: number
  /** Where the agent last ran, and why. Null until a session has started. */
  placement?: ChatPlacement | null
}

/**
 * A conversation started from outside its space:
 * - `hub`: a Hub chat's dispatch (`kleron_space_dispatch`, spec-hub H35). Names
 *   the Hub chat, so the result finds its way back.
 * - `squad-job`: a Familiar's job (spec-familiar-squad §4). Names the Familiar
 *   and the job, so the job chat can show whose work it is.
 * - `squad`: a Familiar's one ongoing Hub thread (spec-familiar-squad R25). It
 *   lives in the Hub's db, and its turns run as that Familiar.
 */
export type ConversationOrigin =
  | {
      kind: 'hub'
      /** The Hub chat that dispatched it. */
      conversationId: string
    }
  | { kind: 'squad-job'; familiar: string; jobId: string }
  | { kind: 'squad'; familiar: string }
  | { kind: 'bug-report'; repo: string; bundleId?: string }
  | {
      kind: 'bug-diagnosis'
      repo: string
      issueNumber: number
      workspacePath: string
      branch: string
      source: 'local-worktree' | 'fork-clone'
      pushRemote: string
      localRepoPath?: string
      forkOwner?: string
    }

/**
 * Which chat db a list or create call means. `space` is the open project's (the
 * scratch db when none is open); `hub` is always the Hub's own (spec-hub), so
 * the Hub chat keeps its threads apart from the space open behind it.
 */
export type ChatScope = 'space' | 'hub'

export interface CreateConversationInput {
  id: string
  title: string
  pinned?: boolean
  agentIcon?: string
  sessionIds?: Record<string, string>
  composerSelection?: PersistedComposerSelection | null
  /** Absolute working directory to pin at creation (the active repo / PM root). */
  cwd?: string | null
  origin?: ConversationOrigin | null
  /** Keep the title as given: auto-titling leaves it alone (a squad job's `Pip: …`). */
  titleManuallySet?: boolean
  /** Optional chat group id (WS57-1). */
  groupId?: string | null
  /** Parent conversation id for handoffs/spin-offs (WS65-1; WS62 handoffs reuse it). Auto-derived from spinOffSource when omitted. */
  handoffFromId?: string | null
  /** Element-level spin-off provenance metadata (WS65-1). */
  spinOffSource?: ChatSpinOffSource | null
}

/**
 * Which db a create call lands in: a scope, or a live space by id. Only a Hub
 * dispatch names a space, since it creates a chat in a space that isn't shown.
 */
export type ChatCreateTarget = ChatScope | { spaceId: string }

export interface UpdateConversationInput {
  title?: string
  pinned?: boolean
  agentIcon?: string
  sessionIds?: Record<string, string>
  titleManuallySet?: boolean
  /** When true alongside `title`, SQLite skips updating `title` if `titleManuallySet` is already 1. */
  onlyIfNotManual?: boolean
  composerSelection?: PersistedComposerSelection | null
  /** Retarget the conversation's pinned working directory (composer override). */
  cwd?: string | null
  /** Update or clear spin-off provenance metadata (WS65-1). */
  spinOffSource?: ChatSpinOffSource | null
  /** Record where a session just started. */
  placement?: ChatPlacement
}

export interface CreateMessageInput {
  id: string
  role: ChatMessageRole
  content: string
  displayContent?: string
  timestamp: string
  terminalId?: string
  agentLabel?: string
  agentIcon?: string
  agentBrand?: string
  agentModel?: string
  /**
   * Ids of the messages this one goes in front of, oldest first. Ones that are not saved yet are
   * skipped. Without any, the message goes at the end.
   */
  before?: readonly string[]
  parts?: ChatMessagePart[]
}

export interface ConversationSummary {
  id: string
  title: string
  pinned: boolean
  agentIcon: string
  createdAt: number
  updatedAt: number
  messageCount: number
  lastMessagePreview: string | null
  titleManuallySet: boolean
  /** Set on a chat a Hub chat dispatched (spec-hub H35). */
  origin?: ConversationOrigin | null
  /** Optional chat group id (WS57-1). Null when ungrouped. */
  groupId?: string | null
  /** Parent conversation id for handoffs and spin-offs (WS65-1; WS62 handoffs reuse it). Null when none. */
  handoffFromId?: string | null
  /** Element-level spin-off provenance metadata (WS65-1). Null when not spun off. */
  spinOffSource?: ChatSpinOffSource | null
}

// --- Spin-off provenance (WS65-1) ---

export const CHAT_SPIN_OFF_ELEMENT_KINDS = [
  'assistant-block',
  'tool-result',
  'error',
  'code-block'
] as const

export type ChatSpinOffElementKind = (typeof CHAT_SPIN_OFF_ELEMENT_KINDS)[number]

export interface ChatSpinOffSource {
  sourceConversationId: string
  sourceMessageId: string
  /** e.g. 'assistant-block' | 'tool-result' | 'error' | 'code-block' */
  elementKind: ChatSpinOffElementKind
  /** Truncated plain-text excerpt seeded into the new chat's opening context */
  excerpt: string
  /** Optional tool name or heading label */
  label?: string
}

// --- Chat groups (WS57-1, spec-agents-panel-3 §3, AP1) ---

export type ChatGroupIconKind = 'tabler' | 'emoji'

export const CHAT_GROUP_COLORS = ['primary', 'emerald', 'amber', 'rose', 'violet', 'sky'] as const

export type ChatGroupColor = (typeof CHAT_GROUP_COLORS)[number]

export interface ChatGroup {
  id: string
  name: string
  iconKind: ChatGroupIconKind
  iconValue: string
  color?: string | null
  sortOrder: number
  collapsed: boolean
  createdAt: number
  updatedAt: number
}

export interface CreateChatGroupInput {
  name: string
  iconKind?: ChatGroupIconKind
  iconValue?: string
  color?: string | null
}

/**
 * A compaction checkpoint (spec-chat-compaction CC6): the summary that stands
 * in for every message up to and including `upToMessageId`, which stay stored.
 */
export interface CompactionCheckpoint {
  id: string
  conversationId: string
  upToMessageId: string
  summary: string
  trigger: CompactionTrigger
  preTokens: number | null
  postTokens: number | null
  model: string | null
  createdAt: number
  updatedAt: number
}

export interface CreateCompactionCheckpointInput {
  conversationId: string
  upToMessageId: string
  summary: string
  trigger?: CompactionTrigger
  preTokens?: number | null
  postTokens?: number | null
  model?: string | null
}

export interface UpdateCompactionCheckpointInput {
  summary?: string
  postTokens?: number | null
}

export interface UpdateChatGroupInput {
  name?: string
  iconKind?: ChatGroupIconKind
  iconValue?: string
  color?: string | null
  collapsed?: boolean
}

export interface ChatSearchResult {
  messageId: string
  conversationId: string
  conversationTitle: string
  snippet: string
  timestamp: string
  role: ChatMessageRole
  /** Full message body — only populated when `includeContent` is requested. */
  content?: string
}

/** Optional narrowing for {@link ChatSearchResult} lookups. Omitted fields mean "no filter". */
export interface SearchMessagesOptions {
  /** Restrict to a single conversation. */
  conversationId?: string
  /** Restrict to one speaker. */
  role?: ChatMessageRole
  /** Cap the result count. Unset returns every match (the sidebar's behaviour). */
  limit?: number
  /** Return the whole message body alongside the snippet. */
  includeContent?: boolean
}

export interface PersistedChatMessage {
  id: string
  conversationId: string
  role: ChatMessageRole
  content: string
  displayContent: string | null
  timestamp: string
  terminalId: string | null
  agentLabel: string | null
  agentIcon: string | null
  /** Brand that produced this message; null on user/system rows or legacy pre-032 rows. */
  agentBrand: string | null
  /** Model id that produced this message; null on user/system rows or legacy pre-032 rows. */
  agentModel: string | null
  sortOrder: number
  /** Still being written when it was last saved. */
  unfinished?: true
  parts: ChatMessagePart[]
}

// --- Paginated message reads (WS20-2) ---

/** Default page size for cursor-paged message reads. The renderer imports this. */
export const CHAT_MESSAGES_PAGE_SIZE = 50

/**
 * Cursor options for a paged `chatGetMessages` call. Pages are read newest-first:
 * the query walks `sortOrder` downward, but each returned page is sorted ascending.
 */
export interface ChatMessagesPageOptions {
  /** Max messages in the page. Defaults to CHAT_MESSAGES_PAGE_SIZE. */
  limit?: number
  /**
   * Exclusive upper bound: only messages with sortOrder strictly below this are
   * returned. Omit to fetch the newest page.
   */
  beforeSortOrder?: number
  /** Also return a reply that is still being written. Reads leave it out otherwise. */
  unfinished?: boolean
}

/** Envelope returned when `chatGetMessages` is called with page options. */
export interface ChatMessagesPage {
  /** The page's messages, sorted ascending by sortOrder. */
  messages: PersistedChatMessage[]
  /** True when older messages exist below this page. */
  hasMore: boolean
  /**
   * Cursor for the next-older page (the smallest sortOrder in this page); pass
   * it as `beforeSortOrder`. Null when the page is empty.
   */
  nextBeforeSortOrder: number | null
}

// --- Agent runs (C2) ---
//
// One persisted run aggregate per conversation (the run's identity IS its
// conversation — see `shared/agents/run.ts`). The renderer's `agentRuns` store
// upserts this snapshot when a run's metrics change and reloads it on project
// open so historical runs survive restart. Status is stored as the last-known
// snapshot, but a restored run with no live session re-derives to `done` in the
// store; cost/turns/files/worktree are the load-bearing persisted fields.

export interface UpsertAgentRunInput {
  conversationId: string
  /** Exact model id; part of the run key (one run per conversation + model). */
  model: string
  agentLabel: string
  agentIcon?: string | null
  worktreeId?: string | null
  branch: string
  status: string
  costUsd: number
  turnCount: number
  filesChanged: number
  /** Session-wide token counts; null when the brand didn't report them. */
  inputTokens?: number | null
  outputTokens?: number | null
  cacheReadTokens?: number | null
  cacheCreateTokens?: number | null
  /** Who reported the usage; decides how the tokens are priced. */
  usageSource?: UsageSource | null
  /** Metered credits (Kiro), in `creditUnit`; null when not billed in credits. */
  creditsUsed?: number | null
  creditUnit?: string | null
  /** Tool and time activity; null when not tracked (see `RunActivity`). */
  toolCalls?: number | null
  toolErrors?: number | null
  busyMs?: number | null
  waitingMs?: number | null
  /** Worktree churn; null for main-checkout runs (see `RunChurn`). */
  diffFiles?: number | null
  linesAdded?: number | null
  linesRemoved?: number | null
  startedAt?: string | null
  updatedAt?: string | null
}

export interface PersistedAgentRun {
  conversationId: string
  model: string
  agentLabel: string
  agentIcon: string | null
  worktreeId: string | null
  branch: string
  status: string
  costUsd: number
  turnCount: number
  filesChanged: number
  /** Null when the brand didn't report tokens, or the run predates migration 015. */
  inputTokens: number | null
  outputTokens: number | null
  cacheReadTokens: number | null
  cacheCreateTokens: number | null
  /** Null when no usage was reported, or the run predates migration 016. */
  usageSource: UsageSource | null
  creditsUsed: number | null
  creditUnit: string | null
  /** Null when not tracked, or the run predates migration 017. */
  toolCalls: number | null
  toolErrors: number | null
  busyMs: number | null
  waitingMs: number | null
  /** Null for main-checkout runs, or runs that predate migration 018. */
  diffFiles: number | null
  linesAdded: number | null
  linesRemoved: number | null
  startedAt: string | null
  updatedAt: string | null
}

// --- Subagent runs ---
//
// Retained-subagent-card persistence for the `backgroundTasks` renderer store.
// A subagent (Claude native Agent/Task, Antigravity invoke_subagent child, or a
// kleron_delegate job) is keyed by (conversationId, taskId) rather than one row
// per conversation like agent_runs — a conversation can spawn many. The store
// upserts the run's `{ task, steps }` snapshot on meaningful transitions
// (created, terminal) and hydrates it back on conversation open so a finished
// subagent's prompt/result survive a reload — see backgroundTasks.ts.

export interface UpsertSubagentRunInput {
  conversationId: string
  /** Brand task id — matches `BackgroundTask.id`; stable across events. */
  taskId: string
  task: BackgroundTask
  /** Step history at the time of this write — empty on the initial write,
   *  capped at the last 200 on the terminal write. */
  steps: SubagentStep[]
}

/**
 * A conversation's persisted subagents by outcome, so the Agents panel can
 * summarise them without hydrating every `{ task, steps }` snapshot. A run
 * persisted mid-flight counts as interrupted, the way hydration reads it.
 */
export interface SubagentRunCounts {
  total: number
  failed: number
  interrupted: number
}

export interface PersistedSubagentRun {
  conversationId: string
  taskId: string
  task: BackgroundTask
  steps: SubagentStep[]
  updatedAt: number
}
