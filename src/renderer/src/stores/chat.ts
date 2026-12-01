import { defineStore } from 'pinia'
import { ref, reactive, computed, watch, toRaw, toRef, markRaw } from 'vue'

import {
  useAgentConfig,
  adapterOf,
  ANTIGRAVITY_AGENT_PREFIX,
  forkMarkerKey
} from '@renderer/composables/useAgentConfig'
import { useAppStore } from '@renderer/stores/app'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useSettingsStore } from '@renderer/stores/settings'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useUsageStore } from '@renderer/stores/usage'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { atHub } from '../composables/hubState'
import { shownSpaceId, spaceSlots } from '../composables/spaceScope'
import type { SpaceId } from '@shared/spaces'
import type { AgentImageBlock } from '@shared/agentImages'
import type { AgentConfig, AgentTask, ChatMessage, ChatMessagePart, EffortLevel } from '../types'
import { extractBinaryChoice } from '../utils/extractBinaryChoice'
import { perfSpan } from '../utils/perfMarks'
import { extractSkillSuggestions, type SkillSuggestion } from '../utils/extractSkillSuggestions'
import type {
  ChatScope,
  ConversationOrigin,
  ConversationSummary,
  CreateMessageInput,
  PersistedChatMessage
} from '@shared/chatDb'
import { CHAT_MESSAGES_PAGE_SIZE } from '@shared/chatDb'
import type { ContextCard } from '@shared/contextCards'
import {
  INTERACTION_BUSY_MESSAGE,
  STREAM_TERMINAL_PREFIX,
  type AgentConfigReport,
  type PermissionRequest,
  type BackgroundTask,
  type StreamEvent
} from '@shared/streamEvents'
import {
  defaultOptionId,
  optionBehavior,
  type PermissionDecision,
  type PermissionDelivery
} from '@shared/permissions'
import type { AgentBrand } from '@shared/adapters/types'
import { HTTP_AGENTIC_BRANDS, isHttpAgenticBrand } from '@shared/adapters'
import { isExecutorSessionId, isExecutorStreamTerminalId } from '@shared/executors'
import { chatPanelId, parsePanelId } from '@shared/panelId'
import { dockviewApi, useLayoutStore } from './layout'
import { traceChatZone } from '@renderer/diagnostics/chatZoneTrace'
import { displayableModel, shortModelLabel } from '@renderer/composables/useSubagentStatus'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import { useCatalogModels } from '@renderer/composables/useCatalogModels'
import { catalogBrands } from '@shared/httpAgentic'
import {
  ensureModelsForAgent as ensureAntigravityModelsForAgent,
  useAntigravityModels
} from '@renderer/composables/useAntigravityModels'
import { ensureKiroModelsForAgent, KIRO_AGENT_PREFIX } from '@renderer/composables/useKiroModels'
import { notifyError } from '@renderer/utils/notifyError'
import { chatNotifyRequest, type ChatNotificationEvent } from '@renderer/utils/chatNotification'
import { AGENT_BRAND_LABELS, agentBrandLabel } from '@shared/agentBrands'
import { reportCritical } from '@shared/errorStrategy'
import {
  brandEfforts,
  resolveEffectiveEffort,
  resolvePermissionMode,
  withinCeiling
} from '@shared/agents/chatBounds'
import type { ChatEffortCeiling } from '@shared/settings'
import {
  NO_OUTPUT_PLACEHOLDER,
  stopMarkerKind,
  TOOL_CALLS_ONLY_PLACEHOLDER
} from '@renderer/utils/conversationHistory'
import { STOP_MARKER_TOKEN, type StopMarkKind } from '@shared/chatStopMarker'

/**
 * What a running turn is doing now, read off its latest agent message: the
 * open tool call's summary, or thinking, or writing. "Working" until its
 * first part lands (or throughout, for a reply streamed without parts).
 */
export function turnStep(messages: readonly ChatMessage[]): string {
  const last = messages.at(-1)
  if (last?.role !== 'agent') return 'Working'
  // Parts only, never `content`: a computed reading this re-runs per part, not per token.
  const part = last.parts?.at(-1)
  if (!part) return 'Working'
  if (part.type === 'tool-use') return part.summary || part.toolName
  if (part.type === 'thinking') return 'Thinking'
  if (part.type === 'tool-result') return 'Reading the result'
  return 'Writing'
}

export interface SlashCommand {
  name: string
  description: string
  argumentHint?: string
  displayText?: string
  source: string
}

/**
 * A user message composed while a turn was already running.
 *
 * The composer never disables, so anything typed mid-turn lands here instead of
 * being dropped. Queueing captures the *fully composed* agent prompt — context
 * cards are resolved at compose time — so a queued
 * message sends what the user had pinned when they hit Enter, not whatever the
 * context tray happens to hold when the queue eventually drains.
 *
 * Drains FIFO on turn completion, or jumps the queue via `pushQueued` (see
 * `takeQueued`), which interrupts the running turn first.
 */
export interface QueuedChatMessage {
  id: string
  /** Prompt handed to the agent — context/guidance prefixes already applied. */
  agentPrompt: string
  /** Raw text the user typed. Drives the queue chip and the prompt-history entry. */
  text: string
  /** Transcript-facing text (slash-command expansion, retry payloads, …). */
  displayContent: string
  /**
   * Inline image content blocks for vision-capable stream sessions (Claude).
   * Non-vision / non-Claude transports instead get a temp-file path baked into
   * `agentPrompt` and Read it, so this stays empty for them. Snapshotted at
   * compose time like everything else in the queued message.
   */
  imageBlocks?: AgentImageBlock[]
  /**
   * Parts rendered inline on the user's transcript bubble and persisted with
   * the message (images, kanban-card previews, …). Snapshotted at compose time
   * so they survive context-tray auto-dismiss.
   */
  parts?: ChatMessagePart[]
  queuedAt: string
}

const STREAM_PREFIX = STREAM_TERMINAL_PREFIX

/**
 * Sentinel key for the "draft" conversation — the in-memory thread used by the
 * project-less welcome embed before `ensureConversation` assigns a real id.
 * Every Dockview ChatPanel is created with a durable conversation id, so this
 * bucket is no longer used for panels.
 */
const DRAFT_KEY = '__draft__'

/** The title a chat has before anything names it. */
const DEFAULT_CHAT_TITLE = 'New conversation'
/** The longest stored chat title, in characters. */
const TITLE_MAX = 60

/**
 * A chat title cut to one line of at most `TITLE_MAX` characters. A longer
 * one breaks at the last word that fits and ends in an ellipsis. Wrapping
 * quotes (a model's habit) come off.
 */
