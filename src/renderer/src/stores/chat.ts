import { defineStore } from 'pinia'
import { ref, reactive, computed, watch, toRaw } from 'vue'

import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore } from '@renderer/stores/settings'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import type { AgentConfig, ChatMessage, ChatMessagePart, EffortLevel } from '../types'
import { extractBinaryChoice } from '../utils/extractBinaryChoice'
import { extractSkillSuggestions, type SkillSuggestion } from '../utils/extractSkillSuggestions'
import type { ConversationSummary, CreateMessageInput, PersistedChatMessage } from '@shared/chatDb'

export interface SlashCommand {
  name: string
  description: string
  argumentHint?: string
  displayText?: string
  source: string
}

const OLLAMA_PREFIX = 'ollama:'

export const useChatStore = defineStore('chat', () => {
  const { agents, defaultAgent } = useAgentConfig()
  const settingsStore = useSettingsStore()

  const savedModelId = settingsStore.get('chat.defaultModel') as string
  const initialAgent = agents.value.find((a) => a.id === savedModelId) ?? defaultAgent.value

  const messages = ref<ChatMessage[]>([])
  const selectedAgent = ref<AgentConfig | null>(initialAgent)
  const selectedEffort = ref<EffortLevel | null>(null)
  /**
   * FAFO ("Fuck Around and Find Out") mode — when on, the next kickoff runs
   * directly in the project root on the current branch, bypassing worktree
   * isolation entirely. Does not persist across reloads on purpose.
   */
  const fafoMode = ref(false)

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
    /** Most recent CLI session id seen via stream-json init. */
    providerSessionId?: string
    /** @deprecated Back-compat alias for older persisted Claude/Codex session code. */
    claudeSessionId?: string
  }
  const chatSession = ref<ChatSession>({})

  /** Terminal tab ID of the currently streaming one-shot agent response. */
  const activeTerminalId = ref<string | null>(null)

  /**
   * Terminal ID of the active turn within a persistent stream-session.
   * Set when a turn starts, cleared on turn:end. Null between turns and
   * for one-shot conversations. The terminal ID follows the `stream:{convId}`
   * convention from ClaudeStreamSession.
   */
  const streamingTurnTerminalId = ref<string | null>(null)

  /**
   * Terminal ID whose output should be silently discarded after a soft stop.
   * Set when the user stops a stream-session turn without signalling the
   * process. Cleared when the natural turn:end arrives.
   */
  const _softStopTerminal = ref<string | null>(null)

  /** Whether an agent response is currently streaming (one-shot or stream-session turn). */
  const isStreaming = computed(
    () => activeTerminalId.value !== null || streamingTurnTerminalId.value !== null
  )

  /** Background streaming terminals: terminalId → conversationId */
  const backgroundTerminals = reactive(new Map<string, string>())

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
    const streamTerminalId = `stream:${convId}`
    if (streamingTurnTerminalId.value === streamTerminalId) return 'streaming'
    if (activeTerminalId.value && currentConversationId.value === convId) return 'streaming'
    if ([...backgroundTerminals.values()].includes(convId)) return 'streaming'
    if (persistentStreamConvIds.has(convId)) return 'idle'
    const endState = sessionEndStates.get(convId)
    if (endState === 'error') return 'error'
    if (endState === 'idle-timeout') return 'timed-out'
    if (endState) return 'closed'
    return null
  }

  function recordSessionEnd(convId: string, reason: SessionEndReason): void {
    sessionEndStates.set(convId, reason)
  }

  function clearSessionEndState(convId: string): void {
    sessionEndStates.delete(convId)
  }

  interface ConversationBackgroundState {
    messages: ChatMessage[]
    chatSession: ChatSession
    ollamaSessionId: string | null
  }
  const backgroundStates = new Map<string, ConversationBackgroundState>()

  function isStreamTerminal(terminalId: string): boolean {
    return terminalId.startsWith('stream:')
  }

  function hasActiveTerminal(terminalId: string): boolean {
    return (
      activeTerminalId.value === terminalId ||
      streamingTurnTerminalId.value === terminalId ||
      backgroundTerminals.has(terminalId)
    )
  }

  function findStreamingMessage(
    terminalId: string
  ): { msg: ChatMessage; background?: string } | null {
    const msg = messages.value.find((m) => m.terminalId === terminalId && m.streaming)
    if (msg) return { msg }
    for (const [convId, state] of backgroundStates) {
      const bgMsg = state.messages.find((m) => m.terminalId === terminalId && m.streaming)
      if (bgMsg) return { msg: bgMsg, background: convId }
    }
    return null
  }

  /** The last user-submitted prompt text — set by Chat.vue, cleared on natural completion. */
  const lastSubmittedPrompt = ref('')

  function addMessage(message: ChatMessage): void {
    if (message.role === 'user' && !_preserveSkillSuggestions) clearSkillSuggestions()
    _preserveSkillSuggestions = false
    messages.value.push(message)
    notifyScroll()
  }

  /**
   * Create a new agent message linked to a terminal tab and mark it as streaming.
   * Returns the message ID.
   */
  function startAgentMessage(terminalId: string, agentLabel: string, agentIcon?: string): string {
    const id = crypto.randomUUID()
    const message: ChatMessage = {
      id,
      role: 'agent',
      content: '',
      timestamp: new Date().toISOString(),
      terminalId,
      agentLabel,
      agentIcon,
      parts: [],
      streaming: true
    }
    messages.value.push(message)
    if (isStreamTerminal(terminalId)) {
      streamingTurnTerminalId.value = terminalId
    } else {
      activeTerminalId.value = terminalId
    }
    notifyScroll()
    return id
  }

  /** Append a part to the agent message linked to the given terminal. */
  function appendPart(terminalId: string, part: ChatMessagePart): void {
    if (_softStopTerminal.value === terminalId) return
    const found = findStreamingMessage(terminalId)
    if (!found) return
    const { msg, background } = found

    if (!msg.parts) msg.parts = []

    // Merge consecutive text or thinking blocks so streaming deltas coalesce
    if (part.type === 'text' || part.type === 'thinking') {
      const last = msg.parts[msg.parts.length - 1]
      if (last?.type === part.type) {
        last.text += part.text
        msg.content = buildFlatContent(msg.parts)
        if (!background) notifyScroll()
        return
      }
    }

    msg.parts.push(part)
    msg.content = buildFlatContent(msg.parts)
    if (!background) notifyScroll()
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
    endReason?: 'completed' | 'error'
  ): void {
    const found = findStreamingMessage(terminalId)
    const streamTerminal = isStreamTerminal(terminalId)

    console.debug('[MCQ] completeAgentMessage', {
      terminalId,
      sessionEnd,
      streamTerminal,
      foundStreamingMsg: !!found,
      isBackground: !!found?.background,
      partsLen: found?.msg?.parts?.length ?? 0,
      partTypes: found?.msg?.parts?.map((p) => p.type) ?? []
    })
    if (found) {
      const { msg, background } = found
      msg.streaming = false
      if (!msg.parts?.length) {
        msg.content = 'Agent completed with no text output.'
      } else {
        injectPlanPart(msg)
        injectMCQPart(msg)
        injectBinaryChoicePart(msg)
      }
      if (!background) updateSkillSuggestions(msg)

      const convId = background ?? currentConversationId.value
      if (convId) {
        enhancePlanContent(msg)
          .then(() => injectDiffCard(terminalId, msg, messages.value))
          .then(() => persistMessage(convId, msg))
          .then(() => {
            maybeAutoTitle(convId)
            checkMultiAgentIcon(convId)
          })
          .catch((err) => console.error('[chat-persist] agent message:', err))
      } else {
        console.warn('[chat-persist] skipping agent message — no conversationId')
      }
    }

    if (streamTerminal && !sessionEnd) {
      // Turn completed but stream session is still alive — only clear per-turn state
      if (streamingTurnTerminalId.value === terminalId) {
        streamingTurnTerminalId.value = null
      }
      if (_softStopTerminal.value === terminalId) {
        _softStopTerminal.value = null
      }
    } else {
      // One-shot terminal completed OR stream session ended — full cleanup
      if (activeTerminalId.value === terminalId) {
        activeTerminalId.value = null
      }
      if (streamingTurnTerminalId.value === terminalId) {
        streamingTurnTerminalId.value = null
      }
      backgroundTerminals.delete(terminalId)

      if (streamTerminal) {
        const convId = terminalId.slice('stream:'.length)
        persistentStreamConvIds.delete(convId)
        recordSessionEnd(convId, endReason ?? 'completed')
      }

      // Clean up background state if no more streams for this conversation
      if (found?.background) {
        const bgConvId = found.background
        const hasMore = [...backgroundTerminals.values()].some((c) => c === bgConvId)
        if (!hasMore) {
          backgroundStates.delete(bgConvId)
        }
      }
    }

    if (!found?.background) {
      lastSubmittedPrompt.value = ''
      notifyScroll()
    }
  }

  const MULTI_AGENT_ICON = 'i-lucide-layers'

  function setSelectedAgent(agent: AgentConfig | null): void {
    selectedAgent.value = agent
  }

  async function checkMultiAgentIcon(conversationId: string): Promise<void> {
    const agentIcons = new Set<string>()
    for (const msg of messages.value) {
      if (msg.role === 'agent' && msg.agentIcon) {
        agentIcons.add(msg.agentIcon)
      }
    }
    if (agentIcons.size <= 1) return

    const conv = conversations.value.find((c) => c.id === conversationId)
    if (conv && conv.agentIcon !== MULTI_AGENT_ICON) {
      conv.agentIcon = MULTI_AGENT_ICON
      await window.api.chatUpdateConversation(conversationId, { agentIcon: MULTI_AGENT_ICON })
    }
  }

  /** Bind a worktree to this chat thread (called from useKickoff on the first turn). */
  function bindChatWorktree(worktreeId: string, worktreePath: string, agentId: string): void {
    chatSession.value.worktreeId = worktreeId
    chatSession.value.worktreePath = worktreePath
    chatSession.value.agentId = agentId
  }

  /** Update the most recent provider session id and persist it. */
  function setAgentSessionId(
    sessionId: string,
    provider = selectedAgent.value?.brand ?? 'agent'
  ): void {
    chatSession.value.providerSessionId = sessionId
    chatSession.value.claudeSessionId = sessionId
    const convId = currentConversationId.value
    if (convId) {
      const agentId = chatSession.value.agentId
      const ids: Record<string, string> = { [provider]: sessionId }
      if (provider === 'claude' || provider === 'openai') ids.claude = sessionId
      if (agentId) {
        ids[`${provider}AgentId`] = agentId
        ids.claudeAgentId = agentId
      }
      window.api
        .chatUpdateConversation(convId, { sessionIds: ids })
        .catch((err) => console.error('[chat-persist] sessionIds:', err))
    }
  }

  /** @deprecated Use setAgentSessionId. */
  function setClaudeSessionId(sessionId: string): void {
    setAgentSessionId(sessionId, 'claude')
  }

  function clearChat(): void {
    messages.value = []
    activeTerminalId.value = null
    streamingTurnTerminalId.value = null
    chatSession.value = {}
    ollamaSessionId.value = null
    currentConversationId.value = null
  }

  interface RemovedTurn {
    userMsg: ChatMessage | null
    agentMsg: ChatMessage | null
  }

  /**
   * Remove the last agent message and the user message that preceded it.
   * Clears the CLI session ID so the next turn starts fresh rather than
   * resuming the session that included the now-removed response.
   *
   * @param cleanupConversationId — when provided, also deletes the removed
   *   messages from SQLite (used by stream-session retry to keep DB in sync).
   */
  function removeLastTurn(cleanupConversationId?: string): RemovedTurn {
    const msgs = messages.value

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
    msgs.splice(agentIdx, 1)
    if (userIdx >= 0) msgs.splice(userIdx, 1)

    if (cleanupConversationId) {
      window.api
        .chatDeleteMessage(agentMsg.id)
        .catch((err) => console.error('[chat-persist] retry cleanup agent:', err))
      if (userMsg) {
        window.api
          .chatDeleteMessage(userMsg.id)
          .catch((err) => console.error('[chat-persist] retry cleanup user:', err))
      }
    }

    chatSession.value.providerSessionId = undefined
    chatSession.value.claudeSessionId = undefined
    notifyScroll()
    return { userMsg, agentMsg }
  }

  // ── Ollama state (persists across ChatPanel remounts) ───────────────────
  const ollamaModels = ref<Array<{ name: string }>>([])
  const ollamaSessionId = ref<string | null>(null)
  const selectedOllamaId = ref<string | null>(null)
  const ollamaContextSize = ref<number | null>(null)

  function isOllamaSelection(id: string): boolean {
    return id.startsWith(OLLAMA_PREFIX)
  }

  function ollamaModelName(id: string): string {
    return id.slice(OLLAMA_PREFIX.length)
  }

  async function fetchOllamaModels(): Promise<void> {
    try {
      const res = await window.api.ollamaListModels()
      if (res.ok) {
        ollamaModels.value = res.result.map((m) => ({ name: m.name }))
      }
    } catch {
      ollamaModels.value = []
    }
  }

  function abortOllama(): void {
    if (ollamaSessionId.value) {
      window.api.ollamaChatAbort(ollamaSessionId.value)
      completeAgentMessage(ollamaSessionId.value)
      ollamaSessionId.value = null
    }
  }

  /**
   * Stop the currently streaming agent turn and return the original prompt
   * so the caller can offer to reinstate it.
   */
  function stopCurrentTurn(): string {
    if (ollamaSessionId.value) {
      abortOllama()
    } else if (streamingTurnTerminalId.value) {
      // Interrupt the agent (SIGINT) so it actually stops working.
      // Also set the soft-stop discard flag — if the process survives
      // the signal, remaining output is silently dropped until the
      // natural turn:end arrives. If the process dies, the next
      // streamSessionKickoff detects !isAlive and injects full
      // conversation history into the first prompt.
      _softStopTerminal.value = streamingTurnTerminalId.value
      const convId = streamingTurnTerminalId.value.slice('stream:'.length)
      window.api.claudeStreamInterrupt(convId)
      completeAgentMessage(streamingTurnTerminalId.value, false)
    } else if (activeTerminalId.value) {
      const termId = activeTerminalId.value
      window.api.terminalInterrupt({ id: termId })
      completeAgentMessage(termId)
    } else {
      return ''
    }

    const prompt = lastSubmittedPrompt.value
    lastSubmittedPrompt.value = ''
    return prompt
  }

  async function submitOllamaChat(model: string): Promise<void> {
    const sessionId = crypto.randomUUID()
    ollamaSessionId.value = sessionId

    const history: Array<{ role: string; content: string }> = messages.value
      .filter((m) => (m.role === 'user' || m.role === 'agent') && m.content.trim())
      .map((m) => ({
        role: m.role === 'user' ? 'user' : 'assistant',
        content: m.content
      }))

    startAgentMessage(sessionId, model, 'simple-icons:ollama')

    const res = await window.api.ollamaChatStream(
      sessionId,
      history,
      model,
      ollamaContextSize.value ?? undefined
    )

    if (!res.ok) {
      completeAgentMessage(sessionId)
      ollamaSessionId.value = null
      _lastOllamaError.value =
        res.error.type === 'MODEL_NOT_FOUND'
          ? `Model '${res.error.model}' not found. Run \`ollama pull ${res.error.model}\` first.`
          : res.error.type === 'NOT_INSTALLED'
            ? 'Ollama is not installed. Install it from ollama.com.'
            : res.error.message
    }
  }

  const _lastOllamaError = ref<string | null>(null)

  function consumeOllamaError(): string | null {
    const err = _lastOllamaError.value
    _lastOllamaError.value = null
    return err
  }

  // ── Slash commands (persists across ChatPanel remounts) ─────────────────
  const slashCommands = ref<SlashCommand[]>([])

  async function loadSlashCommands(): Promise<void> {
    const appStore = useAppStore()
    try {
      slashCommands.value = await window.api.listSlashCommands(appStore.currentProject?.path)
    } catch {
      slashCommands.value = []
    }
  }

  // ── Skill suggestions (persists until next user message) ────────────────
  const activeSkillSuggestions = ref<SkillSuggestion[]>([])
  let _preserveSkillSuggestions = false

  function updateSkillSuggestions(msg: ChatMessage): void {
    const text =
      msg.parts
        ?.filter((p) => p.type === 'text')
        .map((p) => (p as { text: string }).text)
        .join('\n') ?? msg.content
    const skills = slashCommands.value.map((c) => c.name)
    activeSkillSuggestions.value = extractSkillSuggestions(text, skills)
  }

  function clearSkillSuggestions(): void {
    activeSkillSuggestions.value = []
  }

  function setPreserveSkillSuggestions(value: boolean): void {
    _preserveSkillSuggestions = value
  }

  // ── Conversation persistence ────────────────────────���──────────────────
  const currentConversationId = ref<string | null>(null)

  async function ensureConversation(firstMessageText: string): Promise<string> {
    if (currentConversationId.value) return currentConversationId.value

    const id = crypto.randomUUID()
    const title = firstMessageText.slice(0, 80) || 'New conversation'
    const agentIcon = selectedAgent.value?.icon ?? ''

    await window.api.chatCreateConversation({ id, title, agentIcon })
    currentConversationId.value = id
    window.api.storeSet('chat.lastConversationId', id).catch(() => {})
    await loadConversations()
    return id
  }

  function resolveMessageIndex(conversationId: string, msg: ChatMessage): number {
    if (conversationId === currentConversationId.value) {
      const idx = messages.value.indexOf(msg)
      if (idx !== -1) return idx
    }
    const bg = backgroundStates.get(conversationId)
    if (bg) {
      const idx = bg.messages.indexOf(msg)
      if (idx !== -1) return idx
    }
    return Date.now()
  }

  async function persistMessage(conversationId: string, msg: ChatMessage): Promise<void> {
    const rawMsg = toRaw(msg)
    const rawParts = rawMsg.parts ? rawMsg.parts.map((p) => ({ ...toRaw(p) })) : undefined
    const rawGif = rawMsg.gagGif ? { ...toRaw(rawMsg.gagGif) } : undefined
    const input: CreateMessageInput = {
      id: rawMsg.id,
      role: rawMsg.role,
      content: rawMsg.content,
      displayContent: rawMsg.displayContent ?? undefined,
      timestamp: rawMsg.timestamp,
      terminalId: rawMsg.terminalId ?? undefined,
      agentLabel: rawMsg.agentLabel ?? undefined,
      agentIcon: rawMsg.agentIcon ?? undefined,
      gagGif: rawGif,
      sortOrder: resolveMessageIndex(conversationId, msg),
      parts: rawParts
    }
    console.debug(
      '[chat-persist] saving',
      rawMsg.role,
      rawMsg.id.slice(0, 8),
      'to',
      conversationId.slice(0, 8),
      'parts:',
      rawParts?.length ?? 0
    )
    await window.api.chatAddMessage(conversationId, input)
    await loadConversations()
  }

  // ── Auto-titling via Ollama ─────────────────────────────────────────────
  const titledConversations = new Set<string>()

  async function maybeAutoTitle(conversationId: string): Promise<void> {
    if (titledConversations.has(conversationId)) return
    titledConversations.add(conversationId)

    const conv = conversations.value.find((c) => c.id === conversationId)
    if (conv?.titleManuallySet) return

    const userMessages = messages.value.filter((m) => m.role === 'user')
    const agentMessages = messages.value.filter((m) => m.role === 'agent')
    if (userMessages.length !== 1 || agentMessages.length !== 1) return

    const userText = userMessages[0].displayContent || userMessages[0].content
    const agentText = agentMessages[0].content

    const overrides = settingsStore.get('ollama.models') as Record<string, string>
    const model =
      overrides?.['chatTitle'] || (settingsStore.get('ollama.model') as string) || 'llama3.2'

    const prompt = `Generate a short, descriptive title (max 50 characters) for this conversation. Return ONLY the title text, no quotes or punctuation wrapping.\n\nUser: ${userText.slice(0, 500)}\n\nAssistant: ${agentText.slice(0, 500)}`

    try {
      const res = await window.api.ollamaGenerate(prompt, model)
      if (!res.ok) throw new Error(res.error.message)

      const title = res.result
        .trim()
        .replace(/^["']|["']$/g, '')
        .slice(0, 80)
      if (!title) return

      await window.api.chatUpdateConversation(conversationId, { title })
      const entry = conversations.value.find((c) => c.id === conversationId)
      if (entry) entry.title = title
    } catch (err) {
      console.debug('[auto-title] Ollama unavailable, keeping fallback title:', err)
    }
  }

  // ── Sidebar state (persists across ChatPanel remounts) ─────────────────
  const sidebarOpen = ref(false)
  const conversations = ref<ConversationSummary[]>([])
  const conversationsLoading = ref(false)

  const sortedConversations = computed(() => {
    const pinned = conversations.value.filter((c) => c.pinned)
    const unpinned = conversations.value.filter((c) => !c.pinned)
    pinned.sort((a, b) => b.updatedAt - a.updatedAt)
    unpinned.sort((a, b) => b.updatedAt - a.updatedAt)
    return [...pinned, ...unpinned]
  })

  function toggleSidebar(): void {
    sidebarOpen.value = !sidebarOpen.value
  }

  async function loadConversations(): Promise<void> {
    const isInitialLoad = conversations.value.length === 0
    if (isInitialLoad) conversationsLoading.value = true
    try {
      conversations.value = await window.api.chatListConversationSummaries()
      const maxConversations = settingsStore.get('chat.maxConversations') as number
      if (maxConversations > 0 && conversations.value.length > maxConversations) {
        const pruned = await window.api.chatPruneConversations(maxConversations)
        if (pruned > 0) {
          conversations.value = await window.api.chatListConversationSummaries()
        }
      }
    } catch (err) {
      console.error('[chat-sidebar] failed to load conversations:', err)
      if (isInitialLoad) conversations.value = []
    } finally {
      if (isInitialLoad) conversationsLoading.value = false
    }
  }

  async function renameConversation(conversationId: string, title: string): Promise<void> {
    const conv = conversations.value.find((c) => c.id === conversationId)
    if (!conv) return
    const oldTitle = conv.title
    const wasManuallSet = conv.titleManuallySet
    conv.title = title
    conv.titleManuallySet = true
    try {
      await window.api.chatUpdateConversation(conversationId, {
        title,
        titleManuallySet: true
      })
    } catch {
      conv.title = oldTitle
      conv.titleManuallySet = wasManuallSet
    }
  }

  async function togglePin(conversationId: string): Promise<void> {
    const conv = conversations.value.find((c) => c.id === conversationId)
    if (!conv) return
    const newPinned = !conv.pinned
    conv.pinned = newPinned
    try {
      await window.api.chatUpdateConversation(conversationId, { pinned: newPinned })
    } catch {
      conv.pinned = !newPinned
    }
  }

  async function deleteConversation(conversationId: string): Promise<void> {
    if (conversationId === currentConversationId.value) {
      if (streamingTurnTerminalId.value) {
        const convId = streamingTurnTerminalId.value.slice('stream:'.length)
        window.api.claudeStreamEnd(convId)
        streamingTurnTerminalId.value = null
      }
      if (activeTerminalId.value) {
        window.api.terminalKill({ id: activeTerminalId.value })
        activeTerminalId.value = null
      }
      if (ollamaSessionId.value) {
        abortOllama()
      }
      clearChat()
      window.api.storeSet('chat.lastConversationId', null).catch(() => {})
    }
    // Tear down persistent stream session if alive
    if (persistentStreamConvIds.has(conversationId)) {
      window.api.claudeStreamEnd(conversationId)
      persistentStreamConvIds.delete(conversationId)
    }
    for (const [termId, convId] of backgroundTerminals) {
      if (convId === conversationId) {
        if (isStreamTerminal(termId)) {
          // Already handled by claudeStreamEnd above
        } else {
          window.api.terminalKill({ id: termId })
        }
        backgroundTerminals.delete(termId)
      }
    }
    backgroundStates.delete(conversationId)
    sessionEndStates.delete(conversationId)
    await window.api.chatDeleteConversation(conversationId)
    await loadConversations()
  }

  /** Set of conversation IDs that currently have active streams or persistent sessions. */
  const streamingConversationIds = computed(() => {
    const ids = new Set(backgroundTerminals.values())
    if (activeTerminalId.value && currentConversationId.value) {
      ids.add(currentConversationId.value)
    }
    if (streamingTurnTerminalId.value && currentConversationId.value) {
      ids.add(currentConversationId.value)
    }
    for (const convId of persistentStreamConvIds) {
      ids.add(convId)
    }
    return ids
  })

  /**
   * Save the current conversation's state to background maps before switching
   * away. Handles one-shot streams, active stream-session turns, and idle
   * persistent stream sessions.
   */
  function backgroundCurrentConversation(currentConvId: string): void {
    const hasOneShot = !!activeTerminalId.value
    const hasStreamTurn = !!streamingTurnTerminalId.value
    const hasPersistent = persistentStreamConvIds.has(currentConvId)

    if (hasOneShot || hasStreamTurn || hasPersistent) {
      const termId =
        activeTerminalId.value ?? streamingTurnTerminalId.value ?? `stream:${currentConvId}`

      backgroundTerminals.set(termId, currentConvId)
      backgroundStates.set(currentConvId, {
        messages: messages.value,
        chatSession: { ...chatSession.value },
        ollamaSessionId: ollamaSessionId.value
      })
      activeTerminalId.value = null
      streamingTurnTerminalId.value = null
    }
  }

  async function switchConversation(conversationId: string): Promise<void> {
    if (conversationId === currentConversationId.value) return

    // Save current conversation to background
    const currentConvId = currentConversationId.value
    if (currentConvId) {
      backgroundCurrentConversation(currentConvId)
    }

    // Restore from background if target has state there
    const bgState = backgroundStates.get(conversationId)
    if (bgState) {
      messages.value = bgState.messages
      chatSession.value = bgState.chatSession
      ollamaSessionId.value = bgState.ollamaSessionId

      // For persistent stream sessions, keep the background state entry so
      // turn:end events don't orphan it. Only delete for non-persistent.
      const isPersistent = persistentStreamConvIds.has(conversationId)
      if (!isPersistent) {
        backgroundStates.delete(conversationId)
      }

      for (const [termId, convId] of backgroundTerminals) {
        if (convId === conversationId) {
          if (isStreamTerminal(termId)) {
            // Persistent stream terminal — remove from background map but
            // don't set activeTerminalId (stream turns use streamingTurnTerminalId).
            // If a turn is actively streaming, the message will still have
            // streaming=true and events will route via hasActiveTerminal.
            backgroundTerminals.delete(termId)
          } else {
            activeTerminalId.value = termId
            backgroundTerminals.delete(termId)
          }
          break
        }
      }

      // For persistent streams restored from background, clear the stale
      // backgroundStates entry now that we've restored the data.
      if (isPersistent) {
        backgroundStates.delete(conversationId)
      }
    } else {
      // Load from SQLite — check if a persistent stream session is still alive
      const alive = await window.api.claudeStreamIsAlive(conversationId).catch(() => false)

      const [persisted, conv] = await Promise.all([
        window.api.chatGetMessages(conversationId),
        window.api.chatGetConversation(conversationId)
      ])
      console.debug(
        '[chat-persist] loaded',
        persisted.length,
        'messages for',
        conversationId.slice(0, 8),
        persisted.map((m) => `${m.role}[${m.parts.length}p]`),
        alive ? '(stream alive)' : ''
      )
      messages.value = persisted.map(toRuntimeMessage)

      const sessionProvider = selectedAgent.value?.brand ?? 'claude'
      const persistedSessionId = conv?.sessionIds?.[sessionProvider] ?? conv?.sessionIds?.claude
      const persistedAgentId =
        conv?.sessionIds?.[`${sessionProvider}AgentId`] ?? conv?.sessionIds?.claudeAgentId

      if (alive && persistedSessionId) {
        // Stream process is still running — preserve chatSession for reattach.
        // worktreeId/worktreePath aren't in SQLite, but the session can still
        // accept new turns via claudeStreamSendUser without them.
        chatSession.value = {
          providerSessionId: persistedSessionId,
          claudeSessionId: persistedSessionId,
          agentId: persistedAgentId
        }
        persistentStreamConvIds.add(conversationId)
      } else {
        chatSession.value = persistedSessionId
          ? {
              providerSessionId: persistedSessionId,
              claudeSessionId: persistedSessionId,
              agentId: persistedAgentId
            }
          : {}
      }
      ollamaSessionId.value = null
    }

    currentConversationId.value = conversationId
    notifyScroll()
    window.api.storeSet('chat.lastConversationId', conversationId).catch(() => {})
  }

  function startNewChat(): void {
    const currentConvId = currentConversationId.value
    if (currentConvId) {
      backgroundCurrentConversation(currentConvId)
    }
    clearChat()
    window.api.storeSet('chat.lastConversationId', null).catch(() => {})
  }

  // ── App-level initialization (called once from App.vue) ────────────────
  let _initialized = false

  async function init(): Promise<void> {
    if (_initialized) return
    _initialized = true

    fetchOllamaModels()
    loadSlashCommands()

    window.api.onOllamaChatToken((payload) => {
      // Route to current conversation
      if (ollamaSessionId.value && payload.sessionId === ollamaSessionId.value) {
        if (payload.done) {
          completeAgentMessage(ollamaSessionId.value)
          ollamaSessionId.value = null
          return
        }
        if (payload.token) {
          appendPart(payload.sessionId, { type: 'text', text: payload.token })
        }
        return
      }

      // Route to background conversations
      for (const [, state] of backgroundStates) {
        if (state.ollamaSessionId === payload.sessionId) {
          if (payload.done) {
            state.ollamaSessionId = null
            completeAgentMessage(payload.sessionId)
            return
          }
          if (payload.token) {
            appendPart(payload.sessionId, { type: 'text', text: payload.token })
          }
          return
        }
      }
    })

    // Clean up persistent stream state when a session ends via idle timeout
    window.api.onStreamIdleEnd((payload) => {
      const { conversationId, terminalId } = payload
      persistentStreamConvIds.delete(conversationId)
      recordSessionEnd(conversationId, 'idle-timeout')
      backgroundTerminals.delete(terminalId)
      // If this was the foreground conversation's stream, clear turn state
      if (
        currentConversationId.value === conversationId &&
        streamingTurnTerminalId.value === terminalId
      ) {
        completeAgentMessage(terminalId, true)
      }
    })

    const appStore = useAppStore()
    watch(
      () => appStore.currentProject?.path,
      () => loadSlashCommands()
    )

    const lastId = (await window.api.storeGet('chat.lastConversationId')) as string | null
    if (lastId) {
      try {
        const conv = await window.api.chatGetConversation(lastId)
        if (conv) await switchConversation(lastId)
      } catch {
        // Conversation may have been deleted — ignore
      }
    }
  }

  // Register project lifecycle cleanup
  const lifecycle = useProjectLifecycle()
  lifecycle.onProjectClose(() => {
    clearChat()
    conversations.value = []
    sidebarOpen.value = false
  })

  return {
    messages,
    scrollGeneration,
    selectedAgent,
    selectedEffort,
    fafoMode,
    activeTerminalId,
    streamingTurnTerminalId,
    isStreaming,
    persistentStreamConvIds,
    isReplayingHistory,
    replayTerminalId,
    lastSubmittedPrompt,
    chatSession,
    ollamaModels,
    ollamaSessionId,
    selectedOllamaId,
    ollamaContextSize,
    slashCommands,
    activeSkillSuggestions,
    clearSkillSuggestions,
    setPreserveSkillSuggestions,
    addMessage,
    startAgentMessage,
    appendPart,
    completeAgentMessage,
    setSelectedAgent,
    bindChatWorktree,
    setAgentSessionId,
    setClaudeSessionId,
    clearChat,
    removeLastTurn,
    isOllamaSelection,
    ollamaModelName,
    fetchOllamaModels,
    abortOllama,
    stopCurrentTurn,
    submitOllamaChat,
    consumeOllamaError,
    loadSlashCommands,
    currentConversationId,
    ensureConversation,
    persistMessage,
    sidebarOpen,
    conversations,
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
    hasActiveTerminal,
    switchConversation,
    startNewChat,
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
    gagGif: p.gagGif ?? undefined,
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
          const total = p.files.reduce((s, f) => s + f.additions + f.deletions, 0)
          return `[${p.files.length} file${p.files.length === 1 ? '' : 's'} changed, ${total} modifications]`
        }
        case 'thinking':
        case 'tool-use':
        case 'tool-result':
          return ''
      }
    })
    .filter(Boolean)
    .join('\n\n')
}

