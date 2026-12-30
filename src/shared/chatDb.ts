import type { ChatMessagePart, ChatMessageRole } from './chat'
import type { ChatPlacement } from './chatPlacement'
import type {
  BackgroundTask,
  CompactionTrigger,
  RewindPoint,
  SubagentStep,
  UsageSource
} from './streamEvents'

/** Composer agent + effort for a conversation. FAFO is not here: `ChatPlacement` says what the chat last ran with. */
export interface PersistedComposerSelection {
  agentId: string | null
  effort: string | null
  /** Absent, the chat follows `chat.autoContinue.enabled`. */
  autoContinue?: boolean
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
  /** Absolute working directory pinned at creation. Null on older rows. */
  cwd: string | null
  /** Where the conversation was started from, when not its own space. */
  origin: ConversationOrigin | null
  /** Optional chat group id. Null when ungrouped. */
  groupId?: string | null
  /** Parent conversation id for handoffs and spin-offs. Null when none. */
  handoffFromId?: string | null
  /** Element-level spin-off provenance metadata. Null when not spun off. */
  spinOffSource?: ChatSpinOffSource | null
  /** Context compactions recorded on this chat. */
  compactionCount?: number
  /** Where the agent last ran, and why. Null until a session has started. */
  placement?: ChatPlacement | null
}

/**
 * Where a conversation started outside its space. `hub`: a Hub dispatch, naming the Hub chat so
 * the result finds its way back. `squad-job`: a Familiar's job, naming the Familiar and job.
 * `squad`: a Familiar's ongoing Hub thread, whose turns run as that Familiar.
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
 * Which chat db a list or create call means. `space` is the open project's (the scratch db when
 * none is open); `hub` is always the Hub's own, so Hub threads stay apart from the space open
 * behind it.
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
  /** Optional chat group id. */
  groupId?: string | null
  /**
   * Parent conversation id for handoffs and spin-offs. Auto-derived from spinOffSource when
   * omitted.
   */
  handoffFromId?: string | null
  /** Element-level spin-off provenance metadata. */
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
  rewindPoint?: RewindPoint
  /**
   * Ids of the messages this one goes in front of, oldest first. Ones that are not saved yet are
   * skipped. Without any, the message goes at the end.
   */
  before?: readonly string[]
  parts?: ChatMessagePart[]
  /**
   * What to do when a row with this id already exists. Omitted, the insert
   * throws, which is what every ordinary write wants — a collision there is a
   * bug worth reporting. A streamed reply is written twice on purpose, by main
   * and by a renderer that is watching (spec-kleron-remote R1-10), so those two
   * name their order: `ignore` keeps what is there, `replace` overwrites the
   * content and parts and keeps the row's `sortOrder` and message count.
   */
  onConflict?: 'ignore' | 'replace'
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
  /** Set on a chat a Hub chat dispatched. */
  origin?: ConversationOrigin | null
  /** Optional chat group id. Null when ungrouped. */
  groupId?: string | null
  /** Parent conversation id for handoffs and spin-offs. Null when none. */
  handoffFromId?: string | null
  /** Element-level spin-off provenance metadata. Null when not spun off. */
  spinOffSource?: ChatSpinOffSource | null
}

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
  elementKind: ChatSpinOffElementKind
  /** Truncated plain-text excerpt seeded into the new chat's opening context */
  excerpt: string
  /** Optional tool name or heading label */
  label?: string
}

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
 * A compaction checkpoint: the summary that stands in for every message up to and including
 * `upToMessageId`, which stay stored.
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
  conversationId?: string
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
  rewindPoint?: RewindPoint
  answers?: AnswerVersions
  sortOrder: number
  /** Still being written when it was last saved. */
  unfinished?: true
  parts: ChatMessagePart[]
}

/** Counted from 1. */
export interface AnswerVersions {
  shown: number
  total: number
  otherFiles?: string[]
}

export interface KeptAnswer {
  questionId: string
  /** The sessions that end with this answer. */
  sessionIds: Record<string, string>
  placement: ChatPlacement | null
  changedFiles: string[]
}

export interface ShownAnswer extends Pick<KeptAnswer, 'sessionIds' | 'placement'> {
  before: PersistedChatMessage[]
  after: PersistedChatMessage[]
  answers?: AnswerVersions
}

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

// One persisted run aggregate per conversation; its identity is the conversation. The `agentRuns`
// store upserts it on metric changes and reloads it on project open. Status is a last-known
// snapshot: a restored run with no live session re-derives to `done`.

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

// Keyed by (conversationId, taskId), since a conversation can spawn many subagents. Upserted on
// created and terminal transitions, and hydrated on open so a finished subagent's prompt and
// result survive reload.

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