export function clampTitle(raw: string): string {
  const line =
    raw
      .trim()
      .split(/\r?\n/)[0]
      ?.replace(/\s+/g, ' ')
      .replace(/^["'`]+|["'`]+$/g, '')
      .trim() ?? ''
  if (line.length <= TITLE_MAX) return line
  const cut = line.slice(0, TITLE_MAX - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > TITLE_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/** A draft bucket has no SQLite row — never persist composer selection to it. */
function isDraftKey(key: string): boolean {
  return key === DRAFT_KEY
}

const EFFORT_LEVELS = new Set<EffortLevel>([
  'none',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultracode'
])

function parseEffort(raw: string | null | undefined): EffortLevel | null {
  if (!raw) return null
  return EFFORT_LEVELS.has(raw as EffortLevel) ? (raw as EffortLevel) : null
}

/** A label that is only a brand's key or name ('claude', 'Codex'), not a model. */
function isBareBrandName(label: string | undefined): boolean {
  const lower = label?.trim().toLowerCase()
  if (!lower) return false
  return Object.entries(AGENT_BRAND_LABELS).some(
    ([key, name]) => key === lower || name.toLowerCase() === lower
  )
}

export const useChatStore = defineStore('chat', () => {
  const {
    availableAgents,
    defaultAgent,
    isAgentAvailable,
    getAgentById,
    kiroFallbackFor,
    modelLabel
  } = useAgentConfig()

  /** Load the lazy catalog (Antigravity, Kiro) a restored or sticky selection needs. */
  function ensureModelsForAgent(agentId: string | null | undefined): void {
    ensureAntigravityModelsForAgent(agentId)
    ensureKiroModelsForAgent(agentId)
  }
  const settingsStore = useSettingsStore()

  /**
   * Critical-write failure handler (errorStrategy bucket 3). Chat persistence
   * is a CRITICAL state write — a silently-dropped DB write loses the user's
   * conversation. Log + normalize via `reportCritical`, then surface a toast so
   * the user actually learns their message/session may not have been saved.
   * Usable directly as a `.catch()` handler.
   */
  function reportPersistFailure(context: string): (err: unknown) => void {
    return (err: unknown): void => {
      const { message } = reportCritical(`chat-persist: ${context}`, err)
      notifyError({
        title: 'Failed to save chat',
        description: `${context} could not be persisted — your data may be lost. ${message}`,
        error: err
      })
    }
  }

  // Bumped on every `onSpaceClose` so in-flight DB writes that started before
  // a switch/close can distinguish expected teardown drops from active writes.
  let spaceEpoch = 0
  const droppedConvIds = reactive(new Set<string>())
  const closedSpaceConvIds = reactive(new Set<string>())

  /**
   * True once a conversation's project has closed or its DB write was dropped
   * because its project is no longer open in this window. Keeps any lingering
   * tab read-only instead of letting turns run and lose messages.
   */
  function isReadOnlyFor(convId: string | null): boolean {
    if (!convId || isDraftKey(convId)) return false
    return droppedConvIds.has(convId) || closedSpaceConvIds.has(convId)
  }

  function handleDroppedWrite(
    convId: string,
    context: string,
    callEpoch: number,
    hadLocalConv: boolean
  ): void {
    const isTeardown =
      !inHub(convId) &&
      (callEpoch !== spaceEpoch || (!hadLocalConv && !convStates.has(convId) && !summaryOf(convId)))
    if (isTeardown) {
      console.warn(`[chat-persist] ${context} dropped after project close (${convId})`)
      return
    }
    droppedConvIds.add(convId)
    const err = new Error(`Conversation ${convId} belongs to a project that is no longer open`)
    reportCritical(`chat-persist: ${context}`, err)
    notifyError({
      title: 'Chat not saved — project is no longer open',
      description: `${context} could not be saved because this conversation's project is closed. Reopen that project or start a new chat here.`,
      error: err
    })
  }

  /**
   * Execute a conversation-scoped DB write and handle `null` (`dropped(...)`
   * in main) consistently across callers.
   */
  async function runConvWrite<T>(
    convId: string,
    context: string,
    call: () => Promise<T | null>
  ): Promise<T | null> {
    const callEpoch = spaceEpoch
    const hadLocalConv = convStates.has(convId) || summaryOf(convId) !== undefined
    const res = await call()
    if (res === null) {
      handleDroppedWrite(convId, context, callEpoch, hadLocalConv)
    }
    return res
  }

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
  interface ChatSession {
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

  interface ConversationState {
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
    hydrating: boolean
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
     * on the current branch, bypassing worktree isolation. Per-chat, but never
     * persisted across reloads on purpose.
     */
    fafoMode: boolean
    /**
     * Fresh Mode — the next send starts a new conversation rather than
     * continuing this thread. Per-chat and reload-ephemeral, like FAFO.
     * New conversations seed from the `chat.freshMode` settings default.
     */
    freshMode: boolean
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
     * currently loaded into `messages`. Two jobs: (1) the offset that keeps
     * `resolveMessageIndex` producing globally-correct sortOrders even though
     * only the tail is in memory — a new tail message's DB sortOrder is
     * `windowBaseSortOrder + localIndex`, not its bare array index; (2) the
     * exclusive `beforeSortOrder` cursor for fetching the next older page.
     * 0 for the draft, empty threads, and in-session-minted conversations.
     */
    windowBaseSortOrder: number
    /** Older (unloaded) messages exist below the loaded window (WS20-9). */
    hasMoreOlder: boolean
    /** A "Show earlier messages" page fetch is in flight (WS20-9). */
    loadingOlder: boolean
  }

  /** Last-used composer agent + effort. Empty agentId falls back to `chat.defaultModel`. */
  function stickyComposerSelection(): { agentId: string | null; effort: EffortLevel | null } {
    const sticky = settingsStore.get('chat.lastComposerSelection')
    const agentId =
      sticky.agentId ||
      (settingsStore.get('chat.defaultModel') as string) ||
      defaultAgent.value?.id ||
      null
    return { agentId, effort: parseEffort(sticky.effort) }
  }

  function persistStickySelection(agentId: string | null, effort: EffortLevel | null): void {
    void settingsStore.set('chat.lastComposerSelection', {
      agentId: agentId ?? '',
      effort: effort ?? ''
    })
  }

  function persistComposerSelection(convKey: string): void {
    if (isDraftKey(convKey)) return
    const state = convStates.get(convKey)
    if (!state) return
    runConvWrite(convKey, 'composer selection', () =>
      window.api.chatUpdateConversation(convKey, {
        composerSelection: { agentId: state.agentId, effort: state.effort }
      })
    ).catch(reportPersistFailure('composer selection'))
  }

  /**
   * Conversations in the Hub's own chat db (spec-hub). The Hub chat never takes
   * a space's folder or worktree: it runs as it would with no project open,
   * even while one is open behind the Hub.
   */
  const hubConvIds = reactive(new Set<string>())

  /** Whether a conversation belongs to the Hub. A draft does while the Hub is up. */
  function inHub(convId: string | null): boolean {
    return convId === null ? atHub.value : hubConvIds.has(convId)
  }

  /**
   * The default working directory a new conversation pins to, resolved live from
   * the current active repo / PM root per the `chat.defaultCwd` setting (WS19-14).
   * Returns null only when no project is open.
   */
  function resolveDefaultCwd(): string | null {
    const pmRoot = useAppStore().currentProject?.path ?? null
    if (settingsStore.get('chat.defaultCwd') === 'pmRoot') return pmRoot
    return useWorkspaceStore().activeRepoPath ?? pmRoot
  }

  /**
   * The effective working directory the composer shows for a conversation: its
   * pinned `cwd` once set, else the live default (an unsent draft tracks the
   * active repo until the first send pins it).
   */
  function cwdFor(convId: string | null): string | null {
    const state = convId ? convStates.get(convId) : convStates.get(DRAFT_KEY)
    return state?.cwd ?? (inHub(convId) ? null : resolveDefaultCwd())
  }

  /**
   * Retarget a conversation's pinned cwd from the composer. A running agent is
   * never redirected — its PTY/worktree keeps its own cwd; this only changes
   * where the *next* turn (or a not-yet-started conversation) runs. Persists for
   * a real conversation; a draft's override is committed at `ensureConversation`.
   */
  function setConversationCwd(convId: string | null, cwd: string | null): void {
    const key = convId ?? DRAFT_KEY
    const state = ensureConvState(key)
    state.cwd = cwd
    if (!isDraftKey(key)) {
      runConvWrite(key, 'conversation cwd', () =>
        window.api.chatUpdateConversation(key, { cwd })
      ).catch(reportPersistFailure('conversation cwd'))
    }
  }

  function newConversationState(): ConversationState {
    const sticky = stickyComposerSelection()
    return {
      hydrated: false,
      hydrating: false,
      messages: [],
      chatSession: {},
      cwd: null,
      activeTerminalId: null,
      streamingTurnTerminalId: null,
      softStopTerminal: null,
      stopCount: 0,
      lastSubmittedPrompt: '',
      backgroundWaitTasks: [],
      messageQueue: [],
      queuePaused: false,
      queueDispatching: false,
      agentId: sticky.agentId,
      effort: sticky.effort,
      agentReportedConfig: null,
      fafoMode: false,
      freshMode: settingsStore.get('chat.freshMode') as boolean,
      draft: '',
      promptHistory: [],
      promptHistoryIndex: -1,
      promptHistoryDraft: '',
      windowBaseSortOrder: 0,
      hasMoreOlder: false,
      loadingOlder: false
    }
  }

  /** Live per-conversation state, keyed by conversation id (+ DRAFT_KEY). */
  const convStates = reactive(new Map<string, ConversationState>())
  convStates.set(DRAFT_KEY, newConversationState())

  /** Terminal id → owning conversation key. The authoritative routing map. */
  const terminalOwner = new Map<string, string>()

  /**
   * Latest agent identity per conversation — label, icon, and the *exact* model
   * id. Populated by `startAgentMessage` (the single chokepoint hit by every
   * brand: stream, one-shot, and ollama), so the Agents panel can surface a run
   * for every brand and key runs by conversation + model. The `model` here is
   * the conversation's *current* model; when it changes, the agentRuns store
   * treats the previous model's run as completed and opens a new one.
   */
  interface AgentActivity {
    agentLabel: string
    agentIcon?: string
    brand?: AgentBrand
    model: string
  }
  const agentActivity = reactive(new Map<string, AgentActivity>())

  /**
   * Owning conversation id for a terminal, for cross-store routing (agentRuns).
   * Resolves stream terminals via the `stream:{convId}` convention and one-shot/
   * ollama terminals via the recorded owner map. Returns null for the draft
   * thread or an unknown terminal.
   */
  function convIdForTerminal(terminalId: string): string | null {
    const key = ownerKeyOf(terminalId)
    return key && key !== DRAFT_KEY ? key : null
  }

  function ensureConvState(key: string): ConversationState {
    let s = convStates.get(key)
    if (!s) {
      s = newConversationState()
      convStates.set(key, s)
    }
    return s
  }

  /** View-state bucket for a panel: a real conv, or the welcome-embed draft. */
  function ensureViewState(convId: string | null): ConversationState {
    return convId ? ensureConvState(convId) : ensureConvState(DRAFT_KEY)
  }

  function draftFor(convId: string | null): string {
    return ensureViewState(convId).draft
  }
  function setDraftFor(convId: string | null, text: string): void {
    ensureViewState(convId).draft = text
  }
  /** This conversation's composer pins; they live in its contextCards tray (SK10). */
  function pinnedCardsFor(convId: string | null): ContextCard[] {
    return useContextCardsStore().cardsFor(convId)
  }

  /** A blank composer for a conversation (null for the draft), pins included. */
  function resetViewState(convId: string | null): void {
    convStates.set(keyFor(convId), newConversationState())
    useContextCardsStore().dropTray(convId)
  }

  /** Resolve focus key (null focus → the draft thread). */
  function keyFor(convId: string | null): string {
    return convId ?? DRAFT_KEY
  }

  /** Read the state for a focus id without mutating the map. Always defined. */
  function readState(convId: string | null): ConversationState {
    return convStates.get(keyFor(convId)) ?? convStates.get(DRAFT_KEY)!
  }

  /**
   * Owning conversation key for a terminal. Prefers the recorded owner, falls
   * back to the `stream:{convId}` convention so reattached/streamed sessions
   * resolve even if the owner map was never populated (e.g. after restart).
   * Returns null only for an unknown non-stream terminal.
   */
  function ownerKeyOf(terminalId: string): string | null {
    const owner = terminalOwner.get(terminalId)
    if (owner) return closedSpaceConvIds.has(owner) ? null : owner
    if (terminalId.startsWith(STREAM_PREFIX)) {
      const convId = terminalId.slice(STREAM_PREFIX.length)
      return closedSpaceConvIds.has(convId) ? null : convId
    }
    return null
  }

  // ── UI focus (decoupled from stream/session state) ──────────────────────
  // The Hub chat and each live space's chats keep their own focus (spec-hub,
  // WS35-11). Only one of them is on screen, and going Hub ↔ space or space ↔
  // space must find each one where it was left, so focus reads and writes
  // follow `atHub` and the shown space. Each space also keeps its own list of
  // conversation summaries (its chat.db's).
  const _hubConvId = ref<string | null>(null)
  const spaceSlotsByChat = spaceSlots(() => ({
    focus: null as string | null,
    conversations: [] as ConversationSummary[]
  }))
  /** The shown space's focus. */
  const _spaceConvId = spaceSlotsByChat.field('focus')
  /**
   * The space each space chat belongs to, recorded when its space's list
   * loads. A space's close drops exactly these threads. Kept after the close
   * (it is tiny), so every store's close handler can still ask, whatever order
   * they run in. Hub chats never appear here.
   */
  const convSpace = new Map<string, SpaceId>()
  const _currentConvId = computed<string | null>({
    get: () => (atHub.value ? _hubConvId.value : _spaceConvId.value),
    set: (id) => {
      if (atHub.value) _hubConvId.value = id
      else _spaceConvId.value = id
    }
  })
  /** The Hub chat's conversation, whether or not the Hub is up (null = its draft). */
  const hubConversationId = computed(() => _hubConvId.value)
  /** The space's focused conversation, even while the Hub is up. */
  const spaceConversationId = computed(() => _spaceConvId.value)

  /**
   * Persist the space's focus so a restore seeds the chat zone from it. The Hub
   * chat starts blank on every launch, so its focus is never persisted.
   */
  function rememberFocus(convId: string | null): void {
    if (atHub.value) return
    persistLastConversationId(convId)
  }

  /** Write the restore hint. Fire-and-forget (errorStrategy bucket 4). */
  function persistLastConversationId(convId: string | null): void {
    window.api.storeSet('chat.lastConversationId', convId).catch(() => {
      // A lost write only means a restore opens a different chat; nothing to report.
    })
  }

  /** Drop a conversation from whichever focus holds it (it was deleted or cleared). */
  function unfocus(convId: string): void {
    if (_hubConvId.value === convId) _hubConvId.value = null
    for (const [, slot] of spaceSlotsByChat.each()) if (slot.focus === convId) slot.focus = null
  }

  /** A live space's focused conversation, shown or not. */
  function spaceConversationIdFor(spaceId: SpaceId | null): string | null {
    return spaceSlotsByChat.peek(spaceId)?.focus ?? null
  }

  /** The live space a space chat belongs to, or null (a Hub chat, or not loaded). */
  function spaceOfConversation(convId: string): SpaceId | null {
    return convSpace.get(convId) ?? null
  }

  /**
   * A space's chats with a turn in flight, for the busy-space prompt (H25) and
   * the space peek (H7), with what each is doing now (`turnStep`).
   */
  function runningTurnsIn(spaceId: SpaceId): { id: string; title: string; step: string }[] {
    const turns: { id: string; title: string; step: string }[] = []
    for (const [key, state] of convStates) {
      if (convSpace.get(key) !== spaceId) continue
      // A turn parked on background tasks isn't over: the CLI resumes it when
      // they finish, so a squad job or a dispatch waiting on it is still running.
      const parked = state.backgroundWaitTasks.length
      if (state.activeTerminalId === null && state.streamingTurnTerminalId === null && !parked) {
        continue
      }
      turns.push({
        id: key,
        title: summaryOf(key)?.title || 'Untitled chat',
        step:
          state.activeTerminalId === null && state.streamingTurnTerminalId === null
            ? `Waiting on ${parked === 1 ? 'a background task' : `${parked} background tasks`}`
            : turnStep(state.messages)
      })
    }
    return turns
  }

  /** Currently focused conversation. Assigning ensures a live state exists. */
  const currentConversationId = computed<string | null>({
    get: () => _currentConvId.value,
    set: (id) => {
      if (id !== null) ensureConvState(id)
      _currentConvId.value = id
    }
  })

  /**
   * Focus-authority setter used by the active-panel watcher. Persists
   * `chat.lastConversationId` so a subsequent restore seeds the chat zone
   * from the last-focused conversation. Does not hydrate — the bound panel
   * already owns that conversation's view. Panels live in the space, so this
   * sets the space's focus even while the Hub is up.
   */
  function setCurrentConversation(convId: string): void {
    if (convId === _spaceConvId.value) return
    ensureConvState(convId)
    _spaceConvId.value = convId
    persistLastConversationId(convId)
  }

  // ── Foreground projections of the focused conversation's state ──────────
  // These preserve the historic public API (`chatStore.messages`,
  // `chatStore.chatSession`, …) so views/components need no changes; each is a
  // writable view over `readState(currentConversationId)`.
  const messages = computed<ChatMessage[]>({
    get: () => readState(_currentConvId.value).messages,
    set: (v) => {
      readState(_currentConvId.value).messages = v
    }
  })
  const chatSession = computed<ChatSession>({
    get: () => readState(_currentConvId.value).chatSession,
    set: (v) => {
      readState(_currentConvId.value).chatSession = v
    }
  })
  const activeTerminalId = computed<string | null>({
    get: () => readState(_currentConvId.value).activeTerminalId,
    set: (v) => {
      readState(_currentConvId.value).activeTerminalId = v
    }
  })
  const streamingTurnTerminalId = computed<string | null>({
    get: () => readState(_currentConvId.value).streamingTurnTerminalId,
    set: (v) => {
      readState(_currentConvId.value).streamingTurnTerminalId = v
    }
  })
  const lastSubmittedPrompt = computed<string>({
    get: () => readState(_currentConvId.value).lastSubmittedPrompt,
    set: (v) => {
      readState(_currentConvId.value).lastSubmittedPrompt = v
    }
  })

  /**
   * Resolve a stored agent id through the live catalog. A stale or uninstalled
   * id cannot be pinned into a conversation — we fall back to the first
   * runnable agent instead of returning a dead config.
   */
  function resolveAgent(agentId: string | null): AgentConfig | null {
    if (agentId) {
      const found = getAgentById(agentId)
      if (found && isAgentAvailable(found)) return found
    }
    return defaultAgent.value ?? null
  }

  /**
   * An available agent of `brand`: `preferId` if it is one, else the sticky
   * composer pick if it shares the brand, else the brand's first agent.
   */
  function agentForBrand(brand: AgentBrand, preferId?: string | null): AgentConfig | null {
    const ofBrand = (a: AgentConfig | undefined | null): a is AgentConfig =>
      !!a && a.brand === brand && isAgentAvailable(a)
    const preferred = preferId ? getAgentById(preferId) : null
    if (ofBrand(preferred)) return preferred
    const sticky = getAgentById(stickyComposerSelection().agentId ?? '')
    if (ofBrand(sticky)) return sticky
    return availableAgents.value.find(ofBrand) ?? null
  }

  /** Conversation-scoped agent, even when that conversation is not focused. */
  function agentConfigFor(convId: string | null): AgentConfig | null {
    return resolveAgent(readState(convId).agentId)
  }

  function writeComposerAgent(convId: string | null, agent: AgentConfig | null): void {
    const state = readState(convId)
    state.agentId = agent?.id ?? null
    persistStickySelection(state.agentId, state.effort)
    persistComposerSelection(keyFor(convId))
  }

  function writeComposerEffort(convId: string | null, effort: EffortLevel | null): void {
    const state = readState(convId)
    state.effort = effort
    persistStickySelection(state.agentId, state.effort)
    persistComposerSelection(keyFor(convId))
  }

  const selectedAgent = computed<AgentConfig | null>({
    get: () => resolveAgent(readState(_currentConvId.value).agentId),
    set: (agent) => writeComposerAgent(_currentConvId.value, agent)
  })
  const selectedEffort = computed<EffortLevel | null>({
    get: () => readState(_currentConvId.value).effort,
    set: (effort) => writeComposerEffort(_currentConvId.value, effort)
  })

  // Dependency detection resolves AFTER the store is constructed (it's hydrated
  // fire-and-forget). If a conversation's selection's CLI turns out to be missing
  // — or the user uninstalls it mid-session — bump that conversation to a
  // runnable agent so chat never sits on a non-executable selection. Runs across
  // ALL conversations, not just the focused one.
  watch(availableAgents, () => {
    const fallbackId = defaultAgent.value?.id ?? null
    const focusedKey = keyFor(_currentConvId.value)
    const staleKiro = new Map<string, string>()
    for (const [key, state] of convStates) {
      if (!state.agentId) continue
      ensureModelsForAgent(state.agentId)
      const agent = getAgentById(state.agentId)
      if (agent && isAgentAvailable(agent)) continue
      // A Kiro model the account no longer advertises keeps the brand and
      // moves to Kiro's default model, instead of the global default agent.
      const kiroDefault = kiroFallbackFor(state.agentId)
      if (kiroDefault)
        staleKiro.set(state.agentId.slice(KIRO_AGENT_PREFIX.length), kiroDefault.label)
      state.agentId = kiroDefault?.id ?? fallbackId
      persistComposerSelection(key)
      if (key === focusedKey) persistStickySelection(state.agentId, state.effort)
    }
    for (const [model, fallback] of staleKiro) {
      notifyError({
        title: `Kiro model "${model}" is no longer available`,
        description: `Kiro doesn't offer it to this account anymore, so those chats now use ${fallback}. Pick another Kiro model in the agent selector to change it.`,
        icon: 'i-lucide-triangle-alert'
      })
    }
  })
  /**
   * Focused conversation's FAFO / Fresh toggles. Both are per-chat; the
   * `chat.freshMode` setting is only the default for newly created conversations.
   */
  // Chat bounds (WS24-9). FAFO reads as off when disallowed, so every kickoff
  // path runs in a worktree without checking the setting itself.
  const fafoAllowed = computed(() => settingsStore.get('chat.allowFafo') !== false)
  const fafoMode = computed<boolean>({
    get: () => fafoAllowed.value && readState(_currentConvId.value).fafoMode,
    set: (v) => {
      readState(_currentConvId.value).fafoMode = v
    }
  })
  const freshMode = computed<boolean>({
    get: () => readState(_currentConvId.value).freshMode,
    set: (v) => {
      readState(_currentConvId.value).freshMode = v
    }
  })

  // ── Conversation-scoped composer accessors ──────────────────────────────
  // The `selectedAgent`/`selectedEffort`/`fafoMode`/`freshMode` computeds above
  // always track the FOCUSED conversation. Spawned chat panels (Chat.vue) drive
  // their own conversation independently of focus, so they must address the
  // composer selection by explicit convId — exactly like `getMessagesFor` et al.
  function effortFor(convId: string | null): EffortLevel | null {
    return readState(convId).effort
  }
  function fafoFor(convId: string | null): boolean {
    return fafoAllowed.value && readState(convId).fafoMode
  }
  /**
   * The effort a send path uses for `requested` on `agent`, clamped to
   * `chat.effortCeiling` (WS24-9). `fromPicker` marks a composer selection, which
   * a hidden picker drops in favour of the ceiling; card and task efforts are
   * explicit and only clamped.
   */
  function boundedEffort(
    agent: AgentConfig | null | undefined,
    requested: EffortLevel | null | undefined,
    fromPicker = false
  ): EffortLevel | null {
    return resolveEffectiveEffort(agent, requested, {
      ceiling: settingsStore.get('chat.effortCeiling') as ChatEffortCeiling,
      pickerShown: !fromPicker || settingsStore.get('chat.showEffortPicker') !== false
    })
  }
  /** The effort a conversation's next send uses (its composer selection, bounded). */
  function effectiveEffortFor(convId: string | null): EffortLevel | null {
    return boundedEffort(agentConfigFor(convId), effortFor(convId), true)
  }
  function freshFor(convId: string | null): boolean {
    return readState(convId).freshMode
  }
  function setComposerAgent(convId: string | null, agent: AgentConfig | null): void {
    writeComposerAgent(convId, agent)
  }
  function setComposerEffort(convId: string | null, effort: EffortLevel | null): void {
    writeComposerEffort(convId, effort)
  }
  function setFafoFor(convId: string | null, v: boolean): void {
    ensureViewState(convId).fafoMode = v
  }
  function setFreshFor(convId: string | null, v: boolean): void {
    ensureViewState(convId).freshMode = v
  }

  /**
   * Monotonic counter bumped whenever message content changes in a way that
   * affects scroll height. The Chat view watches this instead of deep-watching
   * the entire messages array, avoiding expensive recursive diffs on every
   * render cycle.
   */
  const scrollGeneration = ref(0)
  function notifyScroll(): void {
    scrollGeneration.value++
  }

  /** Whether the focused conversation has a streaming agent response. */
  const isStreaming = computed(() => {
    const s = readState(_currentConvId.value)
    return s.activeTerminalId !== null || s.streamingTurnTerminalId !== null
  })

  /** Conversation IDs with active persistent stream-session processes. */
  const persistentStreamConvIds = reactive(new Set<string>())

  // ── Retry-replay state (D2) ──────────────────────────────────────────
  /** True while replaying prior user turns into a fresh CLI session during retry. */
  const isReplayingHistory = ref(false)
  /** Terminal ID of the session being replayed — used by stdoutParser to suppress content events. */
  const replayTerminalId = ref<string | null>(null)

  type SessionEndReason = 'completed' | 'error' | 'idle-timeout'
  const sessionEndStates = reactive(new Map<string, SessionEndReason>())

  type SessionStatus = 'streaming' | 'idle' | 'error' | 'timed-out' | 'closed' | null
  function getSessionStatus(convId: string): SessionStatus {
    const s = convStates.get(convId)
    if (s && (s.streamingTurnTerminalId !== null || s.activeTerminalId !== null)) return 'streaming'
    if (persistentStreamConvIds.has(convId)) return 'idle'
    const endState = sessionEndStates.get(convId)
    if (endState === 'error') return 'error'
    if (endState === 'idle-timeout') return 'timed-out'
    if (endState) return 'closed'
    return null
  }

  function recordSessionEnd(convId: string, reason: SessionEndReason): void {
    // Reaping the CLI process after an error (see completeAgentMessage) triggers
    // a clean process exit → a follow-up 'completed' session-end. Don't let that
    // downgrade the recorded 'error', or the failure is masked as a clean finish.
    // A fresh turn clears this state (clearSessionEndState), so it never sticks.
    if (sessionEndStates.get(convId) === 'error' && reason !== 'error') return
    sessionEndStates.set(convId, reason)
  }

  function clearSessionEndState(convId: string): void {
    sessionEndStates.delete(convId)
  }

  /**
   * End the live stream session for a conversation without deleting the
   * conversation or its messages. Used when the user switches model mid-thread:
   * the previous agent is terminated (its run finalizes to 'done') and the next
   * turn with the new model starts a fresh session — a new run. No-op when the
   * conversation has no live session.
   */
  function endSession(convId: string): void {
    const state = convStates.get(convId)
    const hasLiveSession =
      persistentStreamConvIds.has(convId) || state?.streamingTurnTerminalId != null
    if (!hasLiveSession) return
    window.api.claudeStreamEnd(convId)
    persistentStreamConvIds.delete(convId)
    if (state) state.streamingTurnTerminalId = null
    recordSessionEnd(convId, 'completed')
  }

  function isStreamTerminal(terminalId: string): boolean {
    return terminalId.startsWith(STREAM_PREFIX)
  }

  /** True if any conversation is actively streaming the given terminal. */
  function hasActiveTerminal(terminalId: string): boolean {
    for (const s of convStates.values()) {
      if (s.activeTerminalId === terminalId || s.streamingTurnTerminalId === terminalId) return true
    }
    return false
  }

  // ── Permission requests (can_use_tool control protocol) ────────────────
  //
  // When a Claude stream session is launched with `--permission-prompt-tool
  // stdio`, the CLI emits a `can_use_tool` control_request per gated tool —
  // including AskUserQuestion and ExitPlanMode. The parser forwards these as
  // `agent:permission-request` events; we hold the pending ones per conversation
  // and answer via `claudeStreamRespondToPermission`. The CLI blocks the turn
  // until answered, so generic gated tools may queue. Interactive cards
  // (AskUserQuestion / ExitPlanMode) are capped at one live card — a second
  // is refused in-band so question pile-up cannot block the thread.
  const pendingPermissions = reactive(new Map<string, PermissionRequest[]>())

  /** Pending permission requests for the focused conversation (for the UI). */
  const focusedPermissions = computed<PermissionRequest[]>(
    () => pendingPermissions.get(keyFor(_currentConvId.value)) ?? []
  )

  // ── Agent task list (TaskCreate / TaskUpdate tool tracking) ─────────────
  //
  // The agent's task-tracking tools are regular (non-gated) calls that arrive
  // via the normal tool-use event stream — not the can_use_tool control
  // protocol. We mirror the permission-queue shape: the task list is held per
  // OWNING conversation (so N conversations track independently) and the focused
  // view drives a live checklist above the composer. The list is built
  // incrementally — TaskCreate appends, TaskUpdate mutates one task by id. The
  // CLI numbers tasks sequentially in creation order, so the Nth create is id
  // "N"; we derive the same id from the current list length, which keeps us in
  // sync without needing the tool result (Claude tool results aren't emitted as
  // events). Append-only within a live session; lost on reattach (in-memory).
  const conversationTasks = reactive(new Map<string, AgentTask[]>())

  /** Task list for the focused conversation (for the checklist UI). */
  const focusedTasks = computed<AgentTask[]>(
    () => conversationTasks.get(keyFor(_currentConvId.value)) ?? []
  )

  // ── Per-conversation accessors (multi-instance panels) ──────────────────
  // These bypass the foreground focus pointer so each Chat panel can read
  // and mutate state for its bound conversation independently.

  function getMessagesFor(convId: string | null): ChatMessage[] {
    return readState(convId).messages
  }

  /**
   * Id of the last agent message in a conversation (WS20-8, Tier 1.4).
   * Focused-projection accessor per convention. AgentMessage renders a
   * per-message "is this the last reply" affordance; deriving the id here with
   * a single backward scan — which early-returns at the tail where the final
   * reply almost always sits — replaces each of the m mounted agent components
   * filtering + allocating over all n messages (O(n·m)) with an O(1) id compare
   * per component. Reads the messages array, so it re-runs only when a message
   * is added/removed/hydrated, never on streamed token deltas (which mutate
   * `parts`, not the array).
   */
  function lastAgentMessageIdFor(convId: string | null): string | null {
    const msgs = readState(convId).messages
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === 'agent') return msgs[i].id
    }
    return null
  }

  /**
   * The agent message Retry applies to: the last reply, but only while it is
   * the tail turn. A user message after it (a cancelled prompt whose empty
   * bubble was removed) means Retry would remove that earlier reply and its
   * prompt instead of the cancelled turn, so no reply offers it.
   */
  function retryTargetIdFor(convId: string | null): string | null {
    const msgs = readState(convId).messages
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === 'agent') return msgs[i].id
      if (msgs[i].role === 'user') return null
    }
    return null
  }

  /**
   * A plan card can be approved or rejected only while it is the live request:
   * it sits in the conversation's very last message and that message is the
   * agent's. Once anything follows it, the card is a read-only record.
   */
  function isPlanPartLive(convId: string | null, part: ChatMessagePart): boolean {
    const msgs = readState(convId).messages
    const last = msgs[msgs.length - 1]
    return !!last && last.role === 'agent' && !!last.parts?.includes(part)
  }

  function stopCountFor(convId: string | null): number {
    return readState(convId).stopCount
  }

  /**
   * Whether a conversation's thread is in memory (loaded from the db or minted
   * this session), so its per-conversation reads aren't the draft's fallback.
   */
  function isLoadedFor(convId: string): boolean {
    return convStates.get(convId)?.hydrated === true
  }

  function isStreamingFor(convId: string | null): boolean {
    const s = readState(convId)
    return s.activeTerminalId !== null || s.streamingTurnTerminalId !== null
  }

  // Diagnostics context for long-task reports: sampled only when a report is
  // flushed, never per render.
  window.__kleronDiag?.registerProbe('chat', () => {
    let streaming = 0
    for (const s of convStates.values()) {
      if (s.activeTerminalId !== null || s.streamingTurnTerminalId !== null) streaming++
    }
    // Size of the focused thread and its draft, for attributing typing lag (WS25-18).
    const focused = convStates.get(keyFor(currentConversationId.value))
    return {
      streaming,
      loaded: convStates.size,
      messages: focused?.messages.length ?? 0,
      draftChars: focused?.draft.length ?? 0
    }
  })

  /**
   * Whether a cold DB hydrate is in flight for THIS conversation (WS20-3).
   * Focused-projection convention: keyed per conversation, never global, so a
   * background panel's load can't paint loading chrome on a foreground thread.
   * Always false for the draft thread and for already-hydrated conversations
   * (the hydrated short-circuit means the flag never turns on for them).
   */
  function isHydratingFor(convId: string | null): boolean {
    if (!convId) return false
    return convStates.get(convId)?.hydrating ?? false
  }

  function getChatSessionFor(convId: string | null): ChatSession {
    return readState(convId).chatSession
  }

  function getPermissionsFor(convId: string | null): PermissionRequest[] {
    return pendingPermissions.get(keyFor(convId)) ?? []
  }

  function getTasksFor(convId: string | null): AgentTask[] {
    return conversationTasks.get(keyFor(convId)) ?? []
  }

  function getWaitingTasksFor(convId: string | null): BackgroundTask[] {
    return readState(convId).backgroundWaitTasks
  }

  function setLastSubmittedPromptFor(convId: string | null, text: string): void {
    readState(convId).lastSubmittedPrompt = text
  }

  /**
   * Terminal id whose usage snapshot represents this conversation — the key the
   * HUD reads from the usage store. Prefers the conversation's live terminal so
   * a one-shot (non-stream) run is covered, and otherwise falls back to the
   * conversation's own stream terminal, which is where a persistent session's
   * snapshot lives between turns. Never consults the focus pointer: N chat
   * panels are mounted at once and each must report its OWN thread's usage.
   */
  function usageTerminalIdFor(convId: string | null): string | null {
    const s = readState(convId)
    if (s.activeTerminalId) return s.activeTerminalId
    if (s.streamingTurnTerminalId) return s.streamingTurnTerminalId
    return convId ? `${STREAM_PREFIX}${convId}` : null
  }

  // ── Panel-tab chrome status (WS17-5) ────────────────────────────────────
  //
  // A coarse per-conversation status for the panel tab and global attention
  // chrome. Keyed by conversation id — never the focused projection — so every
  // mounted panel tab reflects its own thread while N conversations run at once.
  // Priority order: a pending permission/question (needs the user *now*) outranks
  // active streaming, which outranks a turn parked on background work, which
  // outranks idle. These map to the four tab states: idle · streaming · waiting
  // on permission/question · waiting on the user.
  type ConversationChrome = 'permission' | 'streaming' | 'waiting' | 'idle'
  function tabStatusFor(convId: string | null): ConversationChrome {
    if (getPermissionsFor(convId).length > 0) return 'permission'
    if (isStreamingFor(convId)) return 'streaming'
    if (getWaitingTasksFor(convId).length > 0) return 'waiting'
    return 'idle'
  }

  /**
   * Conversation ids with a pending permission/question — threads that need the
   * user's input. Drives the global attention surface (AgentsPanel run cards /
   * header) so a background request can be found and focused even when its panel
   * isn't mounted. Excludes the ephemeral draft thread.
   */
  const conversationsNeedingInput = computed<string[]>(() => {
    const ids: string[] = []
    for (const [key, list] of pendingPermissions) {
      if (key !== DRAFT_KEY && list.length > 0) ids.push(key)
    }
    return ids
  })

  function addMessageTo(convId: string | null, msg: ChatMessage): void {
    // A new user turn retires the previous reply's suggestions — for THIS
    // thread only. (`addMessage` routes here, so both send paths are covered.)
    if (msg.role === 'user' && !_preserveSkillSuggestions) clearSkillSuggestions(convId)
    _preserveSkillSuggestions = false
    if (convId) ensureConvState(convId)
    const state = readState(convId)
    // Live content just landed — this in-memory state is now authoritative and
    // must not be replaced by a DB re-fetch when the conversation is
    // backgrounded and reopened.
    state.hydrated = true
    state.messages.push(msg)
    notifyScroll()
  }

  // ── Message queue (WS10-4) ───────────────────────────────────────────────
  //
  // The composer is always enabled. Submitting while a turn runs appends here
  // instead of being rejected. The store owns only the data; `useQueueDrain`
  // (installed once in App.vue) sends the next message for every conversation
  // whose turn has ended, whether or not a Chat panel shows it.

  function getQueueFor(convId: string | null): QueuedChatMessage[] {
    return readState(convId).messageQueue
  }

  function enqueueMessage(convId: string | null, msg: QueuedChatMessage): void {
    readState(convId).messageQueue.push(msg)
  }

  function isQueuePaused(convId: string | null): boolean {
    return readState(convId).queuePaused
  }

  /**
   * Claim the right to dispatch a queued message. Synchronous test-and-set:
   * returns false when another panel already holds the claim. Always pair with
   * `endQueueDispatch` in a `finally`.
   */
  function beginQueueDispatch(convId: string | null): boolean {
    const state = readState(convId)
    if (state.queueDispatching) return false
    state.queueDispatching = true
    return true
  }

  function endQueueDispatch(convId: string | null): void {
    readState(convId).queueDispatching = false
  }

  function setQueuePaused(convId: string | null, paused: boolean): void {
    readState(convId).queuePaused = paused
  }

  /**
   * Conversations ready to send their next queued message: something queued, no
   * turn running, not paused by a Stop, and no dispatch already claimed. Read
   * reactively by `useQueueDrain`, so a turn that ends in a hidden chat still
   * drains its queue.
   */
  function idleQueuedConversationIds(): string[] {
    const ids: string[] = []
    for (const [key, state] of convStates) {
      if (key === DRAFT_KEY || state.messageQueue.length === 0) continue
      if (state.queuePaused || state.queueDispatching) continue
      if (state.activeTerminalId !== null || state.streamingTurnTerminalId !== null) continue
      ids.push(key)
    }
    return ids
  }

  /**
   * Pop the next queued message (FIFO). Returns null when the queue is empty.
   *
   * Unwrapped with `toRaw`: an element read through the reactive queue comes
   * back as a Vue proxy, and its object-valued fields (`imageBlocks`, `parts`)
   * are then handed to `ipcRenderer.invoke`, whose structured clone rejects
   * proxies with "An object could not be cloned". The direct send path never
   * touches the store, which is why only queued messages with images failed.
   */
  function dequeueMessage(convId: string | null): QueuedChatMessage | null {
    const next = readState(convId).messageQueue.shift()
    return next ? toRaw(next) : null
  }

  /**
   * Remove a specific queued message and hand it back — the "push" path, where
   * the user promotes a message out of order to interrupt the running turn.
   * Unwrapped for the same reason as `dequeueMessage`.
   */
  function takeQueued(convId: string | null, id: string): QueuedChatMessage | null {
    const queue = readState(convId).messageQueue
    const idx = queue.findIndex((m) => m.id === id)
    const taken = idx === -1 ? undefined : queue.splice(idx, 1)[0]
    return taken ? toRaw(taken) : null
  }

  function removeQueued(convId: string | null, id: string): void {
    const queue = readState(convId).messageQueue
    const idx = queue.findIndex((m) => m.id === id)
    if (idx !== -1) queue.splice(idx, 1)
  }

  function clearQueue(convId: string | null): void {
    readState(convId).messageQueue = []
  }

  /**
   * Bumped by the command palette / shortcut to push the focused conversation's
   * next queued message. Dispatch itself needs composer context (agent kickoff,
   * spawned-panel binding), so the store only raises the request and Chat.vue
   * performs it — same shape as `scrollGeneration`.
   */
  const queuePushRequest = ref(0)

  /** Returns false when the focused conversation has nothing queued. */
  function requestQueuePush(): boolean {
    if (getQueueFor(_currentConvId.value).length === 0) return false
    queuePushRequest.value++
    return true
  }

  /** Append a task from a TaskCreate tool call (id derived from creation order). */
  function ingestTaskCreate(
    terminalId: string,
    task: { subject: string; activeForm?: string }
  ): void {
    const convKey = ownerKeyOf(terminalId)
    if (!convKey) return
    const list = conversationTasks.get(convKey) ?? []
    conversationTasks.set(convKey, [
      ...list,
      {
        id: String(list.length + 1),
        subject: task.subject,
        activeForm: task.activeForm,
        status: 'pending'
      }
    ])
  }

  /** Mutate a single task from a TaskUpdate tool call (matched by id). */
  function ingestTaskUpdate(
    terminalId: string,
    update: { taskId: string; status?: AgentTask['status']; subject?: string; activeForm?: string }
  ): void {
    const convKey = ownerKeyOf(terminalId)
    if (!convKey) return
    const list = conversationTasks.get(convKey)
    if (!list) return
    conversationTasks.set(
      convKey,
      list.map((t) =>
        t.id === update.taskId
          ? {
              ...t,
              status: update.status ?? t.status,
              subject: update.subject ?? t.subject,
              activeForm: update.activeForm ?? t.activeForm
            }
          : t
      )
    )
  }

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
  type PermissionMode = 'default' | 'auto' | 'plan'
  type ClaudeCliMode = 'plan' | 'acceptEdits' | 'default' | 'bypassPermissions'
  const CLI_MODE: Record<PermissionMode, ClaudeCliMode> = {
    default: 'default',
    auto: 'acceptEdits',
    plan: 'plan'
  }
  const permissionModes = reactive(new Map<string, PermissionMode>())

  /** Clamp a mode to `chat.allowAutoPermission` for the conversation's brand (WS24-9). */
  function boundPermissionMode(convKey: string, mode: PermissionMode): PermissionMode {
    const agent = agentConfigFor(convKey)
    return resolvePermissionMode(
      mode,
      settingsStore.get('chat.allowAutoPermission') !== false,
      agent ? adapterOf(agent)?.capabilities.permissionModes : undefined
    )
  }

  function getPermissionMode(convKey: string): PermissionMode {
    return boundPermissionMode(convKey, storedPermissionMode(convKey))
  }

  function storedPermissionMode(convKey: string): PermissionMode {
    const override = permissionModes.get(convKey)
    if (override) return override
    // HTTP-agentic brands have their own selector now, but must NOT inherit the
    // global sticky default the user set for another brand (e.g. flipping Claude
    // to Auto). Default them to 'default' (prompt) so writes stay gated until the
    // user opts into Auto on the Ollama composer itself.
    if (isHttpAgenticConv(convKey)) return 'default'
    // Otherwise fall back to the persisted default (chat.permissionMode) so the
    // mode the user last left the composer in survives restarts and seeds any
    // conversation without its own override.
    return settingsStore.get('chat.permissionMode') as PermissionMode
  }

  /** Push a conversation's permission mode to its live CLI session (no-op if none). */
  function syncPermissionMode(convKey: string): void {
    if (convKey === DRAFT_KEY) return
    // Codex/Cursor re-spawn a fresh process per turn (`multiTurn: 'resume-exec'`)
    // instead of keeping one alive — there is no live control channel to push a
    // mode change into, so the mode is store-only there (Codex prepends its plan
    // prompt at send time instead). Skip the IPC to avoid a no-op round-trip.
    // Claude and Antigravity are both `'stream-session'` (a persistent process
    // the mode change can reach immediately) and always sync. This used
    // to key off `nativeInteractionTools`, which meant "brand ships its own
    // AskUserQuestion-equivalent" — true for Claude, but Antigravity flipped
    // that to false (Step 1 of the orchestration plan, to unlock kleron_ask_user
    // over MCP) even though its `setPermissionMode()` is fully live, so that
    // check silently stopped reaching Antigravity too. `multiTurn` is what this
    // gate actually means.
    const convAgent = agentConfigFor(convKey)
    const adapter = convAgent ? adapterOf(convAgent) : undefined
    if (adapter && adapter.capabilities.multiTurn === 'resume-exec' && !isHttpAgenticConv(convKey))
      return
    const mode = CLI_MODE[getPermissionMode(convKey)]
    window.api.claudeStreamSetPermissionMode(convKey, mode).catch((error: unknown) => {
      notifyError({
        title: "Couldn't change the running agent's permission mode",
        description:
          'The session may still use its previous mode. Stop the turn and send again to apply it.',
        error
      })
    })
  }

  /** Read a specific conversation's permission mode (spawned panels address by convId). */
  function permissionModeFor(convId: string | null): PermissionMode {
    return getPermissionMode(keyFor(convId))
  }

  /** Set a specific conversation's permission mode (mirrors the focused setter). */
  function setPermissionModeFor(
    convId: string | null,
    requested: PermissionMode,
    opts: { sticky?: boolean } = {}
  ): void {
    const convKey = keyFor(convId)
    const mode = boundPermissionMode(convKey, requested)
    permissionModes.set(convKey, mode)
    // Persist as the sticky default so the choice survives app restarts. A
    // squad job's unattended mode is its own, not the user's new default.
    if (opts.sticky !== false) void settingsStore.set('chat.permissionMode', mode)
    syncPermissionMode(convKey)
    // Short-circuit: switching to Auto mid-turn should also clear any card
    // already on screen, not just future requests. Questions / plan exits still
    // need a human, so they stay queued.
    if (mode === 'auto') autoAllowPending(convKey)
  }

  /** Focused conversation's permission mode (writable view for the composer). */
  const focusedPermissionMode = computed<PermissionMode>({
    get: () => permissionModeFor(_currentConvId.value),
    set: (mode) => setPermissionModeFor(_currentConvId.value, mode)
  })

  /** Auto-allow a conversation's queued generic tool requests (Auto-mode drain). */
  function autoAllowPending(convKey: string): void {
    const list = pendingPermissions.get(convKey)
    if (!list) return
    for (const req of list) {
      if (req.toolName === 'AskUserQuestion' || req.toolName === 'ExitPlanMode') continue
      if (!autoAllowable(req)) continue
      // Auto-decisions land well inside the ack window, so they always deliver
      // in-band — nothing to resume.
      void respondToPermission(convKey, {
        requestId: req.requestId,
        behavior: 'allow',
        updatedInput: req.toolInput
      })
    }
  }

  // Cycle order for the keyboard-shortcut / command-palette mode toggle.
  const PERMISSION_MODE_CYCLE: PermissionMode[] = ['default', 'auto', 'plan']

  /**
   * Advance the focused conversation's permission mode to the next in the
   * cycle. Brand-aware: only cycles through the modes the selected agent's
   * adapter exposes (Codex skips 'default', offering Auto ⇄ Plan), minus Auto
   * when `chat.allowAutoPermission` is off.
   */
  function cyclePermissionMode(): PermissionMode {
    const adapter = selectedAgent.value ? adapterOf(selectedAgent.value) : undefined
    const allowed = adapter?.capabilities.permissionModes
    const convKey = keyFor(_currentConvId.value)
    const cycle = (
      allowed && allowed.length > 0
        ? PERMISSION_MODE_CYCLE.filter((m) => allowed.includes(m))
        : PERMISSION_MODE_CYCLE
    ).filter((m) => boundPermissionMode(convKey, m) === m)
    const i = cycle.indexOf(focusedPermissionMode.value)
    const next = cycle[(i + 1) % cycle.length]
    focusedPermissionMode.value = next
    return next
  }

  // ── Effort cycle (keyboard / palette) ────────────────────────────────────
  // Richest → leanest ring, filtered per the selected agent exactly like the
  // effort picker (AgentSelectorBar): max/ultracode stay Claude-only and 'none'
  // only appears when an agent lists it in `validEfforts`.
  const EFFORT_CYCLE: (EffortLevel | null)[] = [
    null,
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
    'ultracode',
    'none'
  ]
  const EFFORT_LABELS: Record<string, string> = {
    '': 'Default',
    none: 'None',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'XHigh',
    max: 'Max',
    ultracode: 'Ultracode'
  }

  function effortCycleFor(agent: AgentConfig | null): (EffortLevel | null)[] {
    if (settingsStore.get('chat.showEffortPicker') === false) return []
    const options = effortOptionsFor(agent)
    return EFFORT_CYCLE.filter((e) => options.includes(e))
  }

  /**
   * Efforts the composer offers for `agent`: its brand's levels at or below
   * `chat.effortCeiling`, plus Default (null) only while the ceiling is
   * unlimited — under a ceiling, Default would hand the level to the CLI (WS24-9).
   */
  function effortOptionsFor(agent: AgentConfig | null): (EffortLevel | null)[] {
    const levels = brandEfforts(agent)
    if (levels.length === 0) return []
    const ceiling = settingsStore.get('chat.effortCeiling') as ChatEffortCeiling
    const bounded = levels.filter((e) => withinCeiling(e, ceiling))
    return ceiling === 'unlimited' ? [null, ...bounded] : bounded
  }

  /** Whether the focused conversation's agent exposes adjustable reasoning effort. */
  const canCycleEffort = computed(() => effortCycleFor(selectedAgent.value).length > 0)

  /**
   * Step the focused conversation's effort (+1 richer, -1 leaner), brand-filtered.
   * Returns the new effort + display label, or null when the selected agent has
   * no adjustable effort (the caller surfaces that).
   */
  function cycleEffort(step: 1 | -1): { effort: EffortLevel | null; label: string } | null {
    const cycle = effortCycleFor(selectedAgent.value)
    if (cycle.length === 0) return null
    const i = cycle.indexOf(selectedEffort.value)
    const base = i === -1 ? 0 : i
    const next = cycle[(base + step + cycle.length) % cycle.length]
    selectedEffort.value = next
    return { effort: next, label: EFFORT_LABELS[next ?? ''] ?? 'Default' }
  }

  /** Flip the focused conversation's FAFO toggle. Returns the new value. */
  function toggleFafo(): boolean {
    if (!fafoAllowed.value) return false
    const next = !fafoMode.value
    fafoMode.value = next
    return next
  }

  /** Flip the focused conversation's Fresh toggle. Returns the new value. */
  function toggleFresh(): boolean {
    const next = !freshMode.value
    freshMode.value = next
    return next
  }

  // ── Agent picker (keyboard) ──────────────────────────────────────────────
  // A shortcut can't reach into a specific AgentSelectorBar's popover, so it
  // bumps this nonce carrying the target composer key; the bar whose thread
  // matches opens its own keyboard-navigable picker. Targets the focused chat.
  const agentPickerRequest = ref<{ key: string | null; nonce: number }>({ key: null, nonce: 0 })
  function requestAgentPicker(convId: string | null): void {
    agentPickerRequest.value = { key: convId, nonce: agentPickerRequest.value.nonce + 1 }
  }

  /**
   * First pending generic gated-tool request for the focused conversation.
   * AskUserQuestion / ExitPlanMode are excluded — they need the richer card
   * (answers / plan review), not a blanket allow/deny.
   */
  function firstFocusedGatedRequest(): PermissionRequest | undefined {
    return focusedPermissions.value.find(
      (r) => r.toolName !== 'AskUserQuestion' && r.toolName !== 'ExitPlanMode'
    )
  }

  /** Allow the focused conversation's first pending gated tool. Returns its name, or null. */
  function allowFocusedPermission(): string | null {
    const req = firstFocusedGatedRequest()
    if (!req || req.policyDenied) return null
    allowPermission(keyFor(_currentConvId.value), req.requestId)
    return req.toolName
  }

  /** Deny the focused conversation's first pending gated tool. Returns its name, or null. */
  function denyFocusedPermission(): string | null {
    const req = firstFocusedGatedRequest()
    if (!req) return null
    denyPermission(keyFor(_currentConvId.value), req.requestId)
    return req.toolName
  }

  /** "Always allow": switch the focused thread to Auto, which also drains queued cards. */
  function allowFocusedAlways(): void {
    focusedPermissionMode.value = 'auto'
  }

  /** The brand driving a conversation, from its most recent branded message. */
  function conversationBrand(convKey: string): AgentBrand | undefined {
    const state = convStates.get(convKey)
    if (!state) return undefined
    for (let i = state.messages.length - 1; i >= 0; i--) {
      const b = state.messages[i].brand
      if (b) return b
    }
    return undefined
  }

  /**
   * True when a conversation runs on the in-process HTTP-agentic loop
   * (Ollama/OpenRouter/Kimi). These brands expose no permission-mode selector, so
   * Auto isn't a state the user can see or control for them — callers use this to
   * avoid silently auto-approving and to remember "always allow" per-tool instead.
   */
  function isHttpAgenticConv(convKey: string): boolean {
    const b = conversationBrand(convKey)
    if (b) return HTTP_AGENTIC_BRANDS.has(b)
    // No branded message yet (fresh draft / not yet sent): fall back to this
    // conversation's composer agent, not the focused one — a background thread
    // that hasn't spoken still has its own selection.
    return isHttpAgenticBrand(agentConfigFor(convKey)?.brand)
  }

  /**
   * Whether Auto / always-allow may answer a request without the card. Never a
   * policy-denied one, and never an option list with no allow_once to echo.
   */
  function autoAllowable(req: PermissionRequest): boolean {
    if (req.policyDenied) return false
    return !req.options || !!defaultOptionId(req.options, 'allow')
  }

  /** Record an agent-side model/mode change against its conversation. */
  function ingestAgentConfig(terminalId: string, config: AgentConfigReport): void {
    const convKey = ownerKeyOf(terminalId)
    if (!convKey) return
    const state = ensureConvState(convKey)
    state.agentReportedConfig = { ...state.agentReportedConfig, ...config }
  }

  function agentReportedConfigFor(convId: string | null): AgentConfigReport | null {
    return readState(convId).agentReportedConfig
  }

  /** Route an incoming permission request to its owning conversation's queue. */
  function ingestPermissionRequest(terminalId: string, req: PermissionRequest): void {
    const convKey = ownerKeyOf(terminalId)
    if (!convKey) return
    // Tiered gating. Questions and plan exits always need a human, so they
    // surface as cards regardless of mode. Other gated tools are silently
    // allowed when the thread is in Auto mode OR the specific tool was marked
    // "always allow" (agents.mcp.alwaysAllow) on a prior prompt.
    const interactive = req.toolName === 'AskUserQuestion' || req.toolName === 'ExitPlanMode'
    const needsCard = interactive || !autoAllowable(req)
    const alwaysAllowed =
      !needsCard && (settingsStore.get('agents.mcp.alwaysAllow') as string[]).includes(req.toolName)
    // Auto silently allows generic gated tools. HTTP-agentic brands are safe here
    // because getPermissionMode never hands them an INHERITED Auto — only one the
    // user explicitly chose on the Ollama composer's own selector.
    if (!needsCard && (alwaysAllowed || getPermissionMode(convKey) === 'auto')) {
      // Not queued yet, so respondToPermission can't look up its options.
      const optionId = defaultOptionId(req.options, 'allow')
      void respondToPermission(convKey, {
        requestId: req.requestId,
        behavior: 'allow',
        updatedInput: req.toolInput,
        ...(optionId && { optionId })
      })
      return
    }
    const list = pendingPermissions.get(convKey) ?? []
    if (list.some((r) => r.requestId === req.requestId)) return // de-dupe
    // Claude's native AskUserQuestion / ExitPlanMode path does not go through
    // the MCP broker. Cap interactive cards at one live card so a parallel
    // batch cannot stack questionnaires the way Grok/Cursor did via MCP.
    // Generic gated tools (writes, etc.) may still queue — that's the CLI's
    // existing permission UX.
    if (
      interactive &&
      list.some((r) => r.toolName === 'AskUserQuestion' || r.toolName === 'ExitPlanMode')
    ) {
      void respondToPermission(convKey, {
        requestId: req.requestId,
        behavior: 'deny',
        message: INTERACTION_BUSY_MESSAGE
      })
      return
    }
    pendingPermissions.set(convKey, [...list, { ...req, receivedAt: Date.now() }])
    notifyChatEvent(convKey, { type: 'attention', toolName: req.toolName })
  }

  /**
   * Hand a chat event to main's notifications layer (spec-notifications §3.2),
   * which decides whether it shows. Reads the owning conversation, never the
   * focused one. A draft has no row for a click to open, so it stays quiet.
   */
  function notifyChatEvent(convKey: string, event: ChatNotificationEvent): void {
    if (convKey === DRAFT_KEY) return
    const agent = agentConfigFor(convKey)
    const brandLabel = agent?.brand ? agentBrandLabel(agent.brand) : 'Agent'
    window.api.notify(
      chatNotifyRequest(event, {
        conversationId: convKey,
        chatTitle: summaryOf(convKey)?.title || 'Untitled chat',
        agentName: agent?.label ?? brandLabel,
        brandLabel,
        projectName: useAppStore().currentProject?.name ?? null
      })
    )
  }

  /** A turn finished for real: a streaming bubble is still open to complete. */
  function notifyTurnComplete(terminalId: string): void {
    const found = findStreamingMessage(terminalId)
    if (found) notifyChatEvent(found.convKey, { type: 'turnComplete' })
  }

  // Dev fixture (WS28-3): queue a synthetic option-list card on the focused
  // thread, e.g. `__kleronPermissionFixture()` or `__kleronPermissionFixture('policy')`.
  // The chosen optionId shows in main's `[ipc] respondToPermission reached` log.
  if (import.meta.env.DEV) {
    ;(window as unknown as Record<string, unknown>).__kleronPermissionFixture = (
      variant: 'options' | 'always-only' | 'policy' = 'options'
    ): void => {
      const convKey = keyFor(_currentConvId.value)
      const req: PermissionRequest = {
        requestId: `fixture-${Date.now()}`,
        toolName: 'shell',
        toolInput: { command: 'rm -rf build' },
        description: 'Synthetic ACP permission request',
        options:
          variant === 'always-only'
            ? [
                { optionId: 'fx-allow-always', name: 'Always allow', kind: 'allow_always' },
                { optionId: 'fx-reject-always', name: 'Never allow', kind: 'reject_always' }
              ]
            : [
                { optionId: 'fx-allow-once', name: 'Allow once', kind: 'allow_once' },
                { optionId: 'fx-allow-always', name: 'Always allow', kind: 'allow_always' },
                { optionId: 'fx-reject-once', name: 'Reject', kind: 'reject_once' }
              ],
        ...(variant === 'policy' && { policyDenied: { reason: 'Blocked by command policy.' } })
      }
      pendingPermissions.set(convKey, [...(pendingPermissions.get(convKey) ?? []), req])
    }
  }

  /** Persist a tool name to the always-allow list (silent-approve on future prompts). */
  function addAlwaysAllowTool(toolName: string): void {
    const list = (settingsStore.get('agents.mcp.alwaysAllow') as string[]) ?? []
    if (list.includes(toolName)) return
    void settingsStore.set('agents.mcp.alwaysAllow', [...list, toolName])
  }

  /** Clear the always-allow list (every gated tool prompts again). Returns the cleared count. */
  function clearAlwaysAllowTools(): number {
    const count = ((settingsStore.get('agents.mcp.alwaysAllow') as string[]) ?? []).length
    if (count) void settingsStore.set('agents.mcp.alwaysAllow', [])
    return count
  }

  /** Remove a resolved/cancelled request from a conversation's queue. */
  function dropPermission(convKey: string, requestId: string): void {
    const list = pendingPermissions.get(convKey)
    if (!list) return
    const next = list.filter((r) => r.requestId !== requestId)
    if (next.length) pendingPermissions.set(convKey, next)
    else pendingPermissions.delete(convKey)
  }

  /** Discard all pending requests for a conversation (e.g. on interrupt/stop). */
  function clearPermissions(convKey: string): void {
    pendingPermissions.delete(convKey)
  }

  /**
   * Answer a pending permission request and write the decision to the CLI.
   * `convKey` is the conversation id (which is also the stream conversationId).
   *
   * Resolves true when the decision could NOT be delivered in-band — the
   * agent's MCP client abandons a tool call after 60s, so any card the user
   * sat with for longer answers into a dead request. The caller must then
   * replay the decision as a user turn (see ChatPermissionPrompt's `resume`).
   */
  async function respondToPermission(
    convKey: string,
    decision: PermissionDecision
  ): Promise<boolean> {
    return (await deliverPermission(convKey, decision)) === 'resume'
  }

  /**
   * `respondToPermission`, reporting how the decision landed. The card only
   * needs `resume`; the Hub's inbox (H36) answers away from the thread, so it
   * reports `lost` too.
   */
  async function deliverPermission(
    convKey: string,
    decision: PermissionDecision
  ): Promise<PermissionDelivery> {
    const req = pendingPermissions.get(convKey)?.find((r) => r.requestId === decision.requestId)
    // Kleron's policy already refused this one; no path may turn it into an allow.
    if (req?.policyDenied && decision.behavior === 'allow') {
      decision = {
        requestId: decision.requestId,
        behavior: 'deny',
        message: req.policyDenied.reason
      }
    }
    // Option-list agents expect an optionId back. Decisions made off the card
    // (Auto, shortcuts, legacy allow/deny) pick the matching once-option.
    if (req?.options && !decision.optionId) {
      const optionId = defaultOptionId(req.options, decision.behavior)
      if (optionId) decision = { ...decision, optionId }
    }
    dropPermission(convKey, decision.requestId)
    if (convKey === DRAFT_KEY) return 'delivered' // no live session backs the draft thread
    // Strip any Vue reactive Proxies from updatedInput before IPC serialization.
    // Reactive Proxies stored in a reactive Map are lazily wrapped — spreading
    // them produces nested Proxies that fail Electron's structured-clone step.
    const safeDecision = decision.updatedInput
      ? { ...decision, updatedInput: JSON.parse(JSON.stringify(toRaw(decision.updatedInput))) }
      : decision
    try {
      const result = await window.api.claudeStreamRespondToPermission(convKey, safeDecision)
      if (result?.needsResume) return 'resume'
      return result?.delivered === false ? 'lost' : 'delivered'
    } catch (err) {
      console.error('[chat] respondToPermission IPC error:', err, { convKey, decision })
      return 'lost'
    }
  }

  /** Allow or deny a gated tool off its card (the Hub's inbox, H36). */
  function decidePermission(
    convKey: string,
    requestId: string,
    allow: boolean
  ): Promise<PermissionDelivery> {
    const req = pendingPermissions.get(convKey)?.find((r) => r.requestId === requestId)
    return deliverPermission(
      convKey,
      allow
        ? { requestId, behavior: 'allow', updatedInput: req?.toolInput ?? {} }
        : { requestId, behavior: 'deny' }
    )
  }

  /**
   * True when a live card's tool call has already been released, so a decision
   * on it will have to be replayed as a user turn. Always false for Claude's
   * native control-protocol cards, which have no such timeout.
   */
  async function isInteractionDetached(requestId: string): Promise<boolean> {
    try {
      return await window.api.kleronMcpIsInteractionDetached(requestId)
    } catch {
      return false
    }
  }

  /** Allow a gated tool to run with its original (or overridden) input. */
  function allowPermission(
    convKey: string,
    requestId: string,
    updatedInput?: Record<string, unknown>
  ): Promise<boolean> {
    const req = pendingPermissions.get(convKey)?.find((r) => r.requestId === requestId)
    return respondToPermission(convKey, {
      requestId,
      behavior: 'allow',
      updatedInput: updatedInput ?? req?.toolInput ?? {}
    })
  }

  /** Deny a gated tool, optionally with feedback shown to the agent. */
  function denyPermission(convKey: string, requestId: string, message?: string): Promise<boolean> {
    return respondToPermission(convKey, { requestId, behavior: 'deny', message })
  }

  /** Answer an option-list request with one of its agent-supplied options. */
  function choosePermissionOption(
    convKey: string,
    requestId: string,
    optionId: string
  ): Promise<boolean> {
    const req = pendingPermissions.get(convKey)?.find((r) => r.requestId === requestId)
    const option = req?.options?.find((o) => o.optionId === optionId)
    if (!req || !option) return Promise.resolve(false)
    const behavior = optionBehavior(option.kind)
    return respondToPermission(convKey, {
      requestId,
      behavior,
      optionId,
      ...(behavior === 'allow' && { updatedInput: req.toolInput })
    })
  }

  /**
   * Answer an AskUserQuestion request. The CLI reads the user's selection from
   * the tool input's `answers` map (question text → chosen label); `annotations`
   * carries optional free-text notes per question. We merge them onto the
   * original input and allow the tool to run.
   */
  function answerQuestions(
    convKey: string,
    requestId: string,
    answers: Record<string, string>,
    annotations?: Record<string, { notes?: string }>
  ): Promise<boolean> {
    const req = pendingPermissions.get(convKey)?.find((r) => r.requestId === requestId)
    if (!req) return Promise.resolve(false)
    return allowPermission(convKey, requestId, {
      ...req.toolInput,
      answers,
      ...(annotations && { annotations })
    })
  }

  /** Locate the streaming agent message for a terminal across all conversations. */
  function findStreamingMessage(
    terminalId: string
  ): { state: ConversationState; msg: ChatMessage; convKey: string } | null {
    const tryKey = (
      key: string
    ): { state: ConversationState; msg: ChatMessage; convKey: string } | null => {
      const state = convStates.get(key)
      if (!state) return null
      const msg = state.messages.find((m) => m.terminalId === terminalId && m.streaming)
      return msg ? { state, msg, convKey: key } : null
    }
    const owner = ownerKeyOf(terminalId)
    if (owner) {
      const hit = tryKey(owner)
      if (hit) return hit
    }
    // Fallback scan — covers any terminal whose owner wasn't recorded.
    for (const [key, state] of convStates) {
      const msg = state.messages.find((m) => m.terminalId === terminalId && m.streaming)
      if (msg) return { state, msg, convKey: key }
    }
    return null
  }

  function addMessage(message: ChatMessage): void {
    addMessageTo(_currentConvId.value, message)
  }

  /**
   * Create a new agent message linked to a terminal tab and mark it as streaming.
   * The message is routed to the conversation that OWNS the terminal: stream
   * terminals derive their owner from `stream:{convId}`; one-shot/ollama
   * terminals are owned by the focused conversation at kickoff time (and the
   * mapping is recorded so later events route correctly regardless of focus).
   * Returns the message ID.
   */
  function startAgentMessage(
    terminalId: string,
    agentLabel: string,
    agentIcon?: string,
    model = '',
    brand?: AgentBrand
  ): string {
    const streamTerminal = isStreamTerminal(terminalId)
    const convKey = streamTerminal
      ? terminalId.slice(STREAM_PREFIX.length)
      : keyFor(_currentConvId.value)
    terminalOwner.set(terminalId, convKey)
    // Record the conversation's current agent + model so the Agents panel can
    // surface a run for every brand and segment runs by model (see agentRuns).
    if (convKey !== DRAFT_KEY) {
      agentActivity.set(convKey, { agentLabel, agentIcon, brand, model })
    }
    const state = ensureConvState(convKey)
    // A streamed turn is authoritative in memory; keep a later hydrate from
    // clobbering it with the DB copy (which may lag the in-flight stream).
    state.hydrated = true
    // A new turn is starting — any prior "waiting on background tasks" state is
    // now stale (the CLI resumed, or the user sent a fresh prompt).
    if (state.backgroundWaitTasks.length) state.backgroundWaitTasks = []

    const id = crypto.randomUUID()
    const message: ChatMessage = {
      id,
      role: 'agent',
      content: '',
      timestamp: new Date().toISOString(),
      terminalId,
      agentLabel,
      agentIcon,
      brand,
      parts: [],
      streaming: true
    }
    state.messages.push(message)
    if (streamTerminal) {
      state.streamingTurnTerminalId = terminalId
      // A stream session reuses one terminal id across turns. Starting a new
      // turn supersedes any soft stop on it: when the send lands while the
      // interrupted turn is still unwinding, the session (Antigravity) queues
      // the new turn behind it and suppresses the old turn:end — the only
      // thing that would otherwise clear this flag — so the new turn's output
      // would be discarded as the old turn's tail.
      if (state.softStopTerminal === terminalId) state.softStopTerminal = null
    } else {
      state.activeTerminalId = terminalId
    }
    notifyScroll()
    return id
  }

  /**
   * Record that the given terminal's turn is parked on background tasks. Called
   * on `turn:waiting` after the streaming bubble is closed; surfaces the
   * "waiting on N tasks" chip until the CLI auto-resumes (next turn) or the
   * session ends.
   */
  function setBackgroundWaiting(terminalId: string, tasks: BackgroundTask[]): void {
    const key = ownerKeyOf(terminalId)
    if (!key) return
    ensureConvState(key).backgroundWaitTasks = tasks
  }

  /**
   * Ensure a streaming agent bubble exists for a turn that began *without* a
   * user send — i.e. the CLI auto-resumed the conversation after a background
   * task completed. User-initiated turns already created their bubble via
   * `startAgentMessage`, so this is a no-op for them. Without this, a resumed
   * turn's assistant content would hit `appendPart` with no streaming message
   * and be dropped ("agent responds once then goes silent").
   */
  function ensureResumeMessage(
    terminalId: string,
    hint?: { agentLabel?: string; model?: string }
  ): void {
    if (!isStreamTerminal(terminalId)) return
    // Executor sessions are not chat conversations — never open a bubble.
    if (isExecutorStreamTerminalId(terminalId)) return
    if (findStreamingMessage(terminalId)) return
    const convKey = ownerKeyOf(terminalId)
    if (!convKey || convKey === DRAFT_KEY || isExecutorSessionId(convKey)) return
    const activity = agentActivity.get(convKey)
    // A placeholder names no model, so it must not replace the conversation's.
    const reported = displayableModel(hint?.model)
    const model = reported ?? activity?.model ?? ''
    // The event's own label counts only when it names more than a bare brand
    // (Claude's is the literal 'claude').
    const eventLabel = isBareBrandName(hint?.agentLabel) ? undefined : hint?.agentLabel
    // The label names the model that replied. When one was reported but the
    // catalogue does not know it, never inherit the conversation's last label (it
    // names the previous turn's model): use the event's own label (a non-Claude
    // session sends its agent's label), else the reported id. With no reported
    // model (empty or a placeholder) that last label is the best name there is.
    const label = reported
      ? (modelLabel(reported, activity?.brand) ??
        eventLabel ??
        shortModelLabel(reported) ??
        'Agent')
      : (activity?.agentLabel ?? eventLabel ?? 'Agent')
    startAgentMessage(terminalId, label, activity?.agentIcon, model, activity?.brand)
  }

  /**
   * A turn's own `turn:start` reports the model that actually replied. Relabel
   * the open bubble only when that names a different model than the label shows
   * (a fallback model), so a normal turn never flips.
   */
  function relabelStreamingMessage(terminalId: string, model: string | undefined): void {
    const found = findStreamingMessage(terminalId)
    if (!found) return
    const label = modelLabel(model, found.msg.brand)
    if (label && label !== found.msg.agentLabel) found.msg.agentLabel = label
  }

  /**
   * Route an incoming StreamEvent to the chat store. Used for both live stream
   * events (via stdoutParser) and historical replay after page reloads.
   */
  function ingestStreamEvent(event: StreamEvent): void {
    const terminalId = event.agentId
    if (isStreamTerminal(terminalId)) {
      const convId = terminalId.slice(STREAM_PREFIX.length)
      if (closedSpaceConvIds.has(convId)) return
    }

    // During history replay (D2 retry), suppress content events so replayed
    // turns don't appear in the chat UI. Lifecycle events still flow through
    // for session-ID capture and turn-completion detection.
    if (isReplayingHistory.value && terminalId === replayTerminalId.value) {
      if (event.type === 'agent:started' || event.type === 'turn:start') {
        if (event.sessionId) setClaudeSessionId(event.sessionId, terminalId)
      }
      return
    }

    switch (event.type) {
      case 'agent:started':
      case 'turn:start':
        if (event.sessionId) setClaudeSessionId(event.sessionId, terminalId)
        // A turn that starts with no live streaming bubble is an unsolicited
        // auto-resume (the CLI woke after a background task completed) or a
        // replayed turn after a page reload. Recreate the bubble so the resumed
        // content has somewhere to render; no-op for user-initiated turns that
        // already opened one.
        if (event.type === 'turn:start') {
          ensureResumeMessage(terminalId, { agentLabel: event.agentLabel, model: event.model })
          relabelStreamingMessage(terminalId, event.model)
        }
        break
      case 'agent:reasoning':
        appendPart(terminalId, { type: 'text', text: event.content ?? event.message })
        break
      case 'agent:thinking':
        appendPart(terminalId, { type: 'thinking', text: event.content ?? event.message })
        break
      case 'agent:tool-use':
      case 'agent:file-edit':
      case 'agent:shell-cmd': {
        const input = event.toolInput as Record<string, unknown> | undefined
        // The task-tracking tools (TaskCreate / TaskUpdate, plus read-only Task*
        // queries) drive the live checklist above the composer rather than inline
        // chips. Ingest the state-changing ones and suppress every Task* chip.
        // Bare `Task` is Claude's subagent tool (older CLIs name it that rather
        // than `Agent`) — it keeps its chip so the subagent card has an anchor.
        if (event.toolName?.startsWith('Task') && event.toolName !== 'Task') {
          if (event.toolName === 'TaskCreate') {
            ingestTaskCreate(terminalId, {
              subject: String(input?.subject ?? ''),
              activeForm: input?.activeForm as string | undefined
            })
          } else if (event.toolName === 'TaskUpdate') {
            ingestTaskUpdate(terminalId, {
              taskId: String(input?.taskId ?? ''),
              status: input?.status as 'pending' | 'in_progress' | 'completed' | undefined,
              subject: input?.subject as string | undefined,
              activeForm: input?.activeForm as string | undefined
            })
          }
          break
        }
        const filePath =
          event.type === 'agent:file-edit' && input
            ? ((input.file_path ?? input.path ?? input.filePath ?? input.file) as
                string | undefined)
            : undefined
        appendPart(terminalId, {
          type: 'tool-use',
          toolName: event.toolName ?? 'unknown',
          callId: event.callId,
          summary: event.message,
          ...(filePath && { filePath }),
          ...(input && { toolInput: input })
        })
        break
      }
      case 'agent:tool-result':
        appendPart(terminalId, {
          type: 'tool-result',
          callId: event.callId,
          content: event.content ?? event.message,
          isError: event.isError,
          ...(event.exitCode != null && { exitCode: event.exitCode }),
          ...(event.truncated && { truncated: true })
        })
        break
      case 'agent:artifact':
        if (event.artifact) {
          appendPart(terminalId, {
            type: 'artifact',
            artifactId: event.artifact.id,
            artifactType: event.artifact.type,
            title: event.artifact.title,
            version: event.artifact.version
          })
        }
        break
      case 'agent:screenshot':
        if (event.screenshot) {
          appendPart(terminalId, {
            type: 'image',
            dataUri: event.screenshot.dataUri,
            mediaType: event.screenshot.mediaType,
            ...(event.screenshot.caption ? { caption: event.screenshot.caption } : {})
          })
        }
        break
      case 'agent:complete':
        // Notify before completing: completion is what clears the bubble that
        // tells a real finish from an agent:complete trailing a turn:end.
        notifyTurnComplete(terminalId)
        completeAgentMessage(terminalId, true, 'completed')
        break
      case 'agent:error': {
        if (event.message) {
          appendPart(terminalId, { type: 'error', text: event.message })
        }
        const owner = ownerKeyOf(terminalId)
        if (owner) notifyChatEvent(owner, { type: 'turnError', message: event.message })
        completeAgentMessage(terminalId, true, 'error')
        break
      }
      case 'agent:warning':
        // Same card as an error, but the turn is still live — don't complete it.
        appendPart(terminalId, { type: 'error', text: event.message })
        break
      case 'turn:end':
        notifyTurnComplete(terminalId)
        completeAgentMessage(terminalId, false)
        break
      case 'turn:waiting':
        completeAgentMessage(terminalId, false)
        setBackgroundWaiting(terminalId, event.pendingTasks ?? [])
        break
    }
  }

  /**
   * A renderer that reloaded mid-turn (Vite page reload) has no streaming
   * bubble, so the transport gate drops every content event until turn:end,
   * which then finds nothing to persist. Main journals the in-flight turn
   * (TurnJournal); feed it through the same ingestion switch as the live stream.
   * The first journaled event is always turn:start, which recreates the bubble
   * and terminal ownership, so no state is set by hand here.
   */
  async function replayActiveTurn(conversationId: string): Promise<void> {
    const snapshot = await window.api.claudeStreamGetActiveTurn(conversationId).catch(() => null)
    if (!snapshot) return
    // A turn that started in *this* renderer already has its bubble; replaying
    // would duplicate parts. (startAgentMessage marks the conv hydrated, so this
    // path is normally unreachable for such turns — the check is belt-and-braces.)
    if (findStreamingMessage(snapshot.terminalId)) return
    for (const event of snapshot.events) ingestStreamEvent(event)
    persistentStreamConvIds.add(conversationId)
  }

  // ── Batched streaming ingestion (WS20-5) ─────────────────────────────────
  //
  // Streaming deltas arrive per token. Rather than mutate reactive state and
  // rebuild `msg.content` on every delta (a full reactivity flush per token),
  // buffer incoming parts per terminal and apply them to reactive state once
  // per animation frame — one flush per frame instead of per token, with a
  // single `notifyScroll`. `buildFlatContent` no longer runs per delta; it runs
  // once at turn completion (it backs persistence + the no-parts fallback, not
  // live rendering, which is driven off the reactive `msg.parts`).
  const pendingParts = new Map<string, ChatMessagePart[]>()
  let flushRafId: number | null = null

  function scheduleStreamingFlush(): void {
    if (flushRafId !== null) return
    flushRafId = requestAnimationFrame(() => {
      flushRafId = null
      // WS20-1 perf harness: per-frame flush cost. Noop unless enabled in dev.
      const endPerf = perfSpan('chat:flushStreaming')
      try {
        for (const terminalId of [...pendingParts.keys()]) applyBufferedParts(terminalId)
      } finally {
        endPerf()
      }
    })
  }

  /**
   * Drain a terminal's buffered parts into its streaming message's reactive
   * `parts`, coalescing consecutive text/thinking deltas, and nudge scroll once
   * if the owning conversation is focused. Also called synchronously by
   * `completeAgentMessage` so a turn never finalizes with parts still buffered.
   */
  function applyBufferedParts(terminalId: string): void {
    const buffered = pendingParts.get(terminalId)
    pendingParts.delete(terminalId)
    if (!buffered || buffered.length === 0) return

    const found = findStreamingMessage(terminalId)
    if (!found) {
      console.warn(
        `[chat] appendPart dropped — no streaming message for terminal ${terminalId}`,
        buffered.map((p) => p.type).join(', ')
      )
      return
    }
    const { state, msg, convKey } = found
    // Soft-stopped turn — remaining output is discarded until turn:end arrives.
    if (state.softStopTerminal === terminalId) return

    if (!msg.parts) msg.parts = []
    for (const part of buffered) {
      // Merge consecutive text or thinking blocks so streaming deltas coalesce.
      if (part.type === 'text' || part.type === 'thinking') {
        const last = msg.parts[msg.parts.length - 1]
        if (last?.type === part.type) {
          last.text += part.text
          continue
        }
      }
      msg.parts.push(part)
    }
    if (convKey === keyFor(_currentConvId.value)) notifyScroll()
  }

  /** Append a part to the agent message linked to the given terminal. */
  function appendPart(terminalId: string, part: ChatMessagePart): void {
    // WS20-1 perf harness: per-delta buffering cost. Noop unless enabled in dev.
    const endPerf = perfSpan('chat:appendPart')
    try {
      let buf = pendingParts.get(terminalId)
      if (!buf) {
        buf = []
        pendingParts.set(terminalId, buf)
      }
      buf.push(part)
      scheduleStreamingFlush()
    } finally {
      endPerf()
    }
  }

  /**
   * WS20-10 — drop a completed message out of the reactive graph. A finished
   * bubble never mutates in place again (all completion-time injections — plan
   * card, diff card, MCQ/binary-choice — have already run, and later edits
   * replace the whole array entry), so we swap its live reactive proxy for a
   * `markRaw`ed raw copy. Vue then stops deep-tracking every part/field of every
   * historical message, which is the bulk of the reactive graph. Matched by id
   * because the caller holds the proxy while the array holds the same target.
   */
  function freezeCompletedMessage(state: ConversationState, msg: ChatMessage): void {
    const idx = state.messages.findIndex((m) => m.id === msg.id)
    if (idx === -1) return
    state.messages[idx] = markRaw(toRaw(msg))
  }

  /**
   * Mark the streaming message for the given terminal as complete.
   *
   * @param sessionEnd — true when the entire stream session is over
   *   (agent:complete / agent:error / process exit). false for turn:end
   *   within a persistent stream-session, where the process stays alive.
   *   Defaults to true for backwards-compat with one-shot terminals.
   */
  function completeAgentMessage(
    terminalId: string,
    sessionEnd = true,
    endReason?: SessionEndReason,
    planDecision?: 'approved' | 'rejected'
  ): void {
    // Drain any parts still buffered for this terminal so the finalized bubble
    // includes them (and, on a permission split, the fresh bubble doesn't
    // inherit the previous turn's tail). No-op when nothing is buffered.
    applyBufferedParts(terminalId)

    const found = findStreamingMessage(terminalId)
    const streamTerminal = isStreamTerminal(terminalId)

    if (found) {
      const { state, msg, convKey } = found
      msg.streaming = false
      // Live rendering ran off `parts`; build the flat content once now for
      // persistence, the no-parts fallback, copy, and diff/plan enhancement.
      if (msg.parts?.length) msg.content = buildFlatContent(msg.parts)
      if (!msg.parts?.length) {
        msg.content = NO_OUTPUT_PLACEHOLDER
      } else {
        const planHandledLive = (pendingPermissions.get(convKey) ?? []).some(
          (r) => r.toolName === 'ExitPlanMode'
        )
        injectPlanPart(msg, planHandledLive, planDecision)
        // Text-heuristic interactivity (MCQ / binary choice) is for brands with
        // no structured question channel. HTTP-agentic brands have kleron_ask_user,
        // so skip the scraping to avoid false positives on ordinary lists.
        if (!(msg.brand && HTTP_AGENTIC_BRANDS.has(msg.brand))) {
          injectMCQPart(msg)
          injectBinaryChoicePart(msg)
        }
        if (
          !msg.content &&
          msg.parts.some((p) => p.type === 'tool-use' || p.type === 'tool-result')
        ) {
          msg.content = TOOL_CALLS_ONLY_PLACEHOLDER
        }
      }
      const isForeground = convKey === keyFor(_currentConvId.value)
      // Mined per owning conversation — the reply belongs to that thread's
      // composer whether or not it happens to be the focused one right now.
      updateSkillSuggestions(convKey, msg)

      // Persist only to a real conversation row — the draft has no SQLite id yet.
      const realConvId = convKey !== DRAFT_KEY ? convKey : null
      if (realConvId) {
        // Stream-session agents (persistent Claude + every HTTP-agentic brand)
        // have no TerminalTab to carry a cwd, so resolve it from the
        // conversation's worktree, else its pinned cwd (WS19-14), else the open
        // project root, for the diff card.
        const streamCwd =
          state.chatSession.worktreePath ?? state.cwd ?? useAppStore().currentProject?.path
        const persistChain = enhancePlanContent(msg)
          // A bubble that never streamed anything (a send that failed before
          // the agent saw it) must not pick up a "Net changes" card for work
          // the previous turn did — it read as a reply to a message that was
          // actually lost (observed live 2026-09-22).
          .then(() =>
            msg.parts?.length
              ? injectDiffCard(terminalId, msg, state.messages, streamCwd)
              : undefined
          )
          // Every completion-time injection has now run — freeze the bubble out
          // of the reactive graph (WS20-10) before it persists and scrolls away.
          .then(() => freezeCompletedMessage(state, msg))
          .then(() => persistMessage(realConvId, msg))
          .then(() => {
            if (closedSpaceConvIds.has(realConvId)) return
            maybeAutoTitle(realConvId)
            return syncConversationIcon(realConvId)
          })
          .catch(reportPersistFailure('agent message'))
        // Tracked so a stop marker for this reply is written after it.
        trackPersist(msg.id, persistChain)
      } else {
        console.warn('[chat-persist] skipping agent message — no conversationId')
        // Draft bucket: no async persist chain runs, so freeze inline (the
        // synchronous injections above are the only completion mutations).
        freezeCompletedMessage(state, msg)
      }

      // The prompt was consumed by the turn that just finished, so retire it on
      // the OWNING conversation — gating on focus left a background thread
      // holding a stale prompt that a later Stop would restore into its
      // composer. Only the scroll nudge is genuinely focus-scoped.
      state.lastSubmittedPrompt = ''
      if (isForeground) notifyScroll()
      // The turn just spent plan quota: tell the usage poller, so the HUD picks
      // up figures that include it (the send-time fetch ran before it).
      if (msg.brand) useUsageStore().recordActivity(msg.brand)
    }

    // Terminal/turn cleanup — always on the OWNING conversation's state.
    const ownerKey = found?.convKey ?? ownerKeyOf(terminalId)
    const ownerState = ownerKey ? convStates.get(ownerKey) : undefined

    if (streamTerminal && !sessionEnd) {
      // Turn completed but stream session is still alive — only clear per-turn state
      if (ownerState?.streamingTurnTerminalId === terminalId)
        ownerState.streamingTurnTerminalId = null
      if (ownerState?.softStopTerminal === terminalId) ownerState.softStopTerminal = null
    } else {
      // One-shot terminal completed OR stream session ended — full cleanup
      if (ownerState?.activeTerminalId === terminalId) ownerState.activeTerminalId = null
      if (ownerState?.streamingTurnTerminalId === terminalId)
        ownerState.streamingTurnTerminalId = null
      // The session is over — a stale "waiting on background tasks" chip would
      // lie (nothing will resume it now).
      if (ownerState?.backgroundWaitTasks.length) ownerState.backgroundWaitTasks = []
      terminalOwner.delete(terminalId)

      if (streamTerminal) {
        const convId = terminalId.slice(STREAM_PREFIX.length)
        persistentStreamConvIds.delete(convId)
        if (!closedSpaceConvIds.has(convId)) {
          recordSessionEnd(convId, endReason ?? 'completed')
          // Reap the main-side CLI process. A network-outage error ends the turn
          // (parser emits agent:error → session-end here) but leaves the `claude`
          // process alive — it never exits, so main would otherwise keep the
          // orphan (and its parser) until the idle timeout. claudeStreamEnd no-ops
          // when the process already exited (agent:complete / idle paths).
          window.api.claudeStreamEnd(convId)
        }
        // Freeze the session-lifetime timer: the session is over, so stop the
        // live `now - sessionStartedAt` clock while keeping the final cost/token
        // summary visible until the next session re-stamps its start.
        useUsageStore().endSessionTimer(terminalId)
      }
    }
  }

  /**
   * Record a live permission decision (plan approve/reject, AskUserQuestion
   * answer) into the transcript. These decisions are made MID-TURN — the agent
   * is still streaming when the user clicks — so this splits the turn:
   *
   *  1. Freeze the in-flight agent bubble so the agent's continued response can't
   *     keep appending to it. When `planDecision` is given, the bubble's
   *     ExitPlanMode parts collapse into a single LOCKED plan card (so the
   *     approved/rejected plan stays visible but can never be re-approved).
   *  2. Echo the user's decision as a user message AFTER the frozen bubble.
   *  3. Open a fresh agent bubble so the continuation renders BELOW the echo
   *     instead of above it.
   *
   * Must run BEFORE the permission is resolved (allow/deny), so the frozen
   * bubble still sees ExitPlanMode as pending and treats the plan as handled
   * live. Falls back to a plain echo if there is no active streaming turn.
   */
  function recordPermissionDecision(
    convKey: string,
    echoContent: string,
    planDecision?: 'approved' | 'rejected'
  ): void {
    const state = convStates.get(convKey)
    const termId = state?.streamingTurnTerminalId ?? null
    const streamingMsg =
      termId && state ? state.messages.find((m) => m.terminalId === termId && m.streaming) : null
    const agentLabel = streamingMsg?.agentLabel ?? ''
    const agentIcon = streamingMsg?.agentIcon
    const model = agentActivity.get(convKey)?.model ?? ''

    // 1. Freeze the in-flight bubble (collapses the plan into a locked card).
    if (termId) completeAgentMessage(termId, false, undefined, planDecision)

    // 2. Echo the decision as a user message after the frozen bubble.
    const echo: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: echoContent,
      timestamp: new Date().toISOString()
    }
    if (state) {
      state.messages.push(echo)
      notifyScroll()
    } else {
      addMessage(echo)
    }
    if (convKey !== DRAFT_KEY) {
      persistMessage(convKey, echo).catch(reportPersistFailure('permission decision echo'))
    }

    // 3. Open a fresh agent bubble so the continuation renders below the echo.
    if (termId) startAgentMessage(termId, agentLabel, agentIcon, model, streamingMsg?.brand)
  }

  const MULTI_AGENT_ICON = 'i-lucide-layers'

  function setSelectedAgent(agent: AgentConfig | null): void {
    selectedAgent.value = agent
  }

  /**
   * Point the conversation's icon at the agents that actually replied. It is
   * seeded at creation from the composer's agent then, which a switch before
   * the first send leaves wrong (a Kiro chat showing Claude). One agent → its
   * icon; several → the multi-agent icon, which never reverts, since a
   * windowed message list may not hold the older agents' replies.
   */
  async function syncConversationIcon(conversationId: string): Promise<void> {
    const state = convStates.get(conversationId)
    if (!state) return
    const agentIcons = new Set<string>()
    for (const msg of state.messages) {
      if (msg.role === 'agent' && msg.agentIcon) {
        agentIcons.add(msg.agentIcon)
      }
    }
    const conv = summaryOf(conversationId)
    if (!conv || !agentIcons.size || conv.agentIcon === MULTI_AGENT_ICON) return
    const icon = agentIcons.size > 1 ? MULTI_AGENT_ICON : [...agentIcons][0]
    if (conv.agentIcon === icon) return
    const prevIcon = conv.agentIcon
    conv.agentIcon = icon
    const res = await runConvWrite(conversationId, 'agent icon', () =>
      window.api.chatUpdateConversation(conversationId, { agentIcon: icon })
    )
    if (res === null) conv.agentIcon = prevIcon
  }

  /**
   * Bind a worktree to a chat thread (called from useKickoff on the first turn).
   * Defaults to the focused thread; pass `convId` when the caller knows it.
   */
  function bindChatWorktree(
    worktreeId: string,
    worktreePath: string,
    agentId: string,
    convId: string | null = _currentConvId.value
  ): void {
    const session = readState(convId).chatSession
    session.worktreeId = worktreeId
    session.worktreePath = worktreePath
    session.agentId = agentId
  }

  /**
   * Drop a thread's worktree binding once the worktree is applied or discarded
   * (WS24-13), and end its live session, whose cwd was that worktree. The next
   * turn starts a fresh one.
   */
  function unbindChatWorktree(convId: string): void {
    const session = readState(convId).chatSession
    delete session.worktreeId
    delete session.worktreePath
    endSession(convId)
  }

  /**
   * Update the most recent CLI session id (from stream-json init) and persist it.
   * Attributes to the conversation that OWNS the emitting terminal when one is
   * provided, falling back to focus only when called without a terminal.
   */
  function setClaudeSessionId(sessionId: string, terminalId?: string): void {
    const convKey = terminalId
      ? (ownerKeyOf(terminalId) ?? keyFor(_currentConvId.value))
      : keyFor(_currentConvId.value)
    const state = ensureConvState(convKey)
    state.chatSession.claudeSessionId = sessionId

    if (convKey !== DRAFT_KEY) {
      const agentId = state.chatSession.agentId
      // Attribute the persisted slot to the brand that actually STARTED this
      // stream (captured once, at kickoff — see ChatSession.brand), not the
      // conversation's current composer selection. The composer can move to a
      // different brand while this stream is still running; re-deriving here
      // would attribute the running turn's session id to the wrong brand's
      // slot (see the `sessionIds` doc on ChatSession above). Falls back to
      // 'claude' only when the capture never happened (legacy rows / very
      // first event before the stream-start plumbing ran).
      const brand = state.chatSession.brand ?? 'claude'
      const prev = state.chatSession.sessionIds ?? {}
      const ids: Record<string, string> = { ...prev, [brand]: sessionId }
      if (agentId) ids[`${brand}AgentId`] = agentId
      // A fork lands under a new id; from then on the chat resumes its own session.
      if (prev[brand] !== sessionId) delete ids[forkMarkerKey(brand)]
      state.chatSession.sessionIds = ids
      runConvWrite(convKey, 'session ids', () =>
        window.api.chatUpdateConversation(convKey, { sessionIds: ids })
      ).catch(reportPersistFailure('session ids'))
    }
  }

  function clearChat(convId?: string | null): void {
    // Clear the given conversation's live state. `convId` is the panel's bound
    // conversation (Chat.vue passes `effectiveConvId`); omitted, it falls back to
    // the focus pointer for the legacy draft-panel call. Passing it is what makes
    // Clear work in a bound conversation panel — the panel renders
    // `getMessagesFor(effectiveConvId)`, not the focused thread, so clearing the
    // focus pointer alone left the visible transcript untouched ("Clear does
    // nothing" after switching model/conversation in the chat zone).
    // SQLite data is untouched — switching away and back re-hydrates the thread.
    const id = convId !== undefined ? convId : _currentConvId.value
    if (id) {
      // Clear means the session is over — not merely a transcript wipe. Tear down
      // the live CLI process(es) this conversation owns so they don't keep running
      // (racking up 20–40h "runs", pinning the HUD lifetime timer, never renaming)
      // for hours after the chat was cleared. The CLI session id is already
      // persisted to SQLite (setClaudeSessionId), so the thread can still be
      // resumed from the sidebar / Agents panel — ending the process loses no
      // resume code. `endSession` no-ops when there's no live/persistent session.
      const state = convStates.get(id)
      endSession(id)
      if (state?.activeTerminalId) {
        window.api.terminalKill({ id: state.activeTerminalId })
      }
      conversationTasks.delete(id)
      for (const [term, key] of terminalOwner) {
        if (key === id) terminalOwner.delete(term)
      }
      // Drop the usage snapshot too, or its stale `sessionStartedAt` keeps the
      // HUD "session lifetime" timer counting from this now-dead session.
      useUsageStore().clearForConversation(id)
      // Reset the live state in place (rather than delete) so a bound panel that
      // renders this conversation immediately shows an empty transcript instead
      // of falling through to the shared draft state.
      resetViewState(id)
    }
    // Only the focused draft panel returns to a blank draft; clearing a bound
    // background conversation must not steal global focus from another panel.
    if (id === _currentConvId.value) {
      resetViewState(null)
      _currentConvId.value = null
    }
  }

  interface RemovedTurn {
    userMsg: ChatMessage | null
    agentMsg: ChatMessage | null
  }

  /**
   * Remove the last agent message and the user message that preceded it from
   * `convId`'s conversation, the one the Retry was clicked in (not necessarily
   * the focused one). Clears its CLI session ID so the next turn starts fresh
   * rather than resuming the session that included the now-removed response.
   *
   * @param convId — the conversation to act on; `null` is the welcome draft.
   *   A saved conversation also has the removed rows deleted from SQLite; the
   *   draft has none. A conversation with no live state has nothing to remove.
   */
  function removeLastTurn(convId: string | null): RemovedTurn {
    const state = convId === null ? readState(null) : convStates.get(convId)
    if (!state) return { userMsg: null, agentMsg: null }
    const msgs = state.messages

    let agentIdx = -1
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === 'agent') {
        agentIdx = i
        break
      }
    }
    if (agentIdx === -1) return { userMsg: null, agentMsg: null }

    let userIdx = -1
    for (let i = agentIdx - 1; i >= 0; i--) {
      if (msgs[i].role === 'user') {
        userIdx = i
        break
      }
    }

    const agentMsg = msgs[agentIdx]
    const userMsg = userIdx >= 0 ? msgs[userIdx] : null
    // A Stop's marker goes with the turn it marks: "stopped" right after the
    // reply, "cancelled" right after the prompt (a reply the CLI began on its
    // own, such as an auto-resume, can follow it). Left behind, it would badge
    // an earlier message or show as a stray row.
    const markerAt = (i: number, kind: StopMarkKind): number =>
      i >= 0 && i < msgs.length && stopMarkerKind(msgs[i]) === kind ? i : -1
    const stoppedIdx = markerAt(agentIdx + 1, 'stopped')
    const cancelledIdx = userIdx >= 0 ? markerAt(userIdx + 1, 'cancelled') : -1
    const markers = [stoppedIdx, cancelledIdx].filter((i) => i !== -1).map((i) => msgs[i])
    for (const i of [stoppedIdx, agentIdx, cancelledIdx, userIdx].filter((i) => i !== -1)) {
      msgs.splice(i, 1)
    }

    if (convId !== null) {
      // A row's own write may still be in flight (the prompt's send-time
      // persist, the reply's completion chain, a marker queued behind either).
      // The delete waits for it, or the row would land afterwards and survive.
      const deleteAfterWrite = (id: string, what: string): void => {
        const pending = inflightPersist.get(id)
        const remove = (): Promise<void | null> =>
          runConvWrite(convId, `retry cleanup (${what})`, () =>
            window.api.chatDeleteMessage(convId, id)
          )
        ;(pending ? pending.catch(() => undefined).then(remove) : remove()).catch(
          reportPersistFailure(`retry cleanup (${what})`)
        )
      }
      deleteAfterWrite(agentMsg.id, 'agent message')
      if (userMsg) deleteAfterWrite(userMsg.id, 'user message')
      for (const marker of markers) deleteAfterWrite(marker.id, 'stop marker')
      // WS20-4: persistMessage no longer reloads every summary, so mirror the
      // DB-side maintenance here — drop the deleted turn from the sidebar
      // entry's count and re-derive its preview from the remaining tail.
      const summary = summaryOf(convId)
      if (summary) {
        summary.messageCount = Math.max(0, summary.messageCount - (userMsg ? 2 : 1))
        summary.lastMessagePreview = msgs.findLast((m) => !stopMarkerKind(m))?.content ?? null
      }
    }

    state.chatSession.claudeSessionId = undefined
    notifyScroll()
    return { userMsg, agentMsg }
  }

  /**
   * Stop a conversation's streaming agent turn and return the original prompt so
   * the caller can offer to reinstate it. Targets the conversation identified by
   * `convId`, defaulting to the focused conversation — so a background turn can
   * be stopped independently of UI focus (B6).
   *
   * STOP is interrupt-not-kill: the persistent stream session stays alive (only
   * the in-flight turn is interrupted), so a follow-up turn resumes the same
   * agent. That property is what lets a queued message be *pushed* — the turn
   * is cut short and the next prompt goes to the same live session.
   *
   * `pauseQueue` (default true) suppresses the queue's auto-drain, so a manual
   * Stop isn't immediately undone by the backlog firing. The push path passes
   * false: there, interrupting is precisely how the next message gets in.
   *
   * `endCommands` (default true) lets the agent end background commands the
   * turn started (WS21-37). The push path passes false, so promoting a queued
   * message never kills a build the turn just launched.
   *
   * `reason` says who is stopping. Left unset the bubble is simply closed (the
   * legacy behaviour). A bubble that never produced anything but thinking is
   * removed instead of being closed with a "completed" message, for either
   * reason. `'user'` is the Stop button, Escape and the palette: the cancelled
   * prompt gets a persisted "Cancelled" marker (and goes back to an empty
   * composer), and a reply cut off after real output gets a "Stopped by you"
   * marker. `'push'` is a queued message taking over, which is not a cancel:
   * no marker and no prompt restore.
   */
  function stopCurrentTurn(
    convId?: string,
    opts?: { pauseQueue?: boolean; endCommands?: boolean; reason?: 'user' | 'push' }
  ): string {
    const key = convId !== undefined ? keyFor(convId) : keyFor(_currentConvId.value)
    const state = convStates.get(key)
    if (!state) return ''

    if (opts?.pauseQueue !== false && state.messageQueue.length > 0) state.queuePaused = true

    const reason = opts?.reason
    // Only a turn that is actually running can be stopped: a second Stop, or a
    // Stop on an idle conversation, finds no terminal and touches nothing.
    const stopTerminal = state.streamingTurnTerminalId ?? state.activeTerminalId
    if (!stopTerminal) return ''

    // The prompt, the bubble, the marker and the draft all belong to the
    // conversation that OWNS the stopped terminal, which is the caller's
    // `state` unless the terminal was registered to another thread.
    // Drain parts still buffered for this frame BEFORE the soft stop below,
    // which makes them be discarded: a part that arrived with the Stop still
    // counts as output.
    applyBufferedParts(stopTerminal)
    const found = findStreamingMessage(stopTerminal)
    const owner = found?.state ?? state

    // Capture the prompt BEFORE any completeAgentMessage call: for the focused
    // conversation, completeAgentMessage clears lastSubmittedPrompt, so reading
    // it afterwards would always return '' (the latent quirk B1 locked, fixed
    // here in B6 so the "reinstate the prompt into the input box" path works).
    const prompt = owner.lastSubmittedPrompt

    let mark: { kind: StopMarkKind; at: number; after: string; convKey: string } | null = null
    if (found && reason) {
      const { msg, convKey } = found
      const at = owner.messages.findIndex((m) => m.id === msg.id)
      if (at !== -1 && !msg.parts?.some((p) => p.type !== 'thinking')) {
        // Nothing but thinking: the reply never began, so drop the bubble
        // (it was never persisted) rather than finalize it as an empty turn.
        const prompted = owner.messages[at - 1]
        owner.messages.splice(at, 1)
        if (reason === 'user' && prompted?.role === 'user') {
          mark = { kind: 'cancelled', at, after: prompted.id, convKey }
        }
      } else if (at !== -1 && reason === 'user') {
        mark = { kind: 'stopped', at: at + 1, after: msg.id, convKey }
      }
    }

    if (state.streamingTurnTerminalId) {
      // Interrupt the agent (SIGINT) so it actually stops working.
      // Also set the soft-stop discard flag — if the process survives
      // the signal, remaining output is silently dropped until the
      // natural turn:end arrives. If the process dies, the next
      // streamSessionKickoff detects !isAlive and injects full
      // conversation history into the first prompt.
      state.softStopTerminal = state.streamingTurnTerminalId
      state.stopCount++
      const streamConvId = state.streamingTurnTerminalId.slice(STREAM_PREFIX.length)
      window.api.claudeStreamInterrupt(streamConvId, { endCommands: opts?.endCommands !== false })
      completeAgentMessage(state.streamingTurnTerminalId, false)
    } else if (state.activeTerminalId) {
      const termId = state.activeTerminalId
      window.api.terminalInterrupt({ id: termId })
      completeAgentMessage(termId)
    } else {
      window.api.terminalInterrupt({ id: stopTerminal })
      completeAgentMessage(stopTerminal)
    }

    owner.lastSubmittedPrompt = ''

    if (mark) {
      // One persisted `system` row right after the message it marks; the
      // transcript folds it into a badge (foldStopMarkers), history skips it.
      // Its content is a machine token, never the label.
      const marker: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'system',
        content: STOP_MARKER_TOKEN[mark.kind],
        timestamp: new Date().toISOString()
      }
      owner.messages.splice(mark.at, 0, marker)
      notifyScroll()
      // The draft bucket has no SQLite id yet; the marker stays in memory.
      if (mark.convKey !== DRAFT_KEY) {
        // Load order is `sortOrder` = the row's array position, and the marker
        // sits right after the message it marks, so it sorts after it whatever
        // order the writes land in. The write itself also waits for the marked
        // message's own persist (the prompt's, or the reply's whole completion
        // chain), so the marker is never written first. The whole wait is
        // tracked under the marker's id, so a Retry that deletes the marker
        // waits for it too.
        const convKey = mark.convKey
        const marked = inflightPersist.get(mark.after)
        const write = trackPersist(
          marker.id,
          marked
            ? marked.catch(() => undefined).then(() => persistMessage(convKey, marker))
            : persistMessage(convKey, marker)
        )
        write.catch(reportPersistFailure('stop marker'))
      }
    }
    // Hand the prompt back to an empty composer; typed text is never overwritten.
    if (reason === 'user' && prompt && !owner.draft.trim()) owner.draft = prompt
    return prompt
  }

  /**
   * Stop a turn parked on background work (WS21-37). Its bubble is already
   * closed, so `stopCurrentTurn` finds nothing to interrupt; this ends the
   * wait, pauses the queue like any Stop, and asks the session to end the
   * commands the turn was waiting on.
   */
  function stopParkedTurn(convId: string): void {
    const state = convStates.get(keyFor(convId))
    if (!state?.backgroundWaitTasks.length) return
    if (state.messageQueue.length > 0) state.queuePaused = true
    state.backgroundWaitTasks = []
    window.api.claudeStreamInterrupt(convId, { endCommands: true }).catch((error: unknown) => {
      notifyError({
        title: "Couldn't stop the background commands",
        description:
          'They may still be running. Try Stop again, or close the chat to end its session.',
        error
      })
    })
  }

  // ── Slash commands (persists across ChatPanel remounts) ─────────────────
  const slashCommands = ref<SlashCommand[]>([])

  async function loadSlashCommands(): Promise<void> {
    const appStore = useAppStore()
    try {
      slashCommands.value = await window.api.listSlashCommands(appStore.currentProject?.path)
    } catch (err) {
      console.warn('[chat:slash-commands] could not list slash commands', err)
      slashCommands.value = []
    }
  }

  // ── Skill suggestions (persists until next user message) ────────────────
  //
  // Keyed by conversation, not held as one global list: N chat panels are
  // mounted at once, so a suggestion mined from Claude's reply in one thread
  // must not appear under the composer of the GPT thread next to it.
  const skillSuggestionsByConv = reactive(new Map<string, SkillSuggestion[]>())
  let _preserveSkillSuggestions = false

  function getSkillSuggestionsFor(convId: string | null): SkillSuggestion[] {
    return skillSuggestionsByConv.get(keyFor(convId)) ?? []
  }

  function updateSkillSuggestions(convId: string | null, msg: ChatMessage): void {
    const text =
      msg.parts
        ?.filter((p) => p.type === 'text')
        .map((p) => (p as { text: string }).text)
        .join('\n') ?? msg.content
    const skills = slashCommands.value.map((c) => c.name)
    skillSuggestionsByConv.set(keyFor(convId), extractSkillSuggestions(text, skills))
  }

  function clearSkillSuggestions(convId: string | null): void {
    skillSuggestionsByConv.delete(keyFor(convId))
  }

  function setPreserveSkillSuggestions(value: boolean): void {
    _preserveSkillSuggestions = value
  }

  // ── LRU conversation eviction (WS20-10) ─────────────────────────────────
  //
  // `convStates` never evicted, so both heap and Vue dep-tracking grew with
  // every conversation ever visited. We keep the focused conversation, any
  // conversation bound to an open chat panel (WS17 topology — a mounted panel
  // counts as "in use"), any thread with a live/parked turn, and the few
  // most-recently-focused threads; everything else is dropped and re-hydrated
  // from SQLite on next selection.
  const MAX_BACKGROUND_CONVERSATIONS = 3
  /** Most-recently-focused conversation ids, oldest first, deduped. */
  const focusOrder: string[] = []

  function touchConversationFocus(convId: string): void {
    const i = focusOrder.indexOf(convId)
    if (i !== -1) focusOrder.splice(i, 1)
    focusOrder.push(convId)
    // Cap the tail so a long session can't grow this list without bound.
    if (focusOrder.length > 50) focusOrder.splice(0, focusOrder.length - 50)
  }

  /** Conversation ids bound to an open (docked or popped-out) chat panel. */
  function boundChatConversationIds(): Set<string> {
    const ids = new Set<string>()
    const api = dockviewApi.value
    if (!api) return ids
    for (const panel of api.panels) {
      const parsed = parsePanelId(panel.id)
      if (parsed.kind === 'chat' && parsed.conversationId) ids.add(parsed.conversationId)
    }
    return ids
  }

  function evictStaleConversations(): void {
    const bound = boundChatConversationIds()
    const spaceFocuses = new Set<string>()
    for (const [, slot] of spaceSlotsByChat.each()) if (slot.focus) spaceFocuses.add(slot.focus)
    const recent = new Set(focusOrder.slice(-MAX_BACKGROUND_CONVERSATIONS))
    const backgroundTasks = useBackgroundTasksStore()
    for (const [key, state] of convStates) {
      if (key === DRAFT_KEY) continue
      // Every focus: the ones off screen (the Hub, hidden spaces) are still
      // what comes back.
      if (key === _hubConvId.value || spaceFocuses.has(key)) continue
      if (bound.has(key)) continue
      if (recent.has(key)) continue
      // Never evict a conversation with a live or parked turn — its streaming
      // bubble, queued backlog, or pending permission would be lost.
      if (state.activeTerminalId || state.streamingTurnTerminalId) continue
      if (persistentStreamConvIds.has(key)) continue
      if (state.backgroundWaitTasks.length > 0) continue
      if (state.messageQueue.length > 0) continue
      if ((pendingPermissions.get(key)?.length ?? 0) > 0) continue
      convStates.delete(key)
      useContextCardsStore().dropTray(key)
      agentActivity.delete(key)
      conversationTasks.delete(key)
      skillSuggestionsByConv.delete(key)
      // Retained subagent history is the heavy part. `dropConversation` also
      // clears the hydrated flag, so reopening the chat reloads it from SQLite.
      if (backgroundTasks.countFor(key) === 0) backgroundTasks.dropConversation(key)
      const i = focusOrder.indexOf(key)
      if (i !== -1) focusOrder.splice(i, 1)
    }
  }

  // Focus is the single funnel every entry point (sidebar select, panel switch,
  // command palette, restore) drives through, so one watcher captures them all:
  // record the newly-focused thread as most-recent, then sweep the rest.
  watch(_currentConvId, (id) => {
    if (id) touchConversationFocus(id)
    evictStaleConversations()
  })

  // ── Conversation persistence ────────────────────────────────────────────
  async function ensureConversation(firstMessageText: string): Promise<string> {
    if (_currentConvId.value) return _currentConvId.value

    const id = crypto.randomUUID()
    const title = clampTitle(firstMessageText) || DEFAULT_CHAT_TITLE
    const draft = convStates.get(DRAFT_KEY) ?? newConversationState()
    const agentIcon = resolveAgent(draft.agentId)?.icon ?? ''
    // Taken now: the create below is async, and Hub ↔ space can flip meanwhile.
    const scope: ChatScope = atHub.value ? 'hub' : 'space'
    // The space's own focus, so a switch during the create can't misfile it.
    const focus =
      scope === 'hub' ? _hubConvId : toRef(spaceSlotsByChat.for(shownSpaceId.value), 'focus')

    // Pin the working directory at creation: a composer override on the draft
    // wins, else the live default (active repo per chat.defaultCwd; none in the
    // Hub). Persisted so a later Picker switch never redirects this
    // conversation (WS19-14).
    const pinnedCwd = draft.cwd ?? (scope === 'hub' ? null : resolveDefaultCwd())
    draft.cwd = pinnedCwd

    await window.api.chatCreateConversation(
      {
        id,
        title,
        agentIcon,
        composerSelection: { agentId: draft.agentId, effort: draft.effort },
        cwd: pinnedCwd
      },
      scope
    )
    if (scope === 'hub') hubConvIds.add(id)

    // Adopt the draft thread (any messages already sent) as this conversation's
    // state by re-keying it, then start a fresh draft for the next new chat.
    // Memory is authoritative here (it may hold not-yet-persisted messages), so
    // mark it hydrated to keep a later hydrate from clobbering it with the DB.
    draft.hydrated = true
    convStates.set(id, draft)
    convStates.set(DRAFT_KEY, newConversationState())
    useContextCardsStore().moveTray(null, id)
    for (const [term, key] of terminalOwner) {
      if (key === DRAFT_KEY) terminalOwner.set(term, id)
    }
    // Carry the permission mode chosen on the draft (e.g. Plan) onto the real
    // conversation, otherwise it strands on DRAFT_KEY and the session launches
    // in 'default' — the toggle would visibly snap back on send.
    const draftMode = permissionModes.get(DRAFT_KEY)
    if (draftMode && draftMode !== 'default') permissionModes.set(id, draftMode)
    permissionModes.delete(DRAFT_KEY)
    focus.value = id

    if (scope === 'space') persistLastConversationId(id)
    await loadConversations()
    return id
  }

  /**
   * Mint a durable conversation without touching focus. Launchers ("+ New Chat
   * Panel", sidebar open-in-new, preset seed) use this so every panel is born
   * with a real id — there are no anonymous `chat-2` drafts.
   */
  async function createConversation(
    title?: string,
    opts: {
      /** Use this id instead of minting one (it was handed out before the row existed). */
      id?: string
      cwd?: string
      agentId?: string
      /** Seed the brand-keyed resume slots, e.g. a session to fork (see `resumeSessionFor`). */
      sessionIds?: Record<string, string>
      /**
       * Create it in this live space, shown or not, instead of the shown one: a
       * Hub dispatch (spec-hub H35). Pass its `cwd` too, since the default is
       * the shown space's.
       */
      spaceId?: SpaceId
      /** Create it in the Hub's db, with no pinned cwd: a Familiar's thread (spec-familiar-squad R25). */
      hub?: boolean
      origin?: ConversationOrigin
      /** Keep `title` as given: auto-titling leaves it alone. */
      fixedTitle?: boolean
    } = {}
  ): Promise<string> {
    const id = opts.id ?? crypto.randomUUID()
    const sticky = stickyComposerSelection()
    const agentId = opts.agentId ?? sticky.agentId
    const resolvedTitle = clampTitle(title ?? '') || DEFAULT_CHAT_TITLE
    const agentIcon = resolveAgent(agentId)?.icon ?? ''
    const pinnedCwd = opts.hub ? (opts.cwd ?? null) : (opts.cwd ?? resolveDefaultCwd())
    const elsewhere =
      !opts.hub && opts.spaceId && opts.spaceId !== shownSpaceId.value ? opts.spaceId : null

    await window.api.chatCreateConversation(
      {
        id,
        title: resolvedTitle,
        agentIcon,
        composerSelection: { agentId, effort: sticky.effort },
        cwd: pinnedCwd,
        ...(opts.sessionIds && { sessionIds: opts.sessionIds }),
        ...(opts.origin && { origin: opts.origin }),
        ...(opts.fixedTitle && { titleManuallySet: true })
      },
      opts.hub ? 'hub' : opts.spaceId ? { spaceId: opts.spaceId } : undefined
    )
    if (opts.hub) hubConvIds.add(id)
    // Freshly minted and empty — memory is authoritative, so a later hydrate
    // should no-op rather than re-fetch.
    const state = ensureConvState(id)
    state.hydrated = true
    state.cwd = pinnedCwd
    if (opts.agentId) state.agentId = opts.agentId
    if (opts.sessionIds) state.chatSession.sessionIds = { ...opts.sessionIds }
    if (elsewhere) {
      // The list reload reads the shown space's db, so file it under its own
      // space by hand. That space's next open or show reloads its list.
      convSpace.set(id, elsewhere)
      const slot = spaceSlotsByChat.for(elsewhere)
      slot.conversations = [
        {
          id,
          title: resolvedTitle,
          pinned: false,
          agentIcon,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          messageCount: 0,
          lastMessagePreview: null,
          titleManuallySet: !!opts.fixedTitle,
          origin: opts.origin ?? null
        },
        ...slot.conversations
      ]
    } else {
      await loadConversations()
    }
    return id
  }

  function resolveMessageIndex(conversationId: string, msg: ChatMessage): number {
    const state = convStates.get(conversationId)
    if (state) {
      const idx = state.messages.indexOf(msg)
      // Windowing (WS20-9): `messages` may hold only the tail, so the array
      // index is local. Offset by the oldest loaded message's persisted
      // sortOrder to recover the global position — otherwise a tail message
      // appended to a windowed thread would get a sortOrder from ~0 and sort
      // itself before the older history on the next reload.
      if (idx !== -1) return state.windowBaseSortOrder + idx
    }
    return Date.now()
  }

  /**
   * Writes still in flight, by message id: a user prompt's send-time persist, or
   * an agent reply's whole completion chain. A stop marker waits on its marked
   * message's entry so the marker row is never written first, and Retry's
   * deletes wait on each row's entry so a delete never precedes its insert.
   */
  const inflightPersist = new Map<string, Promise<unknown>>()
  function trackPersist<T>(id: string, p: Promise<T>): Promise<T> {
    inflightPersist.set(id, p)
    const clear = (): void => {
      if (inflightPersist.get(id) === p) inflightPersist.delete(id)
    }
    p.then(clear, clear)
    return p
  }

  function persistMessage(conversationId: string, msg: ChatMessage): Promise<boolean> {
    return trackPersist(msg.id, writeMessage(conversationId, msg))
  }

  async function writeMessage(conversationId: string, msg: ChatMessage): Promise<boolean> {
    // Synthetic executor session keys are not conversations rows — skip SQLite.
    if (isExecutorSessionId(conversationId)) return true
    const rawMsg = toRaw(msg)
    const rawParts = rawMsg.parts ? rawMsg.parts.map((p) => ({ ...toRaw(p) })) : undefined
    const input: CreateMessageInput = {
      id: rawMsg.id,
      role: rawMsg.role,
      content: rawMsg.content,
      displayContent: rawMsg.displayContent ?? undefined,
      timestamp: rawMsg.timestamp,
      terminalId: rawMsg.terminalId ?? undefined,
      agentLabel: rawMsg.agentLabel ?? undefined,
      agentIcon: rawMsg.agentIcon ?? undefined,
      sortOrder: resolveMessageIndex(conversationId, msg),
      parts: rawParts
    }
    const res = await runConvWrite(conversationId, 'Saving message', () =>
      window.api.chatAddMessage(conversationId, input)
    )
    if (res === null) return false
    // WS20-4: patch just this conversation's sidebar summary in memory instead
    // of re-fetching every summary once per persisted message. Mirrors the
    // main-process maintenance in createMessage: count bumps, the preview
    // becomes the newest message's flat content, updatedAt is touched. Falls
    // back to a full reload only when the summary isn't loaded yet (e.g. a
    // freshly promoted draft racing the initial list fetch).
    const summary = summaryOf(conversationId)
    if (summary) {
      // A stop marker neither counts nor previews (main skips it the same way).
      if (!stopMarkerKind(rawMsg)) {
        summary.messageCount += 1
        summary.lastMessagePreview = rawMsg.content
      }
      summary.updatedAt = Date.now()
    } else {
      await loadConversations()
    }
    return true
  }

  // ── Auto-titling via Ollama ─────────────────────────────────────────────
  const titledConversations = new Set<string>()

  /**
   * Title the chat from its first message, as soon as that message is saved
   * rather than after the first reply. A chat opened from a new tab still
   * reads "New conversation" then, so it takes the message text at once, and
   * the Ollama title replaces that when it comes back.
   */
  async function maybeAutoTitle(conversationId: string): Promise<void> {
    if (titledConversations.has(conversationId) || closedSpaceConvIds.has(conversationId)) return

    const conv = summaryOf(conversationId)
    if (conv?.titleManuallySet) return

    const state = convStates.get(conversationId)
    // Only a chat whose loaded messages start at its very first one: a
    // tail-only window (WS20-9) can hold a single user message of a long chat.
    if (!state || state.windowBaseSortOrder !== 0) return
    const userMessages = state.messages.filter((m) => m.role === 'user')
    if (userMessages.length !== 1) return
    titledConversations.add(conversationId)

    const userText = userMessages[0].displayContent || userMessages[0].content
    const overrides = settingsStore.get('ollama.models') as Record<string, string>
    const model =
      overrides?.['chatTitle'] || (settingsStore.get('ollama.model') as string) || 'llama3.2'

    const prompt = `Generate a short, descriptive title (max ${TITLE_MAX - 10} characters) for a conversation that starts with this message. Return ONLY the title text, no quotes or punctuation wrapping.\n\nUser: ${userText.slice(0, 800)}`

    try {
      if (conv?.title === DEFAULT_CHAT_TITLE) {
        await setAutoTitle(conversationId, clampTitle(userText), 'Naming chat')
      }
      const res = await window.api.ollamaGenerate(prompt, model)
      if (!res.ok) throw new Error(res.error.message)
      await setAutoTitle(conversationId, clampTitle(res.result), 'Updating chat title')
    } catch (err) {
      console.debug('[auto-title] Ollama unavailable, keeping fallback title:', err)
    }
  }

  /** Write a generated title, unless the user renamed the chat meanwhile. */
  async function setAutoTitle(conversationId: string, title: string, what: string): Promise<void> {
    if (!title || closedSpaceConvIds.has(conversationId)) return
    const entry = summaryOf(conversationId)
    if (entry?.titleManuallySet || entry?.title === title) return
    const updated = await runConvWrite(conversationId, what, () =>
      window.api.chatUpdateConversation(conversationId, { title })
    )
    if (updated === null) return
    const current = summaryOf(conversationId)
    if (current && !current.titleManuallySet) current.title = title
  }

  /**
   * A title the agent generated itself (ACP `session_info_update`). Same rules
   * as the auto-title: a user rename wins, and once the agent has titled the
   * chat the Ollama pass stands down.
   */
  async function applyAgentTitle(terminalId: string, rawTitle: string): Promise<void> {
    const conversationId = ownerKeyOf(terminalId)
    if (!conversationId || conversationId === DRAFT_KEY) return
    const conv = summaryOf(conversationId)
    if (!conv || conv.titleManuallySet) return
    titledConversations.add(conversationId)
    const title = clampTitle(rawTitle)
    if (!title || title === conv.title) return
    try {
      const updated = await runConvWrite(conversationId, 'Updating agent chat title', () =>
        window.api.chatUpdateConversation(conversationId, { title })
      )
      if (updated !== null) conv.title = title
    } catch (err) {
      console.debug('[agent-title] keeping the current title:', err)
    }
  }

  // ── Sidebar state (persists across ChatPanel remounts) ─────────────────
  const sidebarOpen = ref(false)
  /** The shown space's chats: its project's db (none shown → empty). */
  const conversations = spaceSlotsByChat.field('conversations')
  /** The Hub chat's own list (spec-hub), kept whether or not a space is open. */
  const hubConversations = ref<ConversationSummary[]>([])
  const conversationsLoading = ref(false)

  function pinnedFirst(list: ConversationSummary[]): ConversationSummary[] {
    const pinned = list.filter((c) => c.pinned)
    const unpinned = list.filter((c) => !c.pinned)
    pinned.sort((a, b) => b.updatedAt - a.updatedAt)
    unpinned.sort((a, b) => b.updatedAt - a.updatedAt)
    return [...pinned, ...unpinned]
  }
  const sortedConversations = computed(() => pinnedFirst(conversations.value))
  const sortedHubConversations = computed(() => pinnedFirst(hubConversations.value))

  /**
   * A conversation's summary, from the shown space's list, the Hub's, or the
   * list of the hidden space whose chat it is (its turns keep streaming).
   */
  function summaryOf(conversationId: string | null): ConversationSummary | undefined {
    if (!conversationId) return undefined
    const find = (list: ConversationSummary[] | undefined): ConversationSummary | undefined =>
      list?.find((c) => c.id === conversationId)
    const home = convSpace.get(conversationId)
    return (
      find(conversations.value) ??
      find(hubConversations.value) ??
      (home ? find(spaceSlotsByChat.peek(home)?.conversations) : undefined)
    )
  }

  function toggleSidebar(): void {
    sidebarOpen.value = !sidebarOpen.value
  }

  /**
   * Threads left open across a PM-root change. Their rows stay in the old root's
   * chat.db and main keeps routing their writes there, but while they are open
   * their summaries stay in the list: the tab title, header, rename, pin, the
   * per-message summary patch and PanelHost's re-add check all look them up
   * there. Once a thread is no longer held, the next reload drops it and it is
   * found under its own root again.
   */
  const carriedOverIds = new Set<string>()

  function withCarriedOver(
    fetched: ConversationSummary[],
    current: ConversationSummary[]
  ): ConversationSummary[] {
    if (carriedOverIds.size === 0) return fetched
    const fetchedIds = new Set(fetched.map((c) => c.id))
    for (const id of carriedOverIds) {
      if (fetchedIds.has(id) || !convStates.has(id)) carriedOverIds.delete(id)
    }
    return [...fetched, ...current.filter((c) => carriedOverIds.has(c.id))]
  }

  /** Fetch one db's summaries, pruning it to `chat.maxConversations` first. */
  async function fetchSummaries(scope: ChatScope): Promise<ConversationSummary[]> {
    const fetched = await window.api.chatListConversationSummaries(scope)
    const maxConversations = settingsStore.get('chat.maxConversations') as number
    if (maxConversations > 0 && fetched.length > maxConversations) {
      const pruned = await window.api.chatPruneConversations(maxConversations, scope)
      if (pruned > 0) return window.api.chatListConversationSummaries(scope)
    }
    return fetched
  }

  /**
   * Reload both lists: the shown space's (only while a project is open, since
   * with none main's default db is the Hub's) and the Hub's. Main answers for
   * the visible space, so the list lands in the space shown when it was asked.
   */
  async function loadConversations(): Promise<void> {
    const spaceId = shownSpaceId.value
    const slot = spaceSlotsByChat.for(spaceId)
    const isInitialLoad = slot.conversations.length === 0 && hubConversations.value.length === 0
    if (isInitialLoad) conversationsLoading.value = true
    try {
      const [space, hub] = await Promise.all([
        useAppStore().currentProject ? fetchSummaries('space') : [],
        fetchSummaries('hub')
      ])
      slot.conversations = withCarriedOver(space, slot.conversations)
      if (spaceId) for (const c of space) convSpace.set(c.id, spaceId)
      hubConversations.value = hub
      for (const c of hub) hubConvIds.add(c.id)
      // Once the active DB returns summaries for these conversations, they are
      // writable again (e.g. a project was reopened or recovered).
      for (const c of space) {
        droppedConvIds.delete(c.id)
        closedSpaceConvIds.delete(c.id)
      }
      for (const c of hub) {
        droppedConvIds.delete(c.id)
        closedSpaceConvIds.delete(c.id)
      }
    } catch (err) {
      console.error('[chat-sidebar] failed to load conversations:', err)
      if (isInitialLoad) {
        slot.conversations = []
        hubConversations.value = []
      }
    } finally {
      if (isInitialLoad) conversationsLoading.value = false
    }
  }

  async function renameConversation(conversationId: string, title: string): Promise<void> {
    const conv = summaryOf(conversationId)
    if (!conv) return
    const oldTitle = conv.title
    const wasManuallSet = conv.titleManuallySet
    conv.title = title
    conv.titleManuallySet = true
    try {
      const res = await runConvWrite(conversationId, 'Renaming chat', () =>
        window.api.chatUpdateConversation(conversationId, {
          title,
          titleManuallySet: true
        })
      )
      if (res === null) {
        conv.title = oldTitle
        conv.titleManuallySet = wasManuallSet
      }
    } catch (err) {
      conv.title = oldTitle
      conv.titleManuallySet = wasManuallSet
      reportPersistFailure('rename chat')(err)
    }
  }

  async function togglePin(conversationId: string): Promise<void> {
    const conv = summaryOf(conversationId)
    if (!conv) return
    const newPinned = !conv.pinned
    conv.pinned = newPinned
    try {
      const res = await runConvWrite(conversationId, 'Pinning chat', () =>
        window.api.chatUpdateConversation(conversationId, { pinned: newPinned })
      )
      if (res === null) {
        conv.pinned = !newPinned
      }
    } catch (err) {
      conv.pinned = !newPinned
      reportPersistFailure('pin chat')(err)
    }
  }

  async function deleteConversation(conversationId: string): Promise<void> {
    const callEpoch = spaceEpoch
    const hadLocalConv = convStates.has(conversationId) || summaryOf(conversationId) !== undefined
    // Tear down any live stream/terminal session for this conversation.
    const state = convStates.get(conversationId)
    if (state) {
      if (state.streamingTurnTerminalId) {
        window.api.claudeStreamEnd(conversationId)
      }
      if (state.activeTerminalId) {
        window.api.terminalKill({ id: state.activeTerminalId })
      }
    }
    if (persistentStreamConvIds.has(conversationId)) {
      window.api.claudeStreamEnd(conversationId)
      persistentStreamConvIds.delete(conversationId)
    }
    for (const [term, key] of terminalOwner) {
      if (key === conversationId) terminalOwner.delete(term)
    }
    convStates.delete(conversationId)
    useContextCardsStore().dropTray(conversationId)
    sessionEndStates.delete(conversationId)
    agentActivity.delete(conversationId)
    conversationTasks.delete(conversationId)
    // Otherwise the deleted session's `sessionStartedAt` lingers in the usage
    // store and the HUD timer keeps ticking from it under a fresh chat.
    useUsageStore().clearForConversation(conversationId)

    // Deleting the chat zone's own conversation closes its panel, which is the
    // one layout event that can hand the zone role (history sidebar) to another
    // group — see chatZoneTrace.ts. Record the delete before anything moves.
    traceChatZone({
      event: 'deleteConversation',
      api: dockviewApi.value,
      zoneConv: useLayoutStore().chatZoneConvId,
      data: {
        conv: conversationId,
        wasFocused: conversationId === _currentConvId.value,
        panelGroup: dockviewApi.value?.getPanel(chatPanelId(conversationId))?.group.api.id ?? null
      }
    })

    if (conversationId === _currentConvId.value) resetViewState(null)
    if (conversationId === _spaceConvId.value) {
      persistLastConversationId(null)
    }
    unfocus(conversationId)
    hubConvIds.delete(conversationId)

    const deleted = await window.api.chatDeleteConversation(conversationId)
    if (deleted === null) {
      handleDroppedWrite(conversationId, 'Deleting chat', callEpoch, hadLocalConv)
    } else {
      await loadConversations()
    }

    // The chat zone must never empty: closing its only chat drops the group and
    // the zone role (history sidebar) lands on another one. Put the replacement
    // in first; that swap also removes the deleted chat's panel. An open chat is
    // never taken over, so with every other conversation open this is a new one.
    const layout = useLayoutStore()
    if (layout.chatZoneConvId === conversationId) {
      const next = layout.unmountedConversationId() ?? (await createConversation())
      await layout.replaceChatZoneConversation(next)
    }
    closeConversationView(conversationId)
  }

  /**
   * Close the mounted view for a conversation without stopping its stream —
   * used after delete. A popped-out window is closed too. Repair-on-restore
   * already prunes snapshots whose conversation no longer exists.
   */
  function closeConversationView(conversationId: string): void {
    const id = chatPanelId(conversationId)
    const layout = useLayoutStore()
    if (layout.isPoppedOut(id)) {
      window.api.popoutClose(id).catch((err: unknown) => {
        console.warn('[chat:delete] could not close the popped-out chat window', err, { id })
      })
      layout.handlePopoutClosed(id)
    }
    const panel = dockviewApi.value?.getPanel(id)
    panel?.api.close()
  }

  /** Set of conversation IDs that currently have active streams or persistent sessions. */
  const streamingConversationIds = computed(() => {
    const ids = new Set<string>()
    for (const [key, state] of convStates) {
      if (key === DRAFT_KEY) continue
      if (state.activeTerminalId !== null || state.streamingTurnTerminalId !== null) ids.add(key)
    }
    for (const convId of persistentStreamConvIds) {
      ids.add(convId)
    }
    return ids
  })

  /**
   * Load a conversation's messages + composer selection into `convStates`
   * WITHOUT changing focus. Cold-loads from SQLite once; a no-op if the
   * conversation already has live state. Panels bound to a background
   * conversation call this so their state resolves to their own bucket instead
   * of falling back to the shared draft.
   */
  /**
   * Number of messages to load and render per page (WS20-9). Driven by
   * `chat.messageWindowSize`; falls back to the DB default for a missing or
   * nonsensical setting.
   */
  function messageWindowSize(): number {
    const raw = settingsStore.get('chat.messageWindowSize') as number
    const n = Math.floor(raw)
    return Number.isFinite(n) && n >= 1 ? n : CHAT_MESSAGES_PAGE_SIZE
  }

  /**
   * Wait out the writes still in flight for a conversation's loaded messages. A
   * reply's completion chain persists after its turn stops streaming, so a
   * reader of the DB (a thread's compaction) waits here first.
   */
  async function settleWritesFor(conversationId: string): Promise<void> {
    const messages = convStates.get(conversationId)?.messages ?? []
    await Promise.allSettled(messages.flatMap((m) => inflightPersist.get(m.id) ?? []))
  }

  /**
   * Re-read a loaded conversation's tail from the DB after main rewrote it (a
   * thread's compaction, spec-familiar-squad R25). Everything else in its state
   * stays. A conversation that isn't loaded, or is mid-turn, is left alone: the
   * next hydrate reads the new rows anyway. Writes in flight land first: one
   * whose message left memory would lose its place in the sort order.
   */
  async function reloadMessagesFor(conversationId: string): Promise<void> {
    const state = convStates.get(conversationId)
    if (!state?.hydrated || state.activeTerminalId || state.streamingTurnTerminalId) return
    await settleWritesFor(conversationId)
    if (state.activeTerminalId || state.streamingTurnTerminalId) return
    const page = await window.api.chatGetMessages(conversationId, { limit: messageWindowSize() })
    if (state.activeTerminalId || state.streamingTurnTerminalId) return
    state.messages = page.messages.map((p) => markRaw(toRuntimeMessage(p)))
    state.windowBaseSortOrder = page.messages[0]?.sortOrder ?? 0
    state.hasMoreOlder = page.hasMore
  }

  async function hydrateConversation(conversationId: string): Promise<void> {
    // Skip only when the state was truly hydrated (loaded from DB or minted
    // in-session). A bare placeholder from `ensureConvState` is `hydrated:
    // false`, so its presence no longer suppresses the DB load — that
    // false-positive was leaving opened conversations blank.
    if (convStates.get(conversationId)?.hydrated) return
    // WS20-3: flag the cold load so panels can show skeletons / spinners. The
    // hydrated short-circuit above means the flag never turns on for cached
    // conversations — no skeleton flash on a warm switch. The `finally` below
    // guarantees it resets on EVERY exit path (concurrent-winner early return,
    // normal completion, thrown IPC errors) so it can never stick true.
    ensureConvState(conversationId).hydrating = true
    // WS20-1 perf harness: conversation hydration cost (IPC read + runtime
    // mapping). Noop unless __kleronPerfMarks.enable() was called in dev.
    const endPerf = perfSpan('chat:hydrateConversation')
    try {
      // Check whether a persistent stream session is still alive so we can
      // reattach rather than orphan it.
      const alive = await window.api.claudeStreamIsAlive(conversationId).catch(() => false)
      // WS20-9: hydrate only the tail window, not the whole history. `hydrated`
      // now means "tail is in memory", not "everything is in memory" — older
      // pages arrive on demand via loadOlderMessages().
      const [page, conv] = await Promise.all([
        window.api.chatGetMessages(conversationId, { limit: messageWindowSize() }),
        window.api.chatGetConversation(conversationId)
      ])

      // Re-check after the awaits — a concurrent switch/hydrate may have won.
      // Gate on `hydrated` (not mere presence): the placeholder inserted by
      // `ensureConvState` on panel open is always present here.
      if (convStates.get(conversationId)?.hydrated) {
        endPerf()
        return
      }

      const state = ensureConvState(conversationId)
      // DB-loaded messages are already complete — keep them out of the reactive
      // graph entirely (WS20-10) rather than proxying full histories per thread.
      state.messages = page.messages.map((p) => markRaw(toRuntimeMessage(p)))
      // Oldest loaded message's sortOrder anchors both the index offset and the
      // older-page cursor. Empty page → 0 (a fresh thread grows from sortOrder 0).
      state.windowBaseSortOrder = page.messages[0]?.sortOrder ?? 0
      state.hasMoreOlder = page.hasMore
      state.loadingOlder = false
      // Restore the pinned working directory (WS19-14). Legacy rows persist null —
      // the composer then falls back to the live default via cwdFor().
      state.cwd = conv?.cwd ?? null
      // Resolve which brand's slot to restore into the legacy "last-run" fields:
      // prefer the conversation's pinned composer selection's brand, falling
      // back to the legacy 'claude' key so rows persisted before sessionIds was
      // brand-keyed still resume. See the `sessionIds` doc on ChatSession.
      const rawSessionIds = conv?.sessionIds ?? {}
      const composerAgentId = conv?.composerSelection?.agentId
      const hydrateBrand = composerAgentId ? getAgentById(composerAgentId)?.brand : undefined
      // resolvedBrand mirrors resolvedSessionId's own fallback exactly — when
      // hydrateBrand's slot is empty and this falls through to the legacy
      // `claude` key, the brand attributed to that session id must follow it
      // to 'claude' too, or a later setClaudeSessionId call would attribute
      // the next event to hydrateBrand's slot while holding a claude session id.
      const hasBrandSlot = Boolean(hydrateBrand && rawSessionIds[hydrateBrand])
      const resolvedSessionId =
        (hasBrandSlot && rawSessionIds[hydrateBrand!]) || rawSessionIds.claude
      const resolvedBrand: AgentBrand | undefined = hasBrandSlot
        ? hydrateBrand
        : rawSessionIds.claude
          ? 'claude'
          : undefined
      const resolvedAgentId =
        (hasBrandSlot && rawSessionIds[`${hydrateBrand}AgentId`]) || rawSessionIds.claudeAgentId
      if (alive && resolvedSessionId) {
        // Stream process is still running — preserve chatSession for reattach.
        state.chatSession = {
          claudeSessionId: resolvedSessionId,
          agentId: resolvedAgentId,
          brand: resolvedBrand,
          sessionIds: rawSessionIds
        }
        persistentStreamConvIds.add(conversationId)
      } else {
        state.chatSession = resolvedSessionId
          ? {
              claudeSessionId: resolvedSessionId,
              agentId: resolvedAgentId,
              brand: resolvedBrand,
              sessionIds: rawSessionIds
            }
          : { sessionIds: rawSessionIds }
      }
      // Restore composer agent/effort. FAFO and Fresh stay off (reload-ephemeral).
      if (conv?.composerSelection) {
        state.agentId = conv.composerSelection.agentId
        state.effort = parseEffort(conv.composerSelection.effort)
        ensureModelsForAgent(state.agentId)
      }
      state.fafoMode = false
      state.freshMode = false
      state.hydrated = true
      // Backfill retained subagent cards this conversation's messages can't carry
      // themselves (parts are insert-only; a subagent often finishes after its
      // spawning message was persisted). Lazy call, not a top-level `useXStore()`,
      // to break the chat↔backgroundTasks import cycle — same shape as chat↔layout.
      void useBackgroundTasksStore().hydrateConversation(conversationId)
      if (alive) await replayActiveTurn(conversationId)
      endPerf()
    } finally {
      const s = convStates.get(conversationId)
      if (s) s.hydrating = false
    }
  }

  /**
   * Fetch the next older page of messages and prepend it to the loaded window
   * (WS20-9). No-op when the conversation has no older messages or a fetch is
   * already in flight. The oldest loaded message's persisted sortOrder is the
   * exclusive cursor; after prepending, `windowBaseSortOrder` advances to the
   * new oldest message so both the index offset and the next cursor stay
   * correct. Scroll anchoring is the caller's job (Chat.vue).
   */
  async function loadOlderMessages(conversationId: string | null): Promise<void> {
    if (!conversationId) return
    const state = convStates.get(conversationId)
    if (!state || !state.hasMoreOlder || state.loadingOlder) return
    state.loadingOlder = true
    try {
      const page = await window.api.chatGetMessages(conversationId, {
        limit: messageWindowSize(),
        beforeSortOrder: state.windowBaseSortOrder
      })
      const s = convStates.get(conversationId)
      if (!s) return
      if (page.messages.length > 0) {
        // Older-page messages are historical — freeze them too (WS20-10).
        s.messages.unshift(...page.messages.map((p) => markRaw(toRuntimeMessage(p))))
        s.windowBaseSortOrder = page.messages[0].sortOrder
      }
      s.hasMoreOlder = page.hasMore
    } catch (err) {
      console.error('[chat] failed to load older messages', err)
    } finally {
      const s = convStates.get(conversationId)
      if (s) s.loadingOlder = false
    }
  }

  /**
   * Palette-driven "Show earlier messages" signal (WS20-9). The command palette
   * can't run the focused Chat panel's anchored scroll directly, so it bumps
   * this and the panel bound to `convId` watches it and runs its own anchored
   * loadOlderMessages. Carries an incrementing `n` so repeat requests re-fire.
   */
  const showEarlierSignal = ref<{ convId: string; n: number } | null>(null)
  function requestShowEarlier(convId: string | null): void {
    if (!convId) return
    showEarlierSignal.value = { convId, n: (showEarlierSignal.value?.n ?? 0) + 1 }
  }

  /**
   * "Open this chat at a message" request from a `chat_search` hit. Opening a
   * conversation mounts or swaps its panel asynchronously, so the target waits
   * here until the panel showing `convId` takes it and scrolls to it.
   */
  const revealMessageRequest = ref<{ convId: string; messageId: string } | null>(null)
  function requestRevealMessage(convId: string, messageId: string): void {
    revealMessageRequest.value = { convId, messageId }
  }
  function takeRevealMessage(convId: string | null): string | null {
    const req = revealMessageRequest.value
    if (!req || req.convId !== convId) return null
    revealMessageRequest.value = null
    return req.messageId
  }

  /** Whether older (unloaded) messages exist below this conversation's window (WS20-9). */
  function hasMoreOlderFor(convId: string | null): boolean {
    return readState(convId).hasMoreOlder
  }

  /** Whether a "Show earlier messages" fetch is in flight for this conversation (WS20-9). */
  function loadingOlderFor(convId: string | null): boolean {
    return readState(convId).loadingOlder
  }

  async function switchConversation(conversationId: string): Promise<void> {
    if (conversationId === _currentConvId.value) return

    // If the target already has live state (it was open / streaming in the
    // background) just refocus it — its messages and stream pointers are intact.
    await hydrateConversation(conversationId)

    _currentConvId.value = conversationId
    notifyScroll()
    rememberFocus(conversationId)
    // A focus flip during the await (going to the Hub from a space) sweeps
    // `evictStaleConversations` before this target is anyone's focus, so a
    // thread only a popover had loaded can be dropped mid-switch. Now that it
    // is focused it's safe from the sweep: load it again if it went.
    if (!convStates.get(conversationId)?.hydrated) await hydrateConversation(conversationId)
  }

  function startNewChat(): void {
    // Focus a fresh draft. Background conversations keep their live state (and
    // any in-flight stream) in `convStates` — Fresh is pure focus change.
    resetViewState(null)
    _currentConvId.value = null
    rememberFocus(null)
  }

  // ── App-level initialization (called once from App.vue) ────────────────
  let _initialized = false

  /**
   * Run `fn` once the browser is idle after first paint (WS20-11). Used to keep
   * the deferred boot-hydrate off the startup critical path. Prefers
   * `requestIdleCallback` (with a hard deadline so it can't be starved
   * indefinitely) and falls back to a short timer where it's unavailable.
   */
  function scheduleIdle(fn: () => void): void {
    const ric = (
      window as unknown as {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      }
    ).requestIdleCallback
    if (typeof ric === 'function') ric(fn, { timeout: 2000 })
    else setTimeout(fn, 200)
  }

  async function init(): Promise<void> {
    if (_initialized) return
    _initialized = true

    useOllamaModels().listInstalled()
    for (const brand of catalogBrands()) useCatalogModels(brand).listModels()
    // Antigravity discovery is lazy by default (avoiding a ~120MB LS spawn on startup),
    // but if the user's sticky composer selection is an Antigravity agent, load eagerly.
    const sticky = stickyComposerSelection()
    ensureModelsForAgent(sticky.agentId)
    // Otherwise only probe the install, so pickers can reserve the slot.
    if (!sticky.agentId?.startsWith(ANTIGRAVITY_AGENT_PREFIX)) {
      void useAntigravityModels().checkInstalled()
    }
    loadSlashCommands()

    // Populate conversation summaries up front so anything that derives from
    // them (e.g. the Agents panel's run titles) works even if the chat sidebar
    // has never mounted. Not awaited — init() should not block on it.
    loadConversations()

    // Clean up persistent stream state when a session ends via idle timeout.
    // Finalize the turn regardless of focus so a backgrounded stream can't leave
    // a stuck spinner.
    window.api.onStreamIdleEnd((payload) => {
      const { conversationId, terminalId } = payload
      if (closedSpaceConvIds.has(conversationId)) return
      const state = convStates.get(conversationId)
      if (state && state.streamingTurnTerminalId === terminalId) {
        completeAgentMessage(terminalId, true, 'idle-timeout')
      } else {
        persistentStreamConvIds.delete(conversationId)
        recordSessionEnd(conversationId, 'idle-timeout')
        // Backgrounded idle session (no active turn to finalize) — still stop
        // its lifetime timer so a refocus doesn't show a dead session ticking.
        useUsageStore().endSessionTimer(terminalId)
      }
    })

    // A blocking Kleron MCP interaction (kleron_ask_user etc.) timed out or
    // was cancelled main-side — drop the dead question card so it doesn't
    // linger awaiting an answer the agent will never receive.
    window.api.onKleronMcpInteractionCancelled(({ conversationId, requestId }) => {
      dropPermission(conversationId, requestId)
    })

    const appStore = useAppStore()
    watch(
      () => appStore.currentProject?.path,
      () => loadSlashCommands()
    )

    // A PM-root change re-scopes the chat db in main. Show the new root's
    // chats, keeping the threads open right now, which carry on saving to
    // their own root.
    useWorkspaceStore().onPmRootChange(() => {
      for (const convId of convStates.keys()) {
        if (convId === DRAFT_KEY || isExecutorSessionId(convId) || hubConvIds.has(convId)) continue
        carriedOverIds.add(convId)
      }
      void loadConversations()
    })

    // Only the space's focus is restored, and only with a project open. The Hub
    // chat always starts on a fresh blank slate; its threads are in its sidebar.
    if (appStore.currentProject) {
      const lastId = (await window.api.storeGet('chat.lastConversationId')) as string | null
      if (lastId) {
        try {
          const conv = await window.api.chatGetConversation(lastId)
          if (conv) {
            // WS20-11: focus the thread now so the panel paints its warm
            // skeleton (title + last-message preview from the already-loaded
            // summary), but defer the windowed history read to the next idle
            // tick. Keeps time-to-interactive shell independent of the last
            // conversation's size and stops the SQLite message read from
            // contending with boot IPC. (`chatGetConversation` above is a cheap
            // single-row read — kept so a deleted thread never paints a ghost.)
            _spaceConvId.value = lastId
            ensureConvState(lastId).hydrating = true
            notifyScroll()
            scheduleIdle(() => {
              // Focus may have moved before idle fired (fresh chat, another
              // thread opened) — only hydrate if this thread is still focused;
              // otherwise clear the skeleton flag and leave it for its own open.
              if (_spaceConvId.value !== lastId) {
                const s = convStates.get(lastId)
                if (s && !s.hydrated) s.hydrating = false
                return
              }
              const endBoot = perfSpan('chat:bootHydrate')
              void hydrateConversation(lastId).finally(endBoot)
            })
          }
        } catch {
          // Conversation may have been deleted — ignore
        }
      }
    }
  }

  // Register space lifecycle handling (WS35-11). A switch keeps every space's
  // threads: a hidden space's turns keep streaming into their own states.
  const lifecycle = useProjectLifecycle()
  // Repopulate summaries on every open and show so derived views (Agents panel
  // titles) are correct without depending on the chat sidebar mounting. Hub
  // chats stay in the Hub's db when a space opens (spec-hub, open question 2);
  // moving one into a space will be an explicit action.
  lifecycle.onSpaceOpen(() => loadConversations())
  lifecycle.onSpaceShow((next) => {
    if (next) void loadConversations()
  })
  lifecycle.onSpaceClose((spaceId) => {
    // A DB write that started before this close is an expected teardown drop.
    spaceEpoch += 1
    // The Hub chat and the other spaces outlive it: drop only its threads.
    const owned = (key: string): boolean => convSpace.get(key) === spaceId
    // A tab left showing one of its chats stays read-only until it reopens
    // (`loadConversations` clears the mark).
    for (const [key, sid] of convSpace) if (sid === spaceId) closedSpaceConvIds.add(key)
    for (const [key, state] of [...convStates]) {
      if (!owned(key)) continue
      // Main ended its agent sessions (WS35-15). A turn on a PTY is killed here.
      if (state.activeTerminalId) window.api.terminalKill({ id: state.activeTerminalId })
      convStates.delete(key)
    }
    for (const [term, key] of [...terminalOwner]) {
      if (!owned(key)) continue
      terminalOwner.delete(term)
      pendingParts.delete(term)
    }
    if (pendingParts.size === 0 && flushRafId !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(flushRafId)
      flushRafId = null
    }
    for (const key of [...persistentStreamConvIds]) {
      if (owned(key)) persistentStreamConvIds.delete(key)
    }
    for (const map of [sessionEndStates, agentActivity, conversationTasks]) {
      for (const key of [...map.keys()]) if (owned(key)) map.delete(key)
    }
    if (!convStates.has(DRAFT_KEY)) convStates.set(DRAFT_KEY, newConversationState())
    if (shownSpaceId.value === null) carriedOverIds.clear()
    spaceSlotsByChat.drop(spaceId)
  })

  return {
    messages,
    scrollGeneration,
    selectedAgent,
    selectedEffort,
    fafoMode,
    fafoAllowed,
    freshMode,
    agentConfigFor,
    modelLabel,
    agentForBrand,
    effortFor,
    fafoFor,
    boundedEffort,
    effectiveEffortFor,
    effortOptionsFor,
    freshFor,
    setComposerAgent,
    setComposerEffort,
    setFafoFor,
    setFreshFor,
    hydrateConversation,
    settleWritesFor,
    reloadMessagesFor,
    activeTerminalId,
    streamingTurnTerminalId,
    isStreaming,
    persistentStreamConvIds,
    isReplayingHistory,
    replayTerminalId,
    lastSubmittedPrompt,
    chatSession,
    slashCommands,
    getSkillSuggestionsFor,
    clearSkillSuggestions,
    setPreserveSkillSuggestions,
    addMessage,
    startAgentMessage,
    ensureResumeMessage,
    setBackgroundWaiting,
    stopParkedTurn,
    getWaitingTasksFor,
    setLastSubmittedPromptFor,
    usageTerminalIdFor,
    conversationBrand,
    tabStatusFor,
    conversationsNeedingInput,
    appendPart,
    completeAgentMessage,
    recordPermissionDecision,
    setSelectedAgent,
    bindChatWorktree,
    unbindChatWorktree,
    setClaudeSessionId,
    clearChat,
    removeLastTurn,
    stopCurrentTurn,
    loadSlashCommands,
    currentConversationId,
    hubConversationId,
    spaceConversationId,
    spaceConversationIdFor,
    spaceOfConversation,
    runningTurnsIn,
    setCurrentConversation,
    ensureConversation,
    createConversation,
    persistMessage,
    isReadOnlyFor,
    runConvWrite,
    reportPersistFailure,
    sidebarOpen,
    conversations,
    hubConversations,
    sortedHubConversations,
    summaryOf,
    inHub,
    conversationsLoading,
    sortedConversations,
    toggleSidebar,
    loadConversations,
    togglePin,
    renameConversation,
    deleteConversation,
    streamingConversationIds,
    getSessionStatus,
    clearSessionEndState,
    endSession,
    hasActiveTerminal,
    convIdForTerminal,
    agentActivity,
    switchConversation,
    startNewChat,
    // Permission requests (can_use_tool)
    focusedPermissions,
    focusedTasks,
    getMessagesFor,
    lastAgentMessageIdFor,
    retryTargetIdFor,
    isPlanPartLive,
    isStreamingFor,
    isLoadedFor,
    stopCountFor,
    isHydratingFor,
    loadOlderMessages,
    hasMoreOlderFor,
    loadingOlderFor,
    showEarlierSignal,
    requestShowEarlier,
    revealMessageRequest,
    requestRevealMessage,
    takeRevealMessage,
    getChatSessionFor,
    getPermissionsFor,
    getTasksFor,
    addMessageTo,
    // Message queue (WS10-4)
    getQueueFor,
    enqueueMessage,
    isQueuePaused,
    setQueuePaused,
    beginQueueDispatch,
    endQueueDispatch,
    idleQueuedConversationIds,
    dequeueMessage,
    takeQueued,
    removeQueued,
    clearQueue,
    queuePushRequest,
    requestQueuePush,
    ensureConvState,
    ensureViewState,
    cwdFor,
    setConversationCwd,
    resolveDefaultCwd,
    draftFor,
    setDraftFor,
    pinnedCardsFor,
    ingestTaskCreate,
    ingestTaskUpdate,
    ingestPermissionRequest,
    ingestStreamEvent,
    ingestAgentConfig,
    agentReportedConfigFor,
    applyAgentTitle,
    maybeAutoTitle,
    respondToPermission,
    decidePermission,
    allowPermission,
    denyPermission,
    choosePermissionOption,
    answerQuestions,
    isInteractionDetached,
    clearPermissions,
    focusedPermissionMode,
    permissionModeFor,
    setPermissionModeFor,
    syncPermissionMode,
    cyclePermissionMode,
    canCycleEffort,
    cycleEffort,
    toggleFafo,
    toggleFresh,
    agentPickerRequest,
    requestAgentPicker,
    allowFocusedPermission,
    denyFocusedPermission,
    allowFocusedAlways,
    addAlwaysAllowTool,
    clearAlwaysAllowTools,
    isHttpAgenticConv,
    init
  }
})

