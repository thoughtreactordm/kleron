// Turn control: worktree binding, session ids, clear, rewind and stop (WS47-6).

import { forkMarkerKey } from '@renderer/composables/useAgentConfig'
import { useUsageStore } from '@renderer/stores/usage'
import { STOP_MARKER_TOKEN, type StopMarkKind } from '@shared/chatStopMarker'
import { stopMarkerKind } from '@renderer/utils/conversationHistory'
import type { ChatMessage } from '../../types'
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
    endSession,
    ensureConvState,
    findStreamingMessage,
    inflightPersist,
    keyFor,
    notifyScroll,
    ownerKeyOf,
    persistMessage,
    readState,
    reportPersistFailure,
    resetViewState,
    runConvWrite,
    summaryOf,
    terminalOwner,
    trackPersist
  } = c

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
  // worktrees sits below chat and announces the removal instead (WS47-6).
  onAppEvent('worktree:conversation-unbound', ({ convId }) => unbindChatWorktree(convId))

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

  return {
    bindChatWorktree,
    unbindChatWorktree,
    setClaudeSessionId,
    clearChat,
    removeLastTurn,
    stopCurrentTurn,
    stopParkedTurn
  }
}
