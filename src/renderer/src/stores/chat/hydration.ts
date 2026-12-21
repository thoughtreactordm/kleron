// SQLite persistence, hydration, windowing and LRU eviction (WS47-6).

import { dockviewApi } from '../dockviewApi'
import { parsePanelId } from '@shared/panelId'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useUsageStore } from '@renderer/stores/usage'
import { markRaw, ref, toRaw, watch } from 'vue'
import type { ChatMessage, ChatMessagePart } from '../../types'
import type { CompactionDividerPart } from '@shared/chat'
import { isExecutorSessionId } from '@shared/executors'
import { CHAT_MESSAGES_PAGE_SIZE, type Conversation, type CreateMessageInput } from '@shared/chatDb'
import { stopMarkerKind } from '@renderer/utils/conversationHistory'
import { perfSpan } from '../../utils/perfMarks'
import type { AgentBrand } from '@shared/adapters/types'
import { DRAFT_KEY, parseEffort, toRuntimeMessage } from './shared'
import { onAppEvent } from '@renderer/utils/appEvents'
import type { HydrationContext } from './context'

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
    pendingPermissions,
    persistentStreamConvIds,
    readState,
    replayActiveTurn,
    runConvWrite,
    settingsStore,
    skillSuggestionsByConv,
    spaceSlotsByChat,
    summaryOf
  } = c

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
      agentCommands.delete(key)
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

  // backgroundTasks sits below chat and announces runs to persist (WS47-6).
  onAppEvent('chat:subagent-run-changed', ({ convId, taskId, task, steps }) =>
    runConvWrite(convId, 'subagent run', () =>
      window.api.chatUpsertSubagentRun({ conversationId: convId, taskId, task, steps })
    ).then(() => undefined)
  )

  /**
   * `onConflict` names what happens when the row is already there. A streamed
   * reply is written by main as well, under the turn's own id (R1-10), so those
   * pass `'replace'`: this is the desk's richer version of the same row. Every
   * other write leaves it unset, where a collision still throws and is reported.
   */
  function persistMessage(
    conversationId: string,
    msg: ChatMessage,
    onConflict?: CreateMessageInput['onConflict']
  ): Promise<boolean> {
    return trackPersist(msg.id, writeMessage(conversationId, msg, onConflict))
  }

  /**
   * Persist an in-place update to an already-created message (e.g. a late
   * background tool result landing after turn end). Chains behind any in-flight
   * insert for the same message id so the row exists before UPDATE runs, and
   * updates `updatedAt` / `lastMessagePreview` without bumping `messageCount`.
   */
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

  async function writeMessage(
    conversationId: string,
    msg: ChatMessage,
    onConflict?: CreateMessageInput['onConflict']
  ): Promise<boolean> {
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
      parts: rawParts,
      ...(onConflict && { onConflict })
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
      await c.loadConversations()
    }
    return true
  }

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

  /**
   * Hand the HUD a hydrated chat's compaction count, and when its newest loaded
   * divider says, when the last one happened (spec-chat-compaction CC3).
   */
  function seedCompaction(convId: string, count: number, messages: ChatMessage[]): void {
    let last: Parameters<ReturnType<typeof useUsageStore>['seedCompaction']>[2]
    for (let i = messages.length - 1; i >= 0 && !last; i--) {
      const m = messages[i]
      const part = m.role === 'system' ? m.parts?.find(isDivider) : undefined
      if (part) {
        last = {
          at: Date.parse(m.timestamp),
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

  // Boot, panel mount and an explicit switch can all request the same tail.
  // Keep the pending read on its own state so closing a space drops it too.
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
      // Read the latest page alongside session liveness. Older pages stay on demand.
      const [page, conv, alive] = await Promise.all([
        window.api.chatGetMessages(conversationId, { limit: messageWindowSize() }),
        restored ?? window.api.chatGetConversation(conversationId),
        window.api.claudeStreamIsAlive(conversationId).catch(() => false)
      ])

      if (state !== convStates.get(conversationId) || state.hydrated) return
      // DB-loaded messages are already complete — keep them out of the reactive
      // graph entirely (WS20-10) rather than proxying full histories per thread.
      state.messages = page.messages.map((p) => markRaw(toRuntimeMessage(p)))
      // Oldest loaded message's sortOrder anchors both the index offset and the
      // older-page cursor. Empty page → 0 (a fresh thread grows from sortOrder 0).
      state.windowBaseSortOrder = page.messages[0]?.sortOrder ?? 0
      state.hasMoreOlder = page.hasMore
      state.loadingOlder = false
      seedCompaction(conversationId, conv?.compactionCount ?? 0, state.messages)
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
      // Restore composer agent/effort. FAFO stays off (reload-ephemeral).
      if (conv?.composerSelection) {
        state.agentId = conv.composerSelection.agentId
        state.effort = parseEffort(conv.composerSelection.effort)
        ensureModelsForAgent(state.agentId)
      }
      state.fafoMode = false
      state.hydrated = true
      // Backfill retained subagent cards this conversation's messages can't carry
      // themselves (parts are insert-only; a subagent often finishes after its
      // spawning message was persisted). Lazy call, not a top-level `useXStore()`,
      // to break the chat↔backgroundTasks import cycle — same shape as chat↔layout.
      void useBackgroundTasksStore().hydrateConversation(conversationId)
      if (alive) await replayActiveTurn(conversationId)
    } finally {
      endPerf()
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
   * Palette-driven Rolodex step (next/previous mark). Like `showEarlierSignal`,
   * the palette can't reach the panel's scroller, so the panel showing `convId`
   * watches this and steps its own Rolodex. `n` makes repeats re-fire.
   */
  const rolodexStepSignal = ref<{ convId: string; dir: 1 | -1; n: number } | null>(null)
  function requestRolodexStep(convId: string | null, dir: 1 | -1): void {
    if (!convId) return
    rolodexStepSignal.value = { convId, dir, n: (rolodexStepSignal.value?.n ?? 0) + 1 }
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

  return {
    MAX_BACKGROUND_CONVERSATIONS,
    focusOrder,
    touchConversationFocus,
    boundChatConversationIds,
    evictStaleConversations,
    resolveMessageIndex,
    inflightPersist,
    trackPersist,
    persistMessage,
    persistMessageUpdate,
    writeMessage,
    messageWindowSize,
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