function toRuntimeMessage(p: PersistedChatMessage): ChatMessage {
  return {
    id: p.id,
    role: p.role,
    content: p.content,
    displayContent: p.displayContent ?? undefined,
    timestamp: p.timestamp,
    terminalId: p.terminalId ?? undefined,
    agentLabel: p.agentLabel ?? undefined,
    agentIcon: p.agentIcon ?? undefined,
    parts: p.parts.length ? p.parts : undefined
  }
}

/** Build a plain-text summary from parts for the flat `content` field. */
function buildFlatContent(parts: ChatMessagePart[]): string {
  return parts
    .map((p) => {
      switch (p.type) {
        case 'text':
          return p.text
        case 'multiple-choice':
          return p.choices.map((c) => `${c.key}) ${c.text}`).join(' / ')
        case 'binary-choice':
          return ''
        case 'plan':
          return p.content
        case 'diff-card': {
          if (p.baseMissing) return '[Changes unavailable: starting commit no longer in repo]'
          const total =
            p.files.reduce((s, f) => s + f.additions + f.deletions, 0) +
            (p.omitted ? p.omitted.additions + p.omitted.deletions : 0)
          const n = p.files.length + (p.omitted?.files ?? 0)
          return `[${n} file${n === 1 ? '' : 's'} changed, ${total} modifications]`
        }
        case 'artifact':
          return `[Artifact: ${p.title} (${p.artifactType}, v${p.version})]`
        case 'error':
          return p.text
        case 'image':
        case 'kanban-card':
        case 'context-card':
        case 'thinking':
        case 'tool-use':
        case 'tool-result':
        case 'squad-job-line':
        case 'squad-route':
          return ''
      }
    })
    .filter(Boolean)
    .join('\n\n')
}

