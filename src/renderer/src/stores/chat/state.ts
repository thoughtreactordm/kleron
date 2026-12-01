// Per-conversation state, focus and the conversation list (WS47-6).

import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { ensureModelsForAgent as ensureAntigravityModelsForAgent } from '@renderer/composables/useAntigravityModels'
import { ensureKiroModelsForAgent } from '@renderer/composables/useKiroModels'
import { useSettingsStore } from '@renderer/stores/settings'
import { reportCritical } from '@shared/errorStrategy'
import { notifyError } from '@renderer/utils/notifyError'
import { computed, reactive, ref } from 'vue'
import type { AgentTask, ChatMessage, ChatMessagePart, EffortLevel } from '../../types'
import { atHub } from '../../composables/hubState'
import { useAppStore } from '@renderer/stores/app'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import type { ContextCard } from '@shared/contextCards'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { spaceSlots } from '../../composables/spaceScope'
import type { ConversationSummary } from '@shared/chatDb'
import type { SpaceId } from '@shared/spaces'
import type { BackgroundTask, PermissionRequest } from '@shared/streamEvents'
import { extractSkillSuggestions, type SkillSuggestion } from '../../utils/extractSkillSuggestions'
import {
  DRAFT_KEY,
  isDraftKey,
  parseEffort,
  type SlashCommand,
  STREAM_PREFIX,
  turnStep
} from './shared'
import type { AgentActivity, ChatSession, ConversationChrome, ConversationState } from './types'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the API is the inferred return; see ./context
export function createChatState() {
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
  /** The current space epoch; a write compares it before and after its call. */
  function spaceEpochNow(): number {
    return spaceEpoch
  }
  function bumpSpaceEpoch(): void {
    spaceEpoch += 1
  }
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

  function hasPersistentStream(convId: string): boolean {
    return persistentStreamConvIds.has(convId)
  }
  /** Record that a persistent stream session is running for this conversation. */
  function markPersistentStream(convId: string): void {
    persistentStreamConvIds.add(convId)
  }
  function clearPersistentStream(convId: string): void {
    persistentStreamConvIds.delete(convId)
  }

  // ── Retry-replay state (D2) ──────────────────────────────────────────
  const replaying = ref(false)
  /** Terminal ID of the session being replayed — its content and usage events are suppressed. */
  const replayTerminal = ref<string | null>(null)
  /** True while replaying prior user turns into a fresh CLI session during retry. */
  const isReplayingHistory = computed(() => replaying.value)

  /** Start suppressing `terminalId`'s content and usage events while history replays. */
  function beginReplay(terminalId: string): void {
    replaying.value = true
    replayTerminal.value = terminalId
  }
  function endReplay(): void {
    replaying.value = false
    replayTerminal.value = null
  }
  /** True when `terminalId` is the session currently replaying history. */
  function isReplayTerminal(terminalId: string): boolean {
    return replaying.value && terminalId === replayTerminal.value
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

  return {
    availableAgents,
    defaultAgent,
    isAgentAvailable,
    getAgentById,
    kiroFallbackFor,
    modelLabel,
    ensureModelsForAgent,
    settingsStore,
    reportPersistFailure,
    spaceEpoch,
    spaceEpochNow,
    bumpSpaceEpoch,
    droppedConvIds,
    closedSpaceConvIds,
    isReadOnlyFor,
    handleDroppedWrite,
    runConvWrite,
    stickyComposerSelection,
    hubConvIds,
    inHub,
    resolveDefaultCwd,
    cwdFor,
    setConversationCwd,
    newConversationState,
    convStates,
    terminalOwner,
    agentActivity,
    convIdForTerminal,
    ensureConvState,
    ensureViewState,
    draftFor,
    setDraftFor,
    pinnedCardsFor,
    resetViewState,
    keyFor,
    readState,
    ownerKeyOf,
    _hubConvId,
    spaceSlotsByChat,
    _spaceConvId,
    convSpace,
    _currentConvId,
    hubConversationId,
    spaceConversationId,
    rememberFocus,
    persistLastConversationId,
    unfocus,
    spaceConversationIdFor,
    spaceOfConversation,
    runningTurnsIn,
    currentConversationId,
    setCurrentConversation,
    messages,
    chatSession,
    activeTerminalId,
    streamingTurnTerminalId,
    lastSubmittedPrompt,
    scrollGeneration,
    notifyScroll,
    isStreaming,
    persistentStreamConvIds,
    isReplayingHistory,
    hasPersistentStream,
    markPersistentStream,
    clearPersistentStream,
    beginReplay,
    endReplay,
    isReplayTerminal,
    pendingPermissions,
    focusedPermissions,
    conversationTasks,
    focusedTasks,
    getMessagesFor,
    lastAgentMessageIdFor,
    retryTargetIdFor,
    isPlanPartLive,
    stopCountFor,
    isLoadedFor,
    isStreamingFor,
    isHydratingFor,
    getChatSessionFor,
    getPermissionsFor,
    getTasksFor,
    getWaitingTasksFor,
    setLastSubmittedPromptFor,
    usageTerminalIdFor,
    tabStatusFor,
    conversationsNeedingInput,
    addMessageTo,
    slashCommands,
    loadSlashCommands,
    skillSuggestionsByConv,
    _preserveSkillSuggestions,
    getSkillSuggestionsFor,
    updateSkillSuggestions,
    clearSkillSuggestions,
    setPreserveSkillSuggestions,
    sidebarOpen,
    conversations,
    hubConversations,
    conversationsLoading,
    pinnedFirst,
    sortedConversations,
    sortedHubConversations,
    summaryOf
  }
}
