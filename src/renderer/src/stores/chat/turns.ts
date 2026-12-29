// Turn control for chat: session ids, clear, rewind/retry, and stop with stop markers.
import { markRaw } from 'vue'
import { forkMarkerKey, syncedMsgKey } from '@renderer/composables/useAgentConfig'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useUsageStore } from '@renderer/stores/usage'
import type { AgentBrand } from '@shared/adapters/types'
import type { HandoffDividerPart } from '@shared/chat'
import { isExecutorSessionId } from '@shared/executors'
import { KLERON_MCP_REQUEST_PREFIX } from '@shared/permissions'
import { placementChangeText, samePlace, type ChatPlacement } from '@shared/chatPlacement'
import { STOP_MARKER_TOKEN, type StopMarkKind } from '@shared/chatStopMarker'
import type { SessionStopReason } from '@shared/sessionStop'
import { stopMarkerKind } from '@renderer/utils/conversationHistory'
import { handoffDividerLabel } from '@renderer/utils/handoff'
import type { ChatMessage } from '../../types'
import { serializeError } from '@shared/diagnostics'
import { diagEvent } from '@renderer/diagnostics/install'
import { notifyError } from '@renderer/utils/notifyError'
import { DRAFT_KEY, STREAM_PREFIX } from './shared'
import type { RemovedTurn } from './types'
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

    // The marker goes with its turn: "stopped" or "interrupted" sits right after the reply,
    // "cancelled" right after the prompt. Left behind, it would badge an earlier message or show as
    // a stray row.
    const markerAt = (i: number, kind: StopMarkKind): number =>
      i >= 0 && i < msgs.length && stopMarkerKind(msgs[i]) === kind ? i : -1
    const stoppedIdx = Math.max(
      markerAt(agentIdx + 1, 'stopped'),
      markerAt(agentIdx + 1, 'interrupted')
    )
    const cancelledIdx = userIdx >= 0 ? markerAt(userIdx + 1, 'cancelled') : -1
    const markers = [stoppedIdx, cancelledIdx].filter((i) => i !== -1).map((i) => msgs[i])
    for (const i of [stoppedIdx, agentIdx, cancelledIdx, userIdx].filter((i) => i !== -1)) {
      msgs.splice(i, 1)
    }

    if (convId !== null) {
      // A row's own write may still be in flight (the prompt's send-time persist, the reply's
      // completion chain, a marker queued behind either). The delete waits for it, or the row would
      // land afterwards and survive.
      const deleteAfterWrite = (id: string, what: string): void => {
        const pending = inflightPersist.get(id)
        const remove = (): Promise<void | null> =>
          runConvWrite(convId, `retry cleanup (${what})`, () =>
            window.api.chatDeleteMessage(convId, id)
          )
        ;(pending
          ? pending
              .catch((err: unknown) => {
                diagEvent(
                  'chat:persist',
                  'a prior write failed before the retry cleanup ran; its own failure was already reported',
                  { conversationId: convId, messageId: id, what, error: serializeError(err) },
                  'debug'
                )
                return undefined
              })
              .then(remove)
          : remove()
        ).catch(reportPersistFailure(`retry cleanup (${what})`))
      }
      deleteAfterWrite(agentMsg.id, 'agent message')
      if (userMsg) deleteAfterWrite(userMsg.id, 'user message')
      for (const marker of markers) deleteAfterWrite(marker.id, 'stop marker')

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
        if (reason === 'user' && prompted?.role === 'user') {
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
    removeLastTurn,
    stopCurrentTurn,
    cutOffFor,
    stopParkedTurn,
    stopBackgroundTasks
  }
}