async function injectDiffCard(
  terminalId: string,
  msg: import('../types').ChatMessage,
  allMessages: import('../types').ChatMessage[],
  streamCwd?: string
): Promise<void> {
  const terminalStore = useTerminalStore()
  const tab = terminalStore.allTabs.find((t) => t.id === terminalId)

  // Resolve the baseline + cwd from two possible sources:
  //  - One-shot (PTY) sessions carry both on the TerminalTab.
  //  - Stream sessions (persistent Claude + every HTTP-agentic brand) have no
  //    tab, so recover the cwd from the caller and the baseline from the user
  //    message that triggered this turn (captured at submit time in onSubmit).
  // Without this fallback the diff card was silently dead for every stream
  // session, because `allTabs.find(stream:<convId>)` never matched a tab.
  let baselineSha: string | undefined
  let untrackedBaseline: string[] | undefined
  let cwd: string | undefined

  if (tab) {
    // Prefer the per-message baseline (set at user submit time) over the
    // tab-level baseline so sequential one-shot turns each show only their
    // own changes.
    const userMsg = tab.userMsgId ? allMessages.find((m) => m.id === tab.userMsgId) : undefined
    baselineSha = userMsg?.baselineSha ?? tab.baselineSha
    untrackedBaseline = userMsg?.untrackedBaseline ?? tab.untrackedBaseline
    cwd = tab.cwd
  } else {
    const idx = allMessages.indexOf(msg)
    const triggering = (idx >= 0 ? allMessages.slice(0, idx) : allMessages)
      .filter((m) => m.role === 'user')
      .at(-1)
    baselineSha = triggering?.baselineSha
    untrackedBaseline = triggering?.untrackedBaseline
    cwd = streamCwd
  }

  if (!baselineSha || !cwd) return

  try {
    // Files already dirty before the agent ran are excluded in main, before the
    // card's size caps apply, so only changes the agent made are shown.
    const result = await window.api.gitDiffPatch(baselineSha, cwd, untrackedBaseline)
    if (result.baseMissing) {
      if (!msg.parts) msg.parts = []
      // The baseline commit is gone (deleted worktree, rewritten history), so
      // there's no diff to show. Push an empty card that explains why rather
      // than dropping it without a word.
      msg.parts.push({ type: 'diff-card', baselineSha, cwd, files: [], baseMissing: true })
      msg.content = buildFlatContent(msg.parts)
      return
    }
    const { files, omitted } = result
    if (files.length === 0 && !omitted) return

    if (!msg.parts) msg.parts = []
    msg.parts.push({
      type: 'diff-card',
      baselineSha,
      cwd,
      files,
      ...(omitted ? { omitted } : {})
    })
    msg.content = buildFlatContent(msg.parts)
  } catch (err) {
    console.warn('[diff-card] failed to capture diff:', err)
  }
}

