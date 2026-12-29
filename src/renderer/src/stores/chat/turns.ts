// Turn control for chat: session ids, clear, rewind/retry, and stop with stop markers.
import { markRaw, toRaw } from 'vue'
import { forkMarkerKey, syncedMsgKey } from '@renderer/composables/useAgentConfig'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useUsageStore } from '@renderer/stores/usage'
import { AGENT_BRANDS, type AgentBrand } from '@shared/adapters/types'
import type { HandoffDividerPart } from '@shared/chat'
import { isExecutorSessionId } from '@shared/executors'
import { KLERON_MCP_REQUEST_PREFIX } from '@shared/permissions'
import { placementChangeText, samePlace, type ChatPlacement } from '@shared/chatPlacement'
import type { KeptAnswer } from '@shared/chatDb'
import { STOP_MARKER_TOKEN, type StopMarkKind } from '@shared/chatStopMarker'
import type { SessionStopReason } from '@shared/sessionStop'
import type { RewindTarget } from '@shared/streamEvents'
import { changedFiles } from '@renderer/utils/changedFiles'
import { stopMarkerKind } from '@renderer/utils/conversationHistory'
import { handoffDividerLabel } from '@renderer/utils/handoff'
import type { ChatMessage, ChatMessagePart } from '../../types'
import { notifyError } from '@renderer/utils/notifyError'
import { DRAFT_KEY, STREAM_PREFIX, toRuntimeMessage } from './shared'
import type { LastTurn, RetryRoute } from './types'
import { onAppEvent } from '@renderer/utils/appEvents'
import type { TurnsContext } from './context'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the API is the inferred return; see ./context
export function createTurns(c: TurnsContext) {
  const {
    _currentConvId,
    applyBufferedParts,
    completeAgentMessage,
    convStates,
    conversationTasks,
    dropPermission,
    endSession,
    ensureConvState,
    findStreamingMessage,
    inflightPersist,
    isHoldingEvents,
    isStreamingFor,
    keyFor,
    notifyScroll,
    ownerKeyOf,
    pendingPermissions,
    persistAfter,
    persistMessage,
    readState,
    reportPersistFailure,
    resetViewState,
    runConvWrite,
    settingsStore,
    summaryOf,
    terminalOwner
  } = c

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

  function unbindChatWorktree(convId: string): void {
    const session = readState(convId).chatSession
    delete session.worktreeId
    delete session.worktreePath
    endSession(convId, 'worktree-lost')
  }

  onAppEvent('worktree:conversation-unbound', ({ convId }) => unbindChatWorktree(convId))

  /** A session of `convId` just started here. A chat that moved gets one line saying so. */
  function recordPlacement(convId: string, placement: ChatPlacement): void {
    const state = ensureConvState(convId)
    const before = state.placement
    state.placement = placement
    runConvWrite(convId, 'chat folder', () =>
      window.api.chatUpdateConversation(convId, { placement })
    ).catch(reportPersistFailure('chat folder'))

    if (!before || samePlace(before, placement)) return
    const line: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'system',
      content: placementChangeText(before, placement),
      timestamp: new Date().toISOString()
    }
    // Above the reply that is about to stream.
    const at = state.messages.at(-1)?.streaming ? state.messages.length - 1 : state.messages.length
    state.messages.splice(at, 0, line)
    notifyScroll()
    persistMessage(convId, line).catch(reportPersistFailure('folder change line'))
  }

  /** Record that the current turn's user dispatch was accepted by `brand`. */
  function markTurnAccepted(convId: string, brand: AgentBrand, userMsgId?: string): void {
    if (!convId || convId === DRAFT_KEY || isExecutorSessionId(convId)) return
    ensureConvState(convId).acceptedTurn = { brand, userMsgId }
  }

  /**
   * Advance `sessionIds[<brand>SyncedMsgId]` to `messageId` and persist it via
   * `chatUpdateConversation` (spec-mid-chat-agent-handoff AH4, §3.2).
   */
  function advanceSyncWatermark(
    convId: string,
    brand: AgentBrand | undefined,
    messageId: string | undefined
  ): void {
    if (!convId || convId === DRAFT_KEY || isExecutorSessionId(convId)) return
    if (!brand || !messageId) return
    const state = ensureConvState(convId)
    const key = syncedMsgKey(brand)
    const prev = state.chatSession.sessionIds ?? {}
    if (prev[key] === messageId) return
    const ids: Record<string, string> = { ...prev, [key]: messageId }
    state.chatSession.sessionIds = ids
    runConvWrite(convId, 'sync watermark', () =>
      window.api.chatUpdateConversation(convId, { sessionIds: ids })
    ).catch(reportPersistFailure('sync watermark'))
  }

  /**
   * Insert and persist a standalone `role: 'system'` `handoff-divider` row
   * immediately before `beforeMessageId` (spec-mid-chat-agent-handoff AH7).
   */
  function recordHandoffDivider(
    convId: string,
    part: HandoffDividerPart,
    beforeMessageId?: string
  ): void {
    if (!convId || convId === DRAFT_KEY || isExecutorSessionId(convId)) return
    const state = ensureConvState(convId)
    const msg: ChatMessage = markRaw({
      id: crypto.randomUUID(),
      role: 'system',
      content: handoffDividerLabel(part),
      timestamp: new Date().toISOString(),
      parts: [part]
    })
    const beforeIdx = beforeMessageId
      ? state.messages.findIndex((m) => m.id === beforeMessageId)
      : -1
    const at =
      beforeIdx !== -1
        ? beforeIdx
        : state.messages.at(-1)?.streaming
          ? state.messages.length - 1
          : state.messages.length
    state.messages.splice(at, 0, msg)
    if (convId === keyFor(_currentConvId.value)) notifyScroll()
    persistMessage(convId, msg).catch(reportPersistFailure('handoff divider'))
  }

  function setClaudeSessionId(sessionId: string, terminalId?: string): void {
    const convKey = terminalId
      ? (ownerKeyOf(terminalId) ?? keyFor(_currentConvId.value))
      : keyFor(_currentConvId.value)
    const state = ensureConvState(convKey)
    state.chatSession.claudeSessionId = sessionId

    if (convKey !== DRAFT_KEY) {
      const agentId = state.chatSession.agentId

      // Use the brand that started this stream, not the composer's current one, which can change
      // mid-stream and would put the session id in the wrong slot. 'claude' covers legacy rows.
      const brand = state.chatSession.brand ?? 'claude'
      const prev = state.chatSession.sessionIds ?? {}
      const ids: Record<string, string> = { ...prev, [brand]: sessionId }
      if (agentId) ids[`${brand}AgentId`] = agentId

      if (prev[brand] !== sessionId) delete ids[forkMarkerKey(brand)]
      state.chatSession.sessionIds = ids
      runConvWrite(convKey, 'session ids', () =>
        window.api.chatUpdateConversation(convKey, { sessionIds: ids })
      ).catch(reportPersistFailure('session ids'))
    }
  }

  function clearChat(convId?: string | null): void {
    const id = convId !== undefined ? convId : _currentConvId.value
    if (id) {
      // Clear ends the CLI processes too; otherwise they keep running for hours. The session id is
      // already in SQLite, so the thread can still be resumed.
      const state = convStates.get(id)
      endSession(id, 'cleared')
      if (state?.activeTerminalId) {
        window.api.terminalKill({ id: state.activeTerminalId })
      }
      conversationTasks.delete(id)
      for (const [term, key] of terminalOwner) {
        if (key === id) terminalOwner.delete(term)
      }

      // Drop the usage snapshot too, or its stale `sessionStartedAt` keeps the HUD "session lifetime"
      // timer counting from this now-dead session.
      useUsageStore().clearForConversation(id)

      // Resets the live state in place rather than deleting it, so a bound panel showing this
      // conversation renders an empty transcript instead of falling through to the shared draft
      // state.
      resetViewState(id)
    }

    // Only the focused draft panel returns to a blank draft; clearing a bound background
    // conversation must not steal global focus from another panel.
    if (id === _currentConvId.value) {
      resetViewState(null)
      _currentConvId.value = null
    }
  }

  /**
   * The last question and all that came of it, answered or not. Its markers and dividers go with it,
   * or they would sit on an earlier message. Lines about the chat itself (it moved folder, a job
   * started) are no part of the turn.
   */
  function lastTurnFor(convId: string | null): LastTurn | null {
    if (convId !== null && !convStates.has(convId)) return null
    const msgs = readState(convId).messages
    const at = msgs.findLastIndex((m) => m.role === 'user')
    if (at === -1) return null
    const isPart = (m: ChatMessage, type: ChatMessagePart['type']): boolean =>
      m.role === 'system' && !!m.parts?.some((p) => p.type === type)
    const after = msgs.slice(at + 1)
    let from = at
    // What an earlier agent handed over for this turn.
    while (from > 0 && isPart(msgs[from - 1], 'handoff-divider')) from--
    return {
      question: msgs[at],
      replies: after.filter((m) => m.role === 'agent'),
      notes: [
        ...msgs.slice(from, at),
        ...after.filter((m) => stopMarkerKind(m) || isPart(m, 'compaction-divider'))
      ]
    }
  }

  /**
   * How to ask `turn` again in Claude's own session as it was before it. Only when nothing is in
   * doubt: a wrong cut would leave out part of the chat, and the history as text never does.
   */
  function retryRouteFor(convId: string, turn: LastTurn): RetryRoute {
    const from = turn.replies.find((m) => m.rewindPoint?.from)?.rewindPoint?.from
    if (from) return { rewind: { ...toRaw(from) } }
    const cut = sessionCutBefore(convId, turn.question.id)
    if (!cut.rewind) return cut
    const current = readState(convId).chatSession.sessionIds?.claude
    if (current !== cut.rewind.sessionId) return { why: 'another session' }
    return { rewind: { ...cut.rewind, dropsMessageId: turn.question.id } }
  }

  function sessionCutBefore(convId: string, messageId: string): RetryRoute {
    const { messages } = readState(convId)
    const at = messages.findIndex((m) => m.id === messageId)
    const before = messages.slice(0, Math.max(at, 0))
    const kept = before.findLast((m) => m.role === 'agent')
    if (!kept) return { why: 'first message' }
    // Its session has no answer to end on after that message.
    if (before.findLast((m) => m.role !== 'system') !== kept) return { why: 'unanswered message' }
    const end = kept.rewindPoint?.end
    if (!end) return { why: 'no saved point' }
    return { rewind: { ...toRaw(end) } }
  }

  function dropFromView(convId: string | null, gone: readonly ChatMessage[]): void {
    const state = readState(convId)
    const ids = new Set(gone.map((m) => m.id))
    for (let i = state.messages.length - 1; i >= 0; i--) {
      if (ids.has(state.messages[i].id)) state.messages.splice(i, 1)
    }
    const summary = convId && summaryOf(convId)
    if (summary) {
      const counted = gone.filter((m) => !stopMarkerKind(m)).length
      summary.messageCount = Math.max(0, summary.messageCount - counted)
      summary.lastMessagePreview =
        state.messages.findLast((m) => !stopMarkerKind(m) && !m.streaming)?.content ?? null
    }
    notifyScroll()
  }

  function forgetSession(ids: Record<string, string>, brand: string): void {
    for (const key of [brand, `${brand}AgentId`, forkMarkerKey(brand), syncedMsgKey(brand)]) {
      delete ids[key]
    }
  }

  function messagesFrom(convId: string, messageId: string): ChatMessage[] {
    const { messages } = readState(convId)
    let at = messages.findIndex((m) => m.id === messageId && m.role === 'user')
    if (at === -1) return []
    while (messages[at - 1]?.parts?.some((p) => p.type === 'handoff-divider')) at--
    return messages.slice(at)
  }

  /**
   * Takes a chat back to before one of the user's messages, whose text returns to the composer.
   * Returns how many messages went. Throws, with the chat as it was, when they can't be deleted.
   */
  async function removeFrom(convId: string, messageId: string): Promise<number> {
    const gone = messagesFrom(convId, messageId)
    // A row still being written would land after its delete and survive it.
    await Promise.allSettled(gone.map((m) => inflightPersist.get(m.id)))
    const state = readState(convId)
    const goneIds = new Set(gone.map((m) => m.id))
    const answered = new Set(gone.filter((m) => m.role === 'agent').map((m) => m.brand ?? 'claude'))
    const ids: Record<string, string> = { ...state.chatSession.sessionIds }
    for (const brand of AGENT_BRANDS) {
      const synced = ids[syncedMsgKey(brand)]
      // A session that has seen what goes must not be resumed. One of another brand may not have.
      if (!answered.has(brand) && synced && !goneIds.has(synced)) continue
      forgetSession(ids, brand)
    }
    await runConvWrite(convId, 'rewind', () =>
      window.api.chatDeleteMessages(
        convId,
        gone.map((m) => m.id),
        ids
      )
    )
    state.chatSession.sessionIds = ids
    state.chatSession.claudeSessionId = undefined
    dropFromView(convId, gone)
    const question = gone.find((m) => m.id === messageId)
    const text = question?.displayContent ?? question?.content ?? ''
    state.draft = [text, state.draft].filter((t) => t.trim()).join('\n\n')
    return gone.filter((m) => m.role !== 'system').length
  }

  function keptAnswer(convId: string, turn: LastTurn): KeptAnswer | undefined {
    if (!turn.replies.length) return undefined
    const { chatSession, placement } = readState(convId)
    return {
      questionId: turn.question.id,
      sessionIds: { ...toRaw(chatSession.sessionIds) },
      placement: placement && { ...toRaw(placement) },
      changedFiles: changedFiles(turn.replies, placement?.cwd)
    }
  }

  function updateQuestion(convId: string, id: string, change: Partial<ChatMessage>): void {
    const { messages } = readState(convId)
    const at = messages.findIndex((m) => m.id === id)
    if (at !== -1) messages[at] = markRaw({ ...toRaw(messages[at]), ...change })
  }

  /**
   * A retry of `turn` was accepted: its old answer is put away, and the chat points at the new
   * session. The question stays where it is. If the database refuses, the old answer stays above
   * the new one.
   */
  async function replaceTurn(
    convId: string,
    turn: LastTurn,
    next: { agentId: string; brand: AgentBrand; sessionId?: string; rewind?: RewindTarget }
  ): Promise<void> {
    const gone = [...turn.replies, ...turn.notes]
    // A row still being written would land after its delete and survive it.
    await Promise.allSettled(gone.map((m) => inflightPersist.get(m.id)))

    const keep = settingsStore.get('chat.retry.keepAnswers') ? keptAnswer(convId, turn) : undefined
    const session = readState(convId).chatSession
    const ids: Record<string, string> = { ...session.sessionIds }
    // Sessions that hold the old answer must not be resumed.
    for (const brand of new Set([next.brand, ...turn.replies.map((m) => m.brand ?? 'claude')])) {
      forgetSession(ids, brand)
    }
    if (next.sessionId) {
      ids[next.brand] = next.sessionId
      ids[`${next.brand}AgentId`] = next.agentId
    }
    session.agentId = next.agentId
    session.brand = next.brand
    session.claudeSessionId = next.sessionId
    session.sessionIds = ids

    if (next.rewind) noteRewound(convId, next.rewind)

    const saved = await runConvWrite(convId, 'retried turn', () =>
      window.api.chatDeleteMessages(
        convId,
        gone.map((m) => m.id),
        ids,
        keep
      )
    ).catch((err: unknown) => {
      reportPersistFailure('retried turn')(err)
      return null
    })
    if (saved === null) return

    dropFromView(convId, gone)
    const { answers } = turn.question
    const total = (answers?.total ?? 1) + 1
    const otherFiles = [...new Set([...(answers?.otherFiles ?? []), ...(keep?.changedFiles ?? [])])]
    // The first attempt's git baseline would put its changes on the new answer's diff card.
    updateQuestion(convId, turn.question.id, {
      baselineSha: undefined,
      untrackedBaseline: undefined,
      ...(keep && { answers: { shown: total, total, otherFiles } })
    })
  }

  /**
   * The chat goes back to the session that ends with it, so the caller ends the live one first.
   */
  async function showAnswer(convId: string, by: 1 | -1): Promise<void> {
    const turn = lastTurnFor(convId)
    if (!turn?.question.answers) return
    const version = turn.question.answers.shown + by
    const gone = [...turn.replies, ...turn.notes]
    await Promise.allSettled([turn.question, ...gone].map((m) => inflightPersist.get(m.id)))
    const shown = await runConvWrite(convId, 'shown answer', () =>
      window.api.chatShowAnswer({
        conversationId: convId,
        questionId: turn.question.id,
        version,
        messageIds: gone.map((m) => m.id),
        keep: keptAnswer(convId, turn)
      })
    )
    if (!shown) return

    dropFromView(convId, gone)
    updateQuestion(convId, turn.question.id, { answers: shown.answers })
    const state = readState(convId)
    const [before, after] = [shown.before, shown.after].map((side) =>
      side.map((m) => markRaw(toRuntimeMessage(m)))
    )
    state.messages.splice(
      state.messages.findIndex((m) => m.id === turn.question.id),
      0,
      ...before
    )
    state.messages.push(...after)
    if (shown.placement) state.placement = shown.placement

    const brand = after.findLast((m) => m.role === 'agent')?.brand ?? 'claude'
    const session = state.chatSession
    session.brand = brand
    session.agentId = shown.sessionIds[`${brand}AgentId`]
    session.claudeSessionId = shown.sessionIds[brand]
    session.sessionIds = shown.sessionIds

    const summary = summaryOf(convId)
    const counted = [...before, ...after].filter((m) => !stopMarkerKind(m))
    if (summary && counted.length) {
      summary.messageCount += counted.length
      summary.lastMessagePreview = counted.at(-1)!.content
    }
    notifyScroll()
  }

  /** The open reply answers in a cut session, so a Retry of it can cut that one again. */
  function noteRewound(convId: string, from: RewindTarget): void {
    const answer = readState(convId).messages.findLast((m) => m.streaming)
    if (answer) answer.rewindPoint = { from }
  }

  function stopCurrentTurn(
    convId?: string,
    opts?: { pauseQueue?: boolean; endCommands?: boolean; reason?: 'user' | 'push' }
  ): string {
    const key = convId !== undefined ? keyFor(convId) : keyFor(_currentConvId.value)
    const state = convStates.get(key)
    if (!state) return ''

    if (opts?.pauseQueue !== false && state.messageQueue.length > 0) state.queuePaused = true

    const reason = opts?.reason

    const stopTerminal = state.streamingTurnTerminalId ?? state.activeTerminalId
    if (!stopTerminal) return ''

    // This belongs to the conversation that owns the stopped terminal, not always the caller's
    // `state`. Drain buffered parts before the soft stop discards them: a part that arrived with
    // the Stop still counts as output.
    applyBufferedParts(stopTerminal)
    const found = findStreamingMessage(stopTerminal)
    const owner = found?.state ?? state

    // Capture the prompt before any completeAgentMessage call, which clears lastSubmittedPrompt on
    // the owning conversation.
    const prompt = owner.lastSubmittedPrompt

    let mark: { kind: StopMarkKind; at: number; after: string; convKey: string } | null = null
    if (found && reason) {
      const { msg, convKey } = found
      const at = owner.messages.findIndex((m) => m.id === msg.id)
      if (at !== -1 && !msg.parts?.some((p) => p.type !== 'thinking')) {
        const prompted = owner.messages[at - 1]
        owner.messages.splice(at, 1)
        // A retry not accepted yet leaves the chat as it was, so its Stop leaves no mark.
        if (reason === 'user' && prompted?.role === 'user' && !isHoldingEvents(convKey)) {
          mark = { kind: 'cancelled', at, after: prompted.id, convKey }
        }
        // User stopped after dispatch was accepted, before any agent output was
        // persisted: advance the brand watermark to the accepted user message (AH4).
        if (owner.acceptedTurn && convKey !== DRAFT_KEY) {
          const fallbackUserId = prompted?.role === 'user' ? prompted.id : undefined
          advanceSyncWatermark(
            convKey,
            owner.acceptedTurn.brand,
            owner.acceptedTurn.userMsgId ?? fallbackUserId
          )
          owner.acceptedTurn = null
        }
      } else if (at !== -1 && reason === 'user') {
        mark = { kind: 'stopped', at: at + 1, after: msg.id, convKey }
      }
    }

    if (state.streamingTurnTerminalId) {
      state.softStopTerminal = state.streamingTurnTerminalId
      state.stopCount++
      state.turnRunning = false
      const streamConvId = state.streamingTurnTerminalId.slice(STREAM_PREFIX.length)
      window.api.claudeStreamInterrupt(streamConvId, { endCommands: opts?.endCommands !== false })
      completeAgentMessage(state.streamingTurnTerminalId, false)
      // The interrupt ends Claude's own requests unanswered; main cancels the ones it brokers.
      for (const { requestId, policyDenied } of pendingPermissions.get(key) ?? []) {
        if (!policyDenied && !requestId.startsWith(KLERON_MCP_REQUEST_PREFIX)) {
          dropPermission(key, requestId)
        }
      }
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
      const marker: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'system',
        content: STOP_MARKER_TOKEN[mark.kind],
        timestamp: new Date().toISOString()
      }
      owner.messages.splice(mark.at, 0, marker)
      notifyScroll()

      if (mark.convKey !== DRAFT_KEY) {
        persistAfter(mark.convKey, marker, mark.after).catch(reportPersistFailure('stop marker'))
      }
    }

    if (reason === 'user' && prompt && !owner.draft.trim()) owner.draft = prompt
    return prompt
  }

  /** The cut-off turn a chat can continue: its marker is still the last row and nothing runs. */
  function cutOffFor(convId: string | null): { id: string; reason: SessionStopReason } | null {
    const last = readState(convId).messages.at(-1)
    const part = last?.parts?.find((p) => p.type === 'cut-off')
    if (!last || part?.type !== 'cut-off' || isStreamingFor(convId)) return null
    return { id: last.id, reason: part.reason }
  }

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

  /** The bar's Stop as a command: ends a parked wait, or only the tasks while a turn runs. */
  function stopBackgroundTasks(convId: string): boolean {
    if (readState(convId).backgroundWaitTasks.length) {
      stopParkedTurn(convId)
      return true
    }
    const tasks = useBackgroundTasksStore()
    if (!tasks.tasksFor(convId).some(tasks.canStop)) return false
    void tasks.stopAllTasks(convId)
    return true
  }

  return {
    bindChatWorktree,
    recordPlacement,
    markTurnAccepted,
    advanceSyncWatermark,
    recordHandoffDivider,
    setClaudeSessionId,
    clearChat,
    lastTurnFor,
    retryRouteFor,
    sessionCutBefore,
    noteRewound,
    messagesFrom,
    removeFrom,
    replaceTurn,
    showAnswer,
    stopCurrentTurn,
    cutOffFor,
    stopParkedTurn,
    stopBackgroundTasks
  }
}
