// SQLite persistence, hydration, windowing and LRU eviction.
import type { RewindPoint } from '@shared/streamEvents'
import { dockviewApi } from '../dockviewApi'
import { parsePanelId } from '@shared/panelId'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useUsageStore } from '@renderer/stores/usage'
import { markRaw, ref, toRaw, watch } from 'vue'
import type { ChatMessage, ChatMessagePart } from '../../types'
import type { CompactionDividerPart } from '@shared/chat'
import { isExecutorSessionId } from '@shared/executors'
import {
  CHAT_MESSAGES_PAGE_SIZE,
  type ChatMessagesPage,
  type Conversation,
  type CreateMessageInput
} from '@shared/chatDb'
import type { SessionStopReason } from '@shared/sessionStop'
import { stopMarkerKind } from '@renderer/utils/conversationHistory'
import { perfSpan } from '../../utils/perfMarks'
import type { AgentBrand } from '@shared/adapters/types'
import { DRAFT_KEY, parseEffort, toRuntimeMessage } from './shared'
import { onAppEvent } from '@renderer/utils/appEvents'
import type { HydrationContext } from './context'
import { diagEvent } from '@renderer/diagnostics/install'
import { serializeError } from '@shared/diagnostics'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the API is the inferred return; see ./context
export function createHydration(c: HydrationContext) {
  const {
    _currentConvId,
    _hubConvId,
    agentActivity,
    agentCommands,
    convStates,
    conversationTasks,
    ensureConvState,
    ensureModelsForAgent,
    getAgentById,
    markCutOff,
    pendingPermissions,
    persistentStreamConvIds,
    readState,
    replayActiveTurn,
    runConvWrite,
    settingsStore,
    settleUnfinished,
    skillSuggestionsByConv,
    spaceSlotsByChat,
    summaryOf
  } = c

  const MAX_BACKGROUND_CONVERSATIONS = 3

  const focusOrder: string[] = []

  function touchConversationFocus(convId: string): void {
    const i = focusOrder.indexOf(convId)
    if (i !== -1) focusOrder.splice(i, 1)
    focusOrder.push(convId)

    if (focusOrder.length > 50) focusOrder.splice(0, focusOrder.length - 50)
  }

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

      if (key === _hubConvId.value || spaceFocuses.has(key)) continue
      if (bound.has(key)) continue
      if (recent.has(key)) continue

      // Never evict a conversation with a live or parked turn — its streaming bubble, queued backlog,
      // or pending permission would be lost.
      if (state.activeTerminalId || state.streamingTurnTerminalId) continue
      if (persistentStreamConvIds.has(key)) continue
      if (state.backgroundWaitTasks.length > 0) continue
      if (state.messageQueue.length > 0) continue
      if ((pendingPermissions.get(key)?.length ?? 0) > 0) continue
      convStates.delete(key)
      useContextCardsStore().dropTray(key)
      agentActivity.delete(key)
      agentCommands.delete(key)
      conversationTasks.delete(key)
      skillSuggestionsByConv.delete(key)

      if (backgroundTasks.countFor(key) === 0) backgroundTasks.dropConversation(key)
      const i = focusOrder.indexOf(key)
      if (i !== -1) focusOrder.splice(i, 1)
    }
  }

  watch(_currentConvId, (id) => {
    if (id) touchConversationFocus(id)
    evictStaleConversations()
  })

  /** What `msg` goes in front of when it is saved. Empty for the newest message. */
  function idsAfter(conversationId: string, msg: ChatMessage): string[] {
    const messages = convStates.get(conversationId)?.messages ?? []
    const at = messages.indexOf(msg)
    return at === -1 ? [] : messages.slice(at + 1).map((m) => m.id)
  }

  /**
   * A stop marker waits on its message's entry so its row is never written first, and Retry's
   * deletes wait too, so a delete never precedes its insert.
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

  onAppEvent('chat:subagent-run-changed', ({ convId, taskId, task, steps }) =>
    runConvWrite(convId, 'subagent run', () =>
      window.api.chatUpsertSubagentRun({ conversationId: convId, taskId, task, steps })
    ).then(() => undefined)
  )

  /**
   * `'replace'` is for a streamed reply, which main writes too under the turn's own id (R1-10):
   * this is the desk's richer version of that row. Left unset everywhere else, where a collision
   * still throws and is reported.
   */
  function persistMessage(
    conversationId: string,
    msg: ChatMessage,
    onConflict?: CreateMessageInput['onConflict']
  ): Promise<boolean> {
    return trackPersist(msg.id, writeMessage(conversationId, msg, onConflict))
  }

  /**
   * Saves `msg` once the write of the message it belongs to has settled. The wait is tracked under
   * the new row's id, so a Retry that deletes it waits too.
   */
  function persistAfter(
    conversationId: string,
    msg: ChatMessage,
    afterId?: string
  ): Promise<boolean> {
    const first = afterId ? inflightPersist.get(afterId) : undefined
    if (!first) return persistMessage(conversationId, msg)
    const run = first
      .catch((err: unknown) => {
        diagEvent(
          'chat:persist',
          'the message before a marker was not saved; its own failure was already reported',
          { conversationId, messageId: afterId, error: serializeError(err) },
          'debug'
        )
        return undefined
      })
      .then(() => persistMessage(conversationId, msg))
    return trackPersist(msg.id, run)
  }

  /** Waits for the row's own write: a stopped reply is still being saved when its turn ends. */
  function persistRewindPoint(
    conversationId: string,
    messageId: string,
    point: RewindPoint
  ): Promise<unknown> {
    const save = (): Promise<unknown> =>
      runConvWrite(conversationId, 'rewind point', () =>
        window.api.chatSetRewindPoint(conversationId, messageId, point)
      )
    return trackPersist(
      messageId,
      (inflightPersist.get(messageId) ?? Promise.resolve()).then(save, save)
    )
  }

  /** Chains behind any in-flight insert for the same id, so the row exists before the UPDATE runs. */
  function persistMessageUpdate(conversationId: string, msg: ChatMessage): Promise<boolean> {
    const prev = inflightPersist.get(msg.id)
    const run = async (): Promise<boolean> => {
      if (prev) {
        await prev.catch(() => {
          // Prior insert failure is already reported by its own chain.
        })
      }
      if (isExecutorSessionId(conversationId)) return true
      const rawMsg = toRaw(msg)
      const rawParts = rawMsg.parts ? rawMsg.parts.map((p) => ({ ...toRaw(p) })) : undefined
      const res = await runConvWrite(conversationId, 'Updating message', () =>
        window.api.chatUpdateMessage(conversationId, rawMsg.id, rawMsg.content, rawParts)
      )
      if (res === null) return false
      const summary = summaryOf(conversationId)
      if (summary) summary.updatedAt = Date.now()
      return true
    }
    return trackPersist(msg.id, run())
  }

  function rowInput(conversationId: string, msg: ChatMessage): CreateMessageInput {
    const rawMsg = toRaw(msg)
    return {
      id: rawMsg.id,
      role: rawMsg.role,
      content: rawMsg.content,
      displayContent: rawMsg.displayContent ?? undefined,
      timestamp: rawMsg.timestamp,
      terminalId: rawMsg.terminalId ?? undefined,
      agentLabel: rawMsg.agentLabel ?? undefined,
      agentIcon: rawMsg.agentIcon ?? undefined,
      agentBrand: rawMsg.brand ?? undefined,
      agentModel: rawMsg.model || undefined,
      rewindPoint: rawMsg.rewindPoint && { ...toRaw(rawMsg.rewindPoint) },
      before: idsAfter(conversationId, msg)
    }
  }

  /**
   * Save a reply that is still being written: `parts` from `fromPart` on, which is all that
   * changed. Its content stays empty until the final `persistMessage`. False when it has to be
   * saved again from the start.
   */
  function persistUnfinished(
    conversationId: string,
    msg: ChatMessage,
    parts: ChatMessagePart[],
    fromPart: number
  ): Promise<boolean> {
    const input = {
      ...rowInput(conversationId, msg),
      content: '',
      parts: parts.slice(fromPart)
    }
    const write = runConvWrite(conversationId, 'Saving message', () =>
      window.api.chatSaveUnfinished(conversationId, input, fromPart)
    )
    return trackPersist(
      msg.id,
      write.then((saved) => saved === true)
    )
  }

  async function writeMessage(
    conversationId: string,
    msg: ChatMessage,
    onConflict?: CreateMessageInput['onConflict']
  ): Promise<boolean> {
    if (isExecutorSessionId(conversationId)) return true
    const rawMsg = toRaw(msg)
    const input: CreateMessageInput = {
      ...rowInput(conversationId, msg),
      parts: rawMsg.parts?.map((p) => ({ ...toRaw(p) })),
      ...(onConflict && { onConflict })
    }
    const res = await runConvWrite(conversationId, 'Saving message', () =>
      window.api.chatAddMessage(conversationId, input)
    )
    if (res === null) return false

    const summary = summaryOf(conversationId)
    if (summary) {
      if (!stopMarkerKind(rawMsg)) {
        summary.messageCount += 1
        summary.lastMessagePreview = rawMsg.content
        summary.updatedAt = Date.now()
      }
    } else {
      await c.loadConversations()
    }
    return true
  }

  function messageWindowSize(): number {
    const raw = settingsStore.get('chat.messageWindowSize') as number
    const n = Math.floor(raw)
    return Number.isFinite(n) && n >= 1 ? n : CHAT_MESSAGES_PAGE_SIZE
  }

  async function settleWritesFor(conversationId: string): Promise<void> {
    const messages = convStates.get(conversationId)?.messages ?? []
    await Promise.allSettled(messages.flatMap((m) => inflightPersist.get(m.id) ?? []))
  }

  /**
   * Skips a conversation that is mid-turn or not loaded; the next hydrate reads the new rows.
   * Writes in flight land first, or a message that left memory would lose its place in the sort
   * order.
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

  function seedCompaction(convId: string, count: number, messages: ChatMessage[]): void {
    let last: Parameters<ReturnType<typeof useUsageStore>['seedCompaction']>[2]
    for (let i = messages.length - 1; i >= 0 && !last; i--) {
      const m = messages[i]
      const part = m.parts?.filter(isDivider).at(-1)
      if (part) {
        last = {
          at: part.at ?? Date.parse(m.timestamp),
          trigger: part.trigger,
          preTokens: part.preTokens,
          postTokens: part.postTokens
        }
      }
    }
    useUsageStore().seedCompaction(convId, count, last)
  }

  function isDivider(p: ChatMessagePart): p is CompactionDividerPart {
    return p.type === 'compaction-divider'
  }

  /**
   * What cut the last turn off, when it never ended and no session is left to end it: its reply is
   * still unfinished, or Kleron has restarted since a prompt that got none.
   */
  function neverEnded(
    conv: Conversation | null,
    messages: ChatMessage[],
    unfinished: readonly string[]
  ): SessionStopReason | null {
    const last = messages.at(-1)
    const ownChat = !!conv && (!conv.origin || conv.origin.kind === 'hub')
    if (!ownChat || !last) return null
    const restarted = Date.parse(last.timestamp) < performance.timeOrigin
    if (unfinished.includes(last.id)) return restarted ? 'app-quit' : 'space-closed'
    return last.role === 'user' && restarted ? 'app-quit' : null
  }

  /**
   * The newest page, with a reply that was never finished. One whose final save is still under way
   * is read again once that has landed, so it is not taken for cut off.
   */
  async function newestPage(conversationId: string): Promise<ChatMessagesPage> {
    const read = (): Promise<ChatMessagesPage> =>
      window.api.chatGetMessages(conversationId, { limit: messageWindowSize(), unfinished: true })
    const page = await read()
    const saves = page.messages.flatMap((m) => (m.unfinished && inflightPersist.get(m.id)) || [])
    if (!saves.length) return page
    await Promise.allSettled(saves)
    return read()
  }

  function hydrateConversation(conversationId: string, restored?: Conversation): Promise<void> {
    const state = ensureConvState(conversationId)
    if (state.hydrated) return Promise.resolve()
    if (state.hydrating) return state.hydrating
    const pending = readConversation(conversationId, restored).finally(() => {
      const current = convStates.get(conversationId)
      if (current?.hydrating === pending) current.hydrating = null
    })
    state.hydrating = pending
    return pending
  }

  async function readConversation(conversationId: string, restored?: Conversation): Promise<void> {
    const state = convStates.get(conversationId)
    if (!state) return
    const endPerf = perfSpan('chat:hydrateConversation')
    try {
      const [page, conv, alive] = await Promise.all([
        newestPage(conversationId),
        restored ?? window.api.chatGetConversation(conversationId),
        window.api.claudeStreamIsAlive(conversationId).catch((err) => {
          diagEvent(
            'chat:hydration',
            'stream liveness check failed; treating stream as dead',
            { conversationId, error: serializeError(err) },
            'warn'
          )
          return false
        })
      ])

      if (state !== convStates.get(conversationId) || state.hydrated) return

      // DB-loaded messages are already complete — keep them out of the reactive graph entirely rather
      // than proxying full histories per thread.
      state.messages = page.messages.map((p) => markRaw(toRuntimeMessage(p)))

      state.windowBaseSortOrder = page.messages[0]?.sortOrder ?? 0
      state.hasMoreOlder = page.hasMore
      state.loadingOlder = false
      seedCompaction(conversationId, conv?.compactionCount ?? 0, state.messages)
      const unfinished = page.messages.filter((m) => m.unfinished).map((m) => m.id)
      if (!alive) {
        for (const id of unfinished) settleUnfinished(conversationId, id)
        const reason = neverEnded(conv, state.messages, unfinished)
        if (reason) markCutOff(conversationId, state, { reason }, state.messages.at(-1)?.id)
      }
      state.cwd = conv?.cwd ?? null

      // Prefer the pinned composer selection's brand, then the legacy 'claude' key, so rows saved
      // before `sessionIds` was keyed by brand still resume.
      const rawSessionIds = conv?.sessionIds ?? {}
      const composerAgentId = conv?.composerSelection?.agentId
      const hydrateBrand = composerAgentId ? getAgentById(composerAgentId)?.brand : undefined

      // Must follow resolvedSessionId's fallback: attributing a legacy `claude` session id to another
      // brand would write the next event to the wrong slot.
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

      if (conv?.composerSelection) {
        state.agentId = conv.composerSelection.agentId
        state.effort = parseEffort(conv.composerSelection.effort)
        state.autoContinue = conv.composerSelection.autoContinue ?? null
        ensureModelsForAgent(state.agentId)
      }
      // Carry on where the chat was: a restart must not move it out of the user's checkout, or into it.
      state.placement = conv?.placement ?? null
      state.fafoMode = state.placement?.reason === 'fafo'
      state.hydrated = true

      // A subagent often finishes after its spawning message was saved, so its card is backfilled
      // here. The store is called lazily to break the chat ↔ backgroundTasks import cycle.
      void useBackgroundTasksStore().hydrateConversation(conversationId)
      if (alive) await replayActiveTurn(conversationId, unfinished)
    } finally {
      endPerf()
    }
  }

  async function loadOlderMessages(conversationId: string | null): Promise<void> {
    if (!conversationId) return
    const state = convStates.get(conversationId)
    if (!state || !state.hasMoreOlder || state.loadingOlder) return
    state.loadingOlder = true
    try {
      const page = await window.api.chatGetMessages(conversationId, {
        limit: messageWindowSize(),
        beforeSortOrder: state.windowBaseSortOrder,
        unfinished: true
      })
      const s = convStates.get(conversationId)
      if (!s) return
      if (page.messages.length > 0) {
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

  const showEarlierSignal = ref<{ convId: string; n: number } | null>(null)
  function requestShowEarlier(convId: string | null): void {
    if (!convId) return
    showEarlierSignal.value = { convId, n: (showEarlierSignal.value?.n ?? 0) + 1 }
  }

  const rolodexStepSignal = ref<{ convId: string; dir: 1 | -1; n: number } | null>(null)
  function requestRolodexStep(convId: string | null, dir: 1 | -1): void {
    if (!convId) return
    rolodexStepSignal.value = { convId, dir, n: (rolodexStepSignal.value?.n ?? 0) + 1 }
  }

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

  function hasMoreOlderFor(convId: string | null): boolean {
    return readState(convId).hasMoreOlder
  }

  function loadingOlderFor(convId: string | null): boolean {
    return readState(convId).loadingOlder
  }

  return {
    inflightPersist,
    trackPersist,
    persistRewindPoint,
    persistMessage,
    persistAfter,
    persistUnfinished,
    persistMessageUpdate,
    settleWritesFor,
    reloadMessagesFor,
    hydrateConversation,
    loadOlderMessages,
    showEarlierSignal,
    requestShowEarlier,
    rolodexStepSignal,
    requestRolodexStep,
    revealMessageRequest,
    requestRevealMessage,
    takeRevealMessage,
    hasMoreOlderFor,
    loadingOlderFor
  }
}