/**
 * If a completed message contains an `ExitPlanMode` tool-use part, collapses it
 * into a single `plan` card.
 *
 * Claude Code plan mode is the source of truth here: when the agent finishes
 * planning it calls `ExitPlanMode`, whose `plan` argument is the full planning
 * markdown and whose `planFilePath` argument points at the plan file the agent
 * wrote under `~/.claude/plans/`. We read the plan from `toolInput.plan` and
 * keep `planFilePath` so "Open in Markdown" / `enhancePlanContent` can load the
 * on-disk document.
 *
 * Crucially this keys on `ExitPlanMode` ALONE — it does NOT require a matching
 * `EnterPlanMode`. Plan mode spans multiple turns (enter + research in one turn,
 * `ExitPlanMode` in a later turn), and each turn is a separate message, so the
 * boundaries never co-occur in one message. The old Enter→Exit pairing could
 * therefore never match, which is why the card fell back to stitching the
 * agent's reasoning text — the "thought spam" that wasn't a real plan.
 */
export function injectPlanPart(
  msg: import('../types').ChatMessage,
  handledLive = false,
  decision?: 'approved' | 'rejected'
): void {
  if (!msg.parts) return
  if (msg.parts.some((p) => p.type === 'plan')) return

  const exitIdx = msg.parts.findIndex((p) => p.type === 'tool-use' && p.toolName === 'ExitPlanMode')
  if (exitIdx === -1) return

  const exitPart = msg.parts[exitIdx]
  // An ExitPlanMode call that errored (e.g. "a blocking interaction is already
  // awaiting the user") never reached the user. Leave the raw tool call and its
  // error as the record rather than offering an approval for a dead request.
  const exitCallId = exitPart.type === 'tool-use' ? exitPart.callId : undefined
  if (
    exitCallId &&
    msg.parts.some((p) => p.type === 'tool-result' && p.callId === exitCallId && p.isError)
  ) {
    return
  }
  const toolInput = exitPart.type === 'tool-use' ? exitPart.toolInput : undefined
  const planFromTool = typeof toolInput?.plan === 'string' ? (toolInput.plan as string).trim() : ''
  const planFilePath =
    typeof toolInput?.planFilePath === 'string' ? (toolInput.planFilePath as string) : undefined

  // The ExitPlanMode tool part (plus an EnterPlanMode part if one happens to share
  // this message, and the Write that produced the plan file) collapse together —
  // collect their indices for removal.
  const removed = new Set<number>([exitIdx])
  msg.parts.forEach((p, i) => {
    if (p.type !== 'tool-use') return
    if (p.toolName === 'EnterPlanMode') removed.add(i)
    if (planFilePath && p.toolName === 'Write' && p.filePath === planFilePath) removed.add(i)
  })

  // When plan mode is engaged, ExitPlanMode arrives as a `can_use_tool` request and
  // the live permission card above the composer is the approval surface. Once the
  // user decides, collapse the raw plan tool parts into a single LOCKED plan card
  // recording that decision: it stays visible as a transcript record but is
  // non-interactive (status != 'pending' hides the Approve/Reject buttons), so it
  // can never be re-approved when this bubble is frozen mid-turn. Without a
  // decision (pending live card still owns approval) append no card and just strip
  // the raw parts. (Preamble/other text in the message is preserved either way.)
  if (handledLive) {
    const kept = msg.parts.filter((_, i) => !removed.has(i))
    if (decision && (planFromTool || planFilePath)) {
      kept.push({
        type: 'plan',
        content: planFromTool,
        filePath: planFilePath,
        status: decision
      })
    }
    msg.parts = kept
    msg.content = buildFlatContent(msg.parts)
    return
  }

  // Legacy fallback (plan mode never engaged, so no can_use_tool fired): there is
  // no live card, so render an approvable plan card inline. Without an authoritative
  // plan (tool input) or a file to read it from there is nothing real to show.
  if (!planFromTool && !planFilePath) return

  const planPart: ChatMessagePart = {
    type: 'plan',
    content: planFromTool,
    // The on-disk plan file is the same document; keep it so the card can open
    // it in Markdown and enhancePlanContent can backfill if `plan` was empty.
    filePath: planFilePath,
    status: 'pending'
  }

  // Append the plan card at the end so preamble/post-plan text renders above it.
  msg.parts = [...msg.parts.filter((_, i) => !removed.has(i)), planPart]
  msg.content = buildFlatContent(msg.parts)
}