async function injectDiffCard(
  terminalId: string,
  msg: import('../types').ChatMessage,
  allMessages: import('../types').ChatMessage[]
): Promise<void> {
  const terminalStore = useTerminalStore()
  const tab = terminalStore.allTabs.find((t) => t.id === terminalId)
  if (!tab) return

  // Prefer the per-message baseline (set at user submit time) over the tab-level
  // baseline so sequential one-shot turns each show only their own changes.
  const userMsg = tab.userMsgId ? allMessages.find((m) => m.id === tab.userMsgId) : undefined
  const baselineSha = userMsg?.baselineSha ?? tab.baselineSha
  const untrackedBaseline = userMsg?.untrackedBaseline ?? tab.untrackedBaseline

  if (!baselineSha) return

  try {
    const allFiles = await window.api.gitDiffPatch(baselineSha, tab.cwd)
    // Filter out files that were already dirty before the agent ran so we only
    // show changes the agent actually made.
    const preExisting = new Set(untrackedBaseline ?? [])
    const files = allFiles.filter((f) => !preExisting.has(f.filePath))
    if (files.length === 0) return

    if (!msg.parts) msg.parts = []
    msg.parts.push({
      type: 'diff-card',
      baselineSha,
      cwd: tab.cwd,
      files
    })
    msg.content = buildFlatContent(msg.parts)
  } catch (err) {
    console.warn('[diff-card] failed to capture diff:', err)
  }
}