/**
 * If the plan part has a filePath (written by the agent during plan mode),
 * read the file and replace the plan card's content with the actual document.
 */
async function enhancePlanContent(msg: import('../types').ChatMessage): Promise<void> {
  const planPart = msg.parts?.find(
    (p): p is Extract<ChatMessagePart, { type: 'plan' }> => p.type === 'plan'
  )
  if (!planPart?.filePath) return

  try {
    const fileContent = await window.api.fsReadFile(planPart.filePath)
    if (fileContent && fileContent.length > planPart.content.length) {
      planPart.content = fileContent
      msg.content = buildFlatContent(msg.parts!)
    }
  } catch {
    // File may not exist yet or was deleted — keep the summary text
  }
}

/**
 * Returns true if the preamble looks like an agent prompting for a choice —
 * i.e. its last non-blank line ends with `?` or `:`. An empty preamble fails.
 *
 * This is the primary signal that distinguishes a real MCQ from an ordinary
 * lettered/numbered list (status updates, plans, summaries, step lists).
 */
function preambleLooksLikePrompt(preamble: string): boolean {
  const trimmed = preamble.trim()
  if (!trimmed) return false
  // Real MCQ prompts are short and focused. Long preambles are model reasoning
  // dumps where a self-directed question (ending with ? or :) triggers a false
  // positive. 800 chars / 15 non-blank lines is generous for legitimate prompts.
  const nonBlankLines = trimmed.split('\n').filter((l) => l.trim())
  if (trimmed.length > 800 || nonBlankLines.length > 15) return false
  const lastLine = nonBlankLines[nonBlankLines.length - 1] ?? ''
  return /[?:]\s*$/.test(lastLine.trim())
}

/**
 * Detects a multiple-choice list at the *end* of the text.
 *
 * Strategy: find every line that starts with an MCQ prefix (A) / A. / 1) / 1.)
 * and check whether they form a sequential key series (A→B→C or 1→2→3).
 * Each item's text runs from its prefix to the line before the next item (or end).
 *
 * Guardrails to avoid matching ordinary lists:
 *  - The preamble must end with `?` or `:` (`preambleLooksLikePrompt`).
 *  - There must be no significant content after the last item.
 *  - Numeric lists (1./2./3.) are held to a stricter bar (≤4 short, single-line
 *    items) since they're far more often used as ordinary ordered lists.
 */
type MCQResult = {
  preamble: string
  choices: Array<{ key: string; text: string }>
  trailing?: string
}

function extractMCQ(text: string): MCQResult | null {
  const lines = text.trimEnd().split('\n')

  // Find all line indices that start an MCQ item
  const ITEM_START = /^([A-Z]|\d+)[.)]\s+\S/
  const itemLineIndices: number[] = []
  for (let i = 0; i < lines.length; i++) {
    if (ITEM_START.test(lines[i].trimStart())) {
      itemLineIndices.push(i)
    }
  }

  // Fallback: single-line inline format like "A) foo / B) bar / C) baz"
  if (itemLineIndices.length < 2) {
    return extractInlineMCQ(lines)
  }

  if (itemLineIndices.length > 6) return null

  // Extract the key from each item's first line
  const keyRe = /^([A-Z]|\d+)[.)]\s+/
  const keys = itemLineIndices.map((li) => {
    const m = lines[li].trimStart().match(keyRe)
    return m ? m[1] : ''
  })

  // Verify keys form a sequential series
  const allLetters = keys.every((k) => /^[A-Z]$/.test(k))
  const allNumbers = keys.every((k) => /^\d+$/.test(k))
  if (!allLetters && !allNumbers) return null

  if (allLetters) {
    const base = keys[0].charCodeAt(0)
    if (!keys.every((k, i) => k.charCodeAt(0) === base + i)) return null
  } else {
    const base = parseInt(keys[0])
    if (!keys.every((k, i) => parseInt(k) === base + i)) return null
  }

  // After the last item there may be a short instruction line ("Reply with the
  // letter…"). We allow a small trailing block and preserve it as a separate
  // text part, but reject anything substantial — that's a strong signal this
  // is a regular list, not a prompt. The previous data-loss bug (silently
  // dropping trailing content) is also fixed by surfacing it via `trailing`.
  const lastItemStart = itemLineIndices[itemLineIndices.length - 1]
  let trailingStart = -1
  for (let i = lastItemStart + 1; i < lines.length; i++) {
    if (!lines[i].trim()) {
      // First blank line after the last item ends the item's continuation block.
      // Anything non-blank past this point is trailing content.
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j].trim()) {
          trailingStart = j
          break
        }
      }
      break
    }
  }

  let trailing: string | undefined
  if (trailingStart !== -1) {
    const trailingLines = lines.slice(trailingStart).filter((l) => l.trim())
    const trailingText = lines.slice(trailingStart).join('\n').trim()
    // Trailing must be short and prose-like — no nested lists, no paragraphs.
    if (trailingLines.length > 3) return null
    if (trailingText.length > 300) return null
    if (/^([A-Z]|\d+)[.)]\s+\S/m.test(trailingText)) return null
    trailing = trailingText
  }

  // Extract each item's full text (first line prefix stripped + any continuation lines)
  const choices = itemLineIndices.map((startLine, i) => {
    const endLine = i < itemLineIndices.length - 1 ? itemLineIndices[i + 1] : lines.length
    const firstLine = lines[startLine].trimStart().replace(keyRe, '').trim()
    const continuationLines = lines
      .slice(startLine + 1, endLine)
      .map((l) => l.trim())
      .filter(Boolean)
    const text = [firstLine, ...continuationLines].join(' ').trim()
    return { key: keys[i], text }
  })

  // Stricter rules for numeric lists — they're overwhelmingly used as ordered
  // lists, so we only accept them when they look unmistakably like a choice prompt.
  if (allNumbers) {
    if (choices.length > 4) return null
    if (choices.some((c) => c.text.length > 120)) return null
  }

  const preamble = lines.slice(0, itemLineIndices[0]).join('\n').trim()
  if (!preambleLooksLikePrompt(preamble)) return null

  return { preamble, choices, trailing }
}