/**
 * If a completed message contains EnterPlanMode / ExitPlanMode tool-use
 * boundaries, collapses the span (inclusive) into a single `plan` part.
 * Text parts between the boundaries become the plan content. Parts outside
 * the span are preserved.
 */
function injectPlanPart(msg: import('../types').ChatMessage): void {
  if (!msg.parts) return
  if (msg.parts.some((p) => p.type === 'plan')) return

  const enterIdx = msg.parts.findIndex(
    (p) => p.type === 'tool-use' && p.toolName === 'EnterPlanMode'
  )
  if (enterIdx === -1) return

  const exitIdx = msg.parts.findIndex(
    (p, i) => i > enterIdx && p.type === 'tool-use' && p.toolName === 'ExitPlanMode'
  )

  const spanEnd = exitIdx !== -1 ? exitIdx : msg.parts.length

  const planSpan = msg.parts.slice(enterIdx + 1, spanEnd)

  // Find the last Write/Edit tool-use that wrote a file during plan mode —
  // that file IS the plan document the agent produced.
  const writeToolPart = [...planSpan]
    .reverse()
    .find(
      (p): p is Extract<ChatMessagePart, { type: 'tool-use' }> =>
        p.type === 'tool-use' && (p.toolName === 'Write' || p.toolName === 'Edit') && !!p.filePath
    )

  // Text parts between Enter and Exit are agent commentary — use as fallback summary.
  const summaryText = planSpan
    .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
    .map((p) => p.text)
    .join('\n')

  const planPart: ChatMessagePart = {
    type: 'plan',
    content: summaryText,
    filePath: writeToolPart?.filePath,
    status: 'pending'
  }

  // Remove the Enter→Exit span and place the plan card at the END so the
  // agent's pre-plan preamble and post-plan text render above it.
  const before = msg.parts.slice(0, enterIdx)
  const after = exitIdx !== -1 ? msg.parts.slice(exitIdx + 1) : []
  msg.parts = [...before, ...after, planPart]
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

  console.debug('[MCQ] check', {
    textPartCount: textParts.length,
    joinedLength: joined.length,
    matched: !!mcq,
    preview: joined.slice(-200)
  })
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