/**
 * Detects an inline MCQ list on a single line, e.g.
 *   "A) foo / B) bar / C) baz"
 * The choices may appear on the last line; any preceding lines are preamble.
 */
function extractInlineMCQ(lines: string[]): MCQResult | null {
  // Walk lines bottom-up to find the first non-empty line — that's the candidate
  let candidateIdx = -1
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim()) {
      candidateIdx = i
      break
    }
  }
  if (candidateIdx === -1) return null

  const candidate = lines[candidateIdx].trim()

  // Match all "<key>) text" segments. A segment's text runs until the next
  // segment's key prefix (or end of string).  Allow A-Z and digit keys.
  const SEGMENT = /(^|\s\/?\s*)([A-Z]|\d+)[.)]\s+/g
  type Match = { key: string; start: number; textStart: number }
  const matches: Match[] = []
  let m: RegExpExecArray | null
  while ((m = SEGMENT.exec(candidate)) !== null) {
    matches.push({ key: m[2], start: m.index, textStart: m.index + m[0].length })
  }

  if (matches.length < 2 || matches.length > 6) return null

  // Verify keys form a sequential series
  const keys = matches.map((x) => x.key)
  const allLetters = keys.every((k) => /^[A-Z]$/.test(k))
  const allNumbers = keys.every((k) => /^\d+$/.test(k))
  if (!allLetters && !allNumbers) return null
  if (allLetters) {
    const base = keys[0].charCodeAt(0)
    if (!keys.every((k, i) => k.charCodeAt(0) === base + i)) return null
  } else {
    const base = parseInt(keys[0])
    if (!keys.every((k, i) => parseInt(k) === base + i)) return null
  }

  const choices = matches.map((match, i) => {
    const end = i < matches.length - 1 ? matches[i + 1].start : candidate.length
    const raw = candidate.slice(match.textStart, end)
    // Strip a trailing " / " separator from the previous match's segment
    return { key: match.key, text: raw.replace(/\s*\/\s*$/, '').trim() }
  })

  // Stricter rules for numeric inline lists — see extractMCQ.
  if (allNumbers) {
    if (choices.length > 4) return null
    if (choices.some((c) => c.text.length > 120)) return null
  }

  const preamble = lines.slice(0, candidateIdx).join('\n').trim()
  if (!preambleLooksLikePrompt(preamble)) return null

  return { preamble, choices }
}

/**
 * If a completed message ends with an MCQ, splits the message's text content
 * into preamble + multiple-choice (+ optional trailing instructions).
 *
 * Joins the text from ALL text parts (in order) before extracting, so an MCQ
 * whose items got split across multiple parts by interleaved thinking/tool
 * events is still detected. Non-text parts (thinking, tool-use, tool-result)
 * are preserved at the front of the new parts list.
 */
function injectMCQPart(msg: import('../types').ChatMessage): void {
  if (!msg.parts) return

  // If the model produced substantial thinking, any numbered lists in the text
  // output are almost certainly reasoning artifacts, not user-directed prompts.
  const thinkingLen = msg.parts
    .filter((p) => p.type === 'thinking')
    .reduce((sum, p) => sum + ((p as { text?: string }).text?.length ?? 0), 0)
  if (thinkingLen > 200) return

  const textParts = msg.parts.filter((p) => p.type === 'text') as Array<{
    type: 'text'
    text: string
  }>
  if (textParts.length === 0) return

  // Join with newlines so MCQ items split across parts still line up correctly.
  const joined = textParts.map((p) => p.text).join('\n')

  const mcq = extractMCQ(joined)

  if (!mcq) return

  // Preserve all non-text parts in their original order, then append the
  // structured MCQ at the end.
  const nonTextParts = msg.parts.filter((p) => p.type !== 'text')
  const newParts: ChatMessagePart[] = [...nonTextParts]
  if (mcq.preamble) newParts.push({ type: 'text', text: mcq.preamble })
  newParts.push({ type: 'multiple-choice', choices: mcq.choices })
  if (mcq.trailing) newParts.push({ type: 'text', text: mcq.trailing })
  msg.parts = newParts
  msg.content = buildFlatContent(msg.parts)
}

/**
 * If a completed message ends with a binary yes/no question, appends a
 * binary-choice part. Does NOT replace any existing text — the question
 * stays visible, buttons appear below it.
 *
 * Runs independently of injectMCQPart — no cross-contamination.
 */
function injectBinaryChoicePart(msg: import('../types').ChatMessage): void {
  if (!msg.parts) return
  if (msg.parts.some((p) => p.type === 'multiple-choice')) return

  const textParts = msg.parts.filter((p) => p.type === 'text') as Array<{
    type: 'text'
    text: string
  }>
  if (textParts.length === 0) return

  const joined = textParts.map((p) => p.text).join('\n')
  const result = extractBinaryChoice(joined)
  if (!result) return

  msg.parts.push({ type: 'binary-choice' })
  msg.content = buildFlatContent(msg.parts)
}
