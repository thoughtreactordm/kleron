// Stream ingestion: agent events into per-conversation messages (WS47-6).

import { markRaw, reactive, toRaw } from 'vue'
import type { AgentTask, ChatMessage, ChatMessagePart } from '../../types'
import type { CompactionDividerPart } from '@shared/chat'
import { SESSION_STOP_RULES, type SessionStopReason } from '@shared/sessionStop'
import { STOP_MARKER_TOKEN } from '@shared/chatStopMarker'
import { cutOffByUser, cutOffText, leavesCutOffMarker } from '@shared/turnCutOff'
import { compactionLabel } from '@renderer/utils/compaction'
import { notifyError } from '@renderer/utils/notifyError'
import { openSettingsAt } from '@renderer/composables/openSettingsAt'
import { formatMemoryLimit } from '@shared/agentMemory'
import { diagEvent } from '@renderer/diagnostics/install'
import type { AgentBrand } from '@shared/adapters/types'
import type { BackgroundTask, StreamEvent } from '@shared/streamEvents'
import { isExecutorSessionId, isExecutorStreamTerminalId } from '@shared/executors'
import { displayableModel, shortModelLabel } from '@renderer/composables/useSubagentStatus'
import { perfSpan } from '../../utils/perfMarks'
import {
  NO_OUTPUT_PLACEHOLDER,
  TOOL_CALLS_ONLY_PLACEHOLDER
} from '@renderer/utils/conversationHistory'
import { HTTP_AGENTIC_BRANDS } from '@shared/adapters'
import {
  extractChecklistSnapshot,
  isSnapshotChecklistTool,
  normalizeChecklistStatus,
  normalizeTaskSubject,
  type NormalizedChecklistItem
} from '@shared/chat/checklist'
import { kleronOp } from '@renderer/utils/toolPartUi'
import { useAppStore } from '@renderer/stores/app'
import { useUsageStore } from '@renderer/stores/usage'
import { DRAFT_KEY, isBareBrandName, joinReplay, samePart, STREAM_PREFIX } from './shared'
import {
  extractBackgroundTaskId,
  isBackgroundPendingResult
} from '@renderer/utils/toolResultAttribution'
import {
  buildFlatContent,
  enhancePlanContent,
  injectBinaryChoicePart,
  injectDiffCard,
  injectMCQPart,
  injectPlanPart
} from '../../utils/chatPostProcess'
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'
import type { ConversationState, SessionEndReason, SessionStatus } from './types'
import type { StreamIngestContext } from './context'

/** How often a running reply is saved, so a crash loses seconds of it and not hours. */
const SAVE_REPLY_EVERY_MS = 5_000

const unsavedReplies = createRepeatCollapser(60_000)

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the API is the inferred return; see ./context
export function createStreamIngest(c: StreamIngestContext) {
  const {
    _currentConvId,
    addMessageTo,
    agentActivity,
    closedSpaceConvIds,
    convStates,
    conversationTasks,
    ensureConvState,
    isReplayTerminal,
    keyFor,
    maybeAutoTitle,
    titleFromReply,
    modelLabel,
    notifyChatEvent,
    notifyScroll,
    notifyTurnComplete,
    ownerKeyOf,
    pendingPermissions,
    setAgentCommands,
    persistentStreamConvIds,
    reportPersistFailure,
    syncConversationIcon,
    terminalOwner,
    updateSkillSuggestions
  } = c

  const sessionEndStates = reactive(new Map<string, SessionEndReason>())

  /** Why Kleron ended a session with a turn in flight, until that session's last event arrives. */
  const endedMidTurn = new Map<string, SessionStopReason>()
  /**
   * Bubbles opened for a command turn (`/compact`). One that ends with no
   * output is dropped rather than saved as "no output": the compaction divider
   * already says what happened.
   */
  const commandBubbles = new Set<string>()

  function markCommandBubble(messageId: string): void {
    commandBubbles.add(messageId)
  }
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
    endedMidTurn.delete(convId)
  }

  /**
   * End the live stream session for a conversation without deleting the
   * conversation or its messages. Used when the user switches model mid-thread:
   * the previous agent is terminated (its run finalizes to 'done') and the next
   * turn with the new model starts a fresh session — a new run. No-op when the
   * conversation has no live session.
   */
  function endSession(convId: string, reason: SessionStopReason): void {
    const state = convStates.get(convId)
    const hasLiveSession =
      persistentStreamConvIds.has(convId) || state?.streamingTurnTerminalId != null
    // Delegates can outlive the session, so a stop that may cancel them always reaches main.
    if (!hasLiveSession && SESSION_STOP_RULES[reason].delegates === 'keep') return
    const midTurn = !!state?.streamingTurnTerminalId || !!state?.backgroundWaitTasks.length
    if (midTurn && leavesCutOffMarker(reason)) endedMidTurn.set(convId, reason)
    window.api.claudeStreamEnd(convId, reason)
    if (!hasLiveSession) return
    persistentStreamConvIds.delete(convId)
    if (state) state.streamingTurnTerminalId = null
    recordSessionEnd(convId, 'completed')
  }

  /** Why the turn this session end closes never finished, or undefined for a normal end. */
  function takeCutOff(
    terminalId: string,
    endReason: SessionEndReason | undefined
  ): SessionStopReason | undefined {
    const convId = terminalId.slice(STREAM_PREFIX.length)
    const asked = endedMidTurn.get(convId)
    endedMidTurn.delete(convId)
    if (closedSpaceConvIds.has(convId) || isExecutorSessionId(convId)) return undefined
    if (asked) return asked
    if (endReason === 'error') return 'error-reap'
    return endReason === 'idle-timeout' ? 'idle' : undefined
  }

  /** Say in the chat that a turn was cut off, right after its reply, or last when it has none. */
  function markCutOff(
    convId: string,
    state: ConversationState,
    reason: SessionStopReason,
    replyId?: string
  ): void {
    const marker: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'system',
      content: STOP_MARKER_TOKEN.interrupted,
      timestamp: new Date().toISOString(),
      parts: [{ type: 'cut-off', reason }]
    }
    const reply = state.messages.findIndex((m) => m.id === replyId)
    state.messages.splice(reply === -1 ? state.messages.length : reply + 1, 0, marker)
    if (convId === keyFor(_currentConvId.value)) notifyScroll()
    c.persistAfter(convId, marker, replyId).catch(reportPersistFailure('cut-off marker'))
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

  /** Call ids of suppressed checklist tool calls whose matching tool-result should also stay quiet. */
  const suppressedChecklistCalls = new Set<string>()
  const MAX_SUPPRESSED_CHECKLIST_CALLS = 500

  function suppressChecklistCall(callId: string | undefined): void {
    if (!callId) return
    suppressedChecklistCalls.add(callId)
    if (suppressedChecklistCalls.size > MAX_SUPPRESSED_CHECKLIST_CALLS) {
      const oldest = suppressedChecklistCalls.values().next().value
      if (oldest !== undefined) suppressedChecklistCalls.delete(oldest)
    }
  }

  function nextNumericTaskId(list: AgentTask[]): string {
    let max = 0
    for (const t of list) {
      if (/^\d+$/.test(t.id)) {
        const n = Number(t.id)
        if (n > max) max = n
      }
    }
    return String(max + 1)
  }

  function parseTaskUpdateStatus(raw: unknown): AgentTask['status'] | 'deleted' | undefined {
    if (typeof raw !== 'string' || !raw.trim()) return undefined
    if (raw.trim().toLowerCase() === 'deleted') return 'deleted'
    return normalizeChecklistStatus(raw)
  }

  /** Append (or deduplicate in-place) a task from TaskCreate / kleron_task_create. */
  function ingestTaskCreate(
    terminalId: string,
    task: { taskId?: string; subject: string; activeForm?: string }
  ): void {
    const convKey = ownerKeyOf(terminalId)
    if (!convKey) return
    const list = conversationTasks.get(convKey) ?? []
    const trimmedSubject = task.subject.trim()
    const norm = trimmedSubject ? normalizeTaskSubject(trimmedSubject) : ''
    const existingIdx = norm ? list.findIndex((t) => normalizeTaskSubject(t.subject) === norm) : -1

    if (existingIdx !== -1) {
      const existing = list[existingIdx]
      const explicitId =
        task.taskId && !list.some((t, i) => i !== existingIdx && t.id === task.taskId)
          ? task.taskId
          : undefined
      const promotedId =
        explicitId ?? (existing.id.startsWith('snapshot:') ? nextNumericTaskId(list) : existing.id)
      const next = list.slice()
      next[existingIdx] = {
        ...existing,
        id: promotedId,
        subject: trimmedSubject || existing.subject,
        activeForm: task.activeForm ?? existing.activeForm
      }
      conversationTasks.set(convKey, next)
      return
    }

    const id =
      task.taskId && !list.some((t) => t.id === task.taskId) ? task.taskId : nextNumericTaskId(list)
    conversationTasks.set(convKey, [
      ...list,
      {
        id,
        subject: task.subject,
        activeForm: task.activeForm,
        status: 'pending'
      }
    ])
  }

  /** Mutate (or remove) a single task from TaskUpdate / kleron_task_update. */
  function ingestTaskUpdate(
    terminalId: string,
    update: {
      taskId: string
      status?: AgentTask['status'] | 'deleted'
      subject?: string
      activeForm?: string
    }
  ): void {
    const convKey = ownerKeyOf(terminalId)
    if (!convKey) return
    const list = conversationTasks.get(convKey)
    if (!list) return
    if (update.status === 'deleted') {
      conversationTasks.set(
        convKey,
        list.filter((t) => t.id !== update.taskId)
      )
      return
    }
    const nextStatus = update.status
    const hasIdMatch = Boolean(update.taskId) && list.some((t) => t.id === update.taskId)
    const fallbackSubject =
      !hasIdMatch && update.subject ? normalizeTaskSubject(update.subject) : ''
    if (!hasIdMatch && !fallbackSubject) return
    conversationTasks.set(
      convKey,
      list.map((t) => {
        const matched = hasIdMatch
          ? t.id === update.taskId
          : normalizeTaskSubject(t.subject) === fallbackSubject
        return matched
          ? {
              ...t,
              status: nextStatus ?? t.status,
              subject: update.subject ?? t.subject,
              activeForm: update.activeForm ?? t.activeForm
            }
          : t
      })
    )
  }

  /**
   * Replace the conversation checklist from a full-snapshot provider tool
   * (`TodoWrite`, Antigravity `update_steps`, Codex `update_plan`), preserving
   * existing task ids by normalized subject so incremental `kleron_task_update`
   * / `TaskUpdate` calls keep targeting the same entries without duplicates.
   */
  function ingestChecklistSnapshot(terminalId: string, items: NormalizedChecklistItem[]): void {
    const convKey = ownerKeyOf(terminalId)
    if (!convKey) return
    const existing = conversationTasks.get(convKey) ?? []
    const existingBySubject = new Map<string, AgentTask>()
    for (const task of existing) {
      const key = normalizeTaskSubject(task.subject)
      if (key && !existingBySubject.has(key)) existingBySubject.set(key, task)
    }
    const usedIds = new Set<string>()
    let snapSeq = 1
    const nextSnapshotId = (): string => {
      while (usedIds.has(`snapshot:${snapSeq}`)) snapSeq++
      const id = `snapshot:${snapSeq++}`
      usedIds.add(id)
      return id
    }
    const next: AgentTask[] = items.map((item) => {
      const prev = existingBySubject.get(normalizeTaskSubject(item.subject))
      let id: string
      if (prev && !usedIds.has(prev.id)) {
        id = prev.id
        usedIds.add(id)
      } else {
        id = nextSnapshotId()
      }
      const activeForm = item.activeForm ?? prev?.activeForm
      return {
        id,
        subject: item.subject,
        status: item.status,
        ...(activeForm ? { activeForm } : {})
      }
    })
    conversationTasks.set(convKey, next)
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
    state.acceptedTurn = null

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
      model: model || undefined,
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
    const brand = activity?.brand ?? ensureConvState(convKey).chatSession.brand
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
      ? (modelLabel(reported, brand) ?? eventLabel ?? shortModelLabel(reported) ?? 'Agent')
      : (activity?.agentLabel ?? eventLabel ?? 'Agent')
    startAgentMessage(terminalId, label, activity?.agentIcon, model, brand)
  }

  /**
   * Append a standalone completed assistant bubble for an out-of-turn
   * background completion (WS31-12). Does not open a streaming turn, does not
   * emit `turn:end`, and skips post-turn heuristic injections (MCQ/plan/diff).
   */
  function appendBackgroundCompletion(terminalId: string, event: StreamEvent): void {
    if (!isStreamTerminal(terminalId)) return
    if (isExecutorStreamTerminalId(terminalId)) return
    const convKey = ownerKeyOf(terminalId)
    if (!convKey || convKey === DRAFT_KEY || isExecutorSessionId(convKey)) return
    const text = event.content ?? event.message
    if (!text) return
    const state = ensureConvState(convKey)
    const activity = agentActivity.get(convKey)
    const eventLabel = isBareBrandName(event.agentLabel) ? undefined : event.agentLabel
    const label = activity?.agentLabel ?? eventLabel ?? 'Agent'
    const msg: ChatMessage = markRaw({
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      role: 'agent',
      content: text,
      timestamp: new Date().toISOString(),
      streaming: false,
      terminalId,
      agentLabel: label,
      agentIcon: activity?.agentIcon,
      model: activity?.model,
      brand: activity?.brand,
      parts: [{ type: 'text', text }]
    })
    state.messages.push(msg)
    if (convKey === keyFor(_currentConvId.value)) notifyScroll()
    const persistChain = c
      .persistMessage(convKey, msg)
      .then((saved) => {
        if (saved && msg.brand) c.advanceSyncWatermark(convKey, msg.brand, msg.id)
        return saved
      })
      .catch(reportPersistFailure('background completion message'))
    c.trackPersist(msg.id, persistChain)
  }

  /**
   * An `agent:compaction` event, native or inferred from a usage drop
   * (spec-chat-compaction CC2, CC3, CC9). Every phase updates the
   * conversation's live state in the usage store; `completed` also adds a
   * `compaction-divider`: a part of the reply it interrupted, else a system row.
   */
  function ingestCompaction(event: StreamEvent): void {
    const usage = useUsageStore()
    const convKey = ownerKeyOf(event.agentId)
    const divides =
      event.compactionPhase === 'completed' &&
      !!convKey &&
      convKey !== DRAFT_KEY &&
      !isExecutorSessionId(convKey)
    // The id is the event's own, so a journaled turn replayed after a reload
    // finds the row it already wrote instead of counting it again.
    const id = `compaction-${event.agentId}-${event.timestamp}`
    if (divides && hasDivider(convKey!, event.agentId, id)) return
    usage.ingestCompaction(event)
    if (!divides) return
    // Native phases are recorded main-side; only Kleron knows of an inferred one.
    if (event.compactionTrigger === 'detected') {
      diagEvent('compaction', 'context compaction detected from a usage drop', {
        tabId: event.agentId,
        conversationId: convKey,
        stage: 'detected',
        phase: 'completed',
        trigger: 'detected',
        preTokens: event.compactionPreTokens,
        postTokens: event.compactionPostTokens
      })
    }
    const part: CompactionDividerPart = {
      type: 'compaction-divider',
      id,
      at: event.timestamp,
      trigger: event.compactionTrigger ?? 'auto',
      ...(event.compactionPreTokens != null && { preTokens: event.compactionPreTokens }),
      ...(event.compactionPostTokens != null && { postTokens: event.compactionPostTokens }),
      ...(event.compactionSummary && { summary: event.compactionSummary }),
      // Only Kleron's own compactor stores checkpoints, and their summaries are editable (CC6).
      ...(event.compactionCheckpointId && {
        checkpointId: event.compactionCheckpointId,
        editable: true
      })
    }
    // Saved and counted with the reply it belongs to.
    if (
      replyStarted(event.agentId, convKey!) &&
      convStates.get(convKey!)?.softStopTerminal !== event.agentId
    ) {
      appendPart(event.agentId, part)
      return
    }
    const msg: ChatMessage = markRaw({
      id,
      role: 'system',
      content: compactionLabel(part),
      timestamp: new Date(event.timestamp).toISOString(),
      parts: [part]
    })
    void appendCompactionDivider(convKey!, event.agentId, msg).catch(
      reportPersistFailure('context compaction divider')
    )
  }

  /** Whether this compaction is already in the chat, as a row or inside a reply. */
  function hasDivider(convKey: string, terminalId: string, id: string): boolean {
    const inParts = (parts?: ChatMessagePart[]): boolean =>
      !!parts?.some((p) => p.type === 'compaction-divider' && p.id === id)
    return (
      inParts(pendingParts.get(terminalId)) ||
      !!convStates.get(convKey)?.messages.some((m) => m.id === id || inParts(m.parts))
    )
  }

  /** Whether the open reply has shown anything yet, counting output still buffered. */
  function replyStarted(terminalId: string, convKey: string): boolean {
    const found = findStreamingMessage(terminalId)
    if (found?.convKey !== convKey) return false
    const parts = [...(found.msg.parts ?? []), ...(pendingParts.get(terminalId) ?? [])]
    return !!found.msg.content || parts.some((p) => p.type !== 'thinking' && p.type !== 'error')
  }

  /**
   * Count a saved message's compactions in the db. Counting waits for the save so a
   * turn replayed after a reload is counted once.
   */
  async function countCompactions(convKey: string, msg: ChatMessage): Promise<void> {
    let count: number | null = null
    for (const part of msg.parts ?? []) {
      if (part.type === 'compaction-divider') count = await window.api.chatRecordCompaction(convKey)
    }
    if (count != null) useUsageStore().setCompactionCount(convKey, count)
  }

  /**
   * Save an edited HTTP/Ollama checkpoint summary from its divider (CC6): the
   * checkpoint the next turn's replay reads, then the divider row that shows
   * it. Throws with the main side's reason when the checkpoint can't be saved.
   */
  async function editCompactionSummary(
    conversationId: string,
    messageId: string,
    checkpointId: string,
    summary: string
  ): Promise<void> {
    const text = summary.trim()
    const res = await window.api.chatUpdateCompactionCheckpoint(conversationId, checkpointId, text)
    if (!res.ok) throw new Error(res.error ?? 'The checkpoint could not be saved.')
    const state = convStates.get(conversationId)
    const idx = state?.messages.findIndex((m) => m.id === messageId) ?? -1
    if (!state || idx < 0) return
    // A reply still being written keeps its live object; the edit is saved with it.
    if (state.messages[idx].streaming) {
      const live = state.messages[idx]
      live.parts = live.parts?.map((p) =>
        p.type === 'compaction-divider' && p.checkpointId === checkpointId
          ? { ...p, summary: text }
          : p
      )
      return
    }
    const raw = toRaw(state.messages[idx])
    const parts = (raw.parts ?? []).map((p) =>
      p.type === 'compaction-divider' && p.checkpointId === checkpointId
        ? { ...p, summary: text }
        : p
    )
    const updated: ChatMessage = markRaw({ ...raw, parts })
    state.messages[idx] = updated
    if (!(await c.persistMessageUpdate(conversationId, updated))) {
      throw new Error('The checkpoint was saved, but its divider could not be updated.')
    }
  }

  async function appendCompactionDivider(
    convKey: string,
    terminalId: string,
    msg: ChatMessage
  ): Promise<void> {
    // Load the chat first, or this row would be all it holds.
    await c.hydrateConversation(convKey)
    const state = ensureConvState(convKey)
    if (state.messages.some((m) => m.id === msg.id)) return
    // A compaction before the reply's first output sits above its bubble.
    const found = findStreamingMessage(terminalId)
    const above = found?.convKey === convKey && !replyStarted(terminalId, convKey)
    const at = above ? state.messages.indexOf(found!.msg) : -1
    if (at >= 0) state.messages.splice(at, 0, msg)
    else state.messages.push(msg)
    state.hydrated = true
    if (convKey === keyFor(_currentConvId.value)) notifyScroll()
    if (await c.persistMessage(convKey, msg)) await countCompactions(convKey, msg)
  }

  /**
   * A turn's own `turn:start` reports the model that actually replied. Relabel
   * the open bubble only when that names a different model than the label shows
   * (a fallback model), so a normal turn never flips.
   */
  function relabelStreamingMessage(terminalId: string, model: string | undefined): void {
    const found = findStreamingMessage(terminalId)
    if (!found) return
    const reported = displayableModel(model)
    if (reported) found.msg.model = reported
    const label = modelLabel(model, found.msg.brand)
    if (label && label !== found.msg.agentLabel) found.msg.agentLabel = label
  }

  /** Record an agent's advertised slash commands against its conversation. */
  function ingestAgentCommands(terminalId: string, commands: StreamEvent['commands']): void {
    const key = ownerKeyOf(terminalId)
    if (key) setAgentCommands(key, commands ?? [])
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
    if (isReplayTerminal(terminalId)) {
      if (event.type === 'agent:started' || event.type === 'turn:start') {
        if (event.sessionId) c.setClaudeSessionId(event.sessionId, terminalId)
      }
      return
    }

    switch (event.type) {
      case 'agent:started':
      case 'turn:start':
        if (event.sessionId) c.setClaudeSessionId(event.sessionId, terminalId)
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
        appendPart(terminalId, {
          type: 'text',
          text: event.content ?? event.message,
          segmentId: event.segmentId,
          replaceSegment: event.replaceSegment
        })
        break
      case 'agent:background-complete':
        appendBackgroundCompletion(terminalId, event)
        break
      case 'agent:thinking':
        appendPart(terminalId, {
          type: 'thinking',
          text: event.content ?? event.message,
          segmentId: event.segmentId,
          replaceSegment: event.replaceSegment
        })
        break
      case 'agent:tool-progress': {
        const match = (part: ChatMessagePart): boolean =>
          part.type === 'tool-use' && part.callId === event.callId
        const part =
          pendingParts.get(terminalId)?.find(match) ??
          findStreamingMessage(terminalId)?.msg.parts?.find(match)
        if (part?.type === 'tool-use')
          part.toolInput = { ...part.toolInput, progress: event.content }
        break
      }
      case 'agent:tool-use':
      case 'agent:file-edit':
      case 'agent:shell-cmd': {
        const input = event.toolInput as Record<string, unknown> | undefined
        const toolName = event.toolName ?? ''
        // The task-tracking tools (TaskCreate / TaskUpdate, plus read-only Task*
        // queries) drive the live checklist above the composer rather than inline
        // chips. Ingest the state-changing ones and suppress every Task* chip.
        // Bare `Task` is Claude's subagent tool (older CLIs name it that rather
        // than `Agent`) — it keeps its chip so the subagent card has an anchor.
        if (toolName.startsWith('Task') && toolName !== 'Task') {
          if (toolName === 'TaskCreate') {
            ingestTaskCreate(terminalId, {
              taskId: typeof input?.taskId === 'string' ? input.taskId : undefined,
              subject: String(input?.subject ?? ''),
              activeForm: input?.activeForm as string | undefined
            })
          } else if (toolName === 'TaskUpdate') {
            ingestTaskUpdate(terminalId, {
              taskId: String(input?.taskId ?? ''),
              status: parseTaskUpdateStatus(input?.status),
              subject: input?.subject as string | undefined,
              activeForm: input?.activeForm as string | undefined
            })
          }
          suppressChecklistCall(event.callId)
          break
        }
        // Kleron MCP checklist tools (`kleron_task_create` / `kleron_task_update`,
        // namespaced or bare) feed the same checklist and deduplicate against the
        // synthetic TaskCreate / TaskUpdate emitted by the MCP tool handler.
        const op = kleronOp(toolName)
        if (op === 'task_create' || op === 'task_update') {
          if (op === 'task_create') {
            ingestTaskCreate(terminalId, {
              subject: String(input?.subject ?? ''),
              activeForm: input?.activeForm as string | undefined
            })
          } else {
            ingestTaskUpdate(terminalId, {
              taskId: String(input?.taskId ?? ''),
              status: parseTaskUpdateStatus(input?.status),
              subject: input?.subject as string | undefined,
              activeForm: input?.activeForm as string | undefined
            })
          }
          suppressChecklistCall(event.callId)
          break
        }
        // Native snapshot checklist tools: Claude `TodoWrite` (`{ todos }`),
        // Antigravity `update_steps` (`{ steps }` or canonical `TodoWrite`), and
        // Codex `update_plan` (`{ plan }`). Suppress the chip only when the
        // payload parses cleanly into a checklist snapshot.
        if (isSnapshotChecklistTool(toolName)) {
          const snapshot = extractChecklistSnapshot(input)
          if (snapshot !== null) {
            ingestChecklistSnapshot(terminalId, snapshot)
            suppressChecklistCall(event.callId)
            break
          }
        }
        const filePath =
          (event.type === 'agent:file-edit' || event.toolName === 'Read') && input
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
        if (event.callId && suppressedChecklistCalls.delete(event.callId) && !event.isError) {
          break
        }
        appendPart(terminalId, {
          type: 'tool-result',
          callId: event.callId,
          content: event.content ?? event.message,
          isError: event.isError,
          ...(event.exitCode != null && { exitCode: event.exitCode }),
          ...(event.truncated && { truncated: true }),
          ...(event.taskId && { taskId: event.taskId }),
          ...(event.sourceSummary && { sourceSummary: event.sourceSummary }),
          ...(event.durationMs != null && { durationMs: event.durationMs })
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
      case 'agent:commands': {
        // Per-conversation menu state, never a transcript bubble. Keyed by
        // the owning conversation so brands/conversations never leak lists.
        const key = ownerKeyOf(terminalId)
        if (key) setAgentCommands(key, event.commands ?? [])
        break
      }
      case 'agent:compaction':
        ingestCompaction(event)
        break
      case 'agent:complete':
        // Notify before completing: completion is what clears the bubble that
        // tells a real finish from an agent:complete trailing a turn:end.
        if (!endedMidTurn.has(terminalId.slice(STREAM_PREFIX.length))) {
          notifyTurnComplete(terminalId)
        }
        completeAgentMessage(terminalId, true, 'completed')
        break
      case 'agent:error': {
        if (event.message) {
          appendPart(terminalId, { type: 'error', text: event.message })
        }
        if (event.errorCode === 'oom-kill') {
          const who = event.agentLabel || 'Agent'
          const cap = event.oom ? formatMemoryLimit(event.oom.memoryLimitBytes) : 'configured'
          notifyError({
            title: `${who} hit the memory limit`,
            description: `Stopped at the ${cap} cap so Kleron and your other chats kept running. Raise the limit in Settings if this task needs more RAM.`,
            reportable: false,
            actions: [
              {
                label: 'Open settings',
                icon: 'i-tabler-settings',
                onClick: () => openSettingsAt({ section: 'providers', key: 'agents.memoryLimit' })
              }
            ]
          })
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
        useUsageStore().settleCompaction(ownerKeyOf(terminalId))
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
   * and terminal ownership. `unfinished` are the replies the chat has rows for but
   * never finished; the last is this turn's, and the bubble takes over its id and
   * whatever the journal no longer has.
   */
  async function replayActiveTurn(
    conversationId: string,
    unfinished: readonly string[] = []
  ): Promise<void> {
    const snapshot = await window.api.claudeStreamGetActiveTurn(conversationId).catch((err) => {
      console.warn('[chat:replay] failed to fetch active turn snapshot', { conversationId, err })
      return null
    })
    const state = convStates.get(conversationId)
    const saved = snapshot && state?.messages.find((m) => m.id === unfinished.at(-1))
    for (const id of unfinished) if (id !== saved?.id) settleUnfinished(conversationId, id)
    if (!snapshot) return
    // A turn that started in *this* renderer already has its bubble; replaying
    // would duplicate parts. (startAgentMessage marks the conv hydrated, so this
    // path is normally unreachable for such turns — the check is belt-and-braces.)
    if (findStreamingMessage(snapshot.terminalId)) return
    if (saved) state!.messages.splice(state!.messages.indexOf(saved), 1)
    const { head, events } = joinReplay(saved?.parts ?? [], snapshot)
    for (const event of events) {
      if (event.type === 'agent:permission-request' && event.permission)
        c.ingestPermissionRequest(event.agentId, event.permission)
      else ingestStreamEvent(event)
      const bubble = saved && event === events[0] && findStreamingMessage(snapshot.terminalId)?.msg
      if (bubble) Object.assign(bubble, { id: saved.id, timestamp: saved.timestamp, parts: head })
    }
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

  /** Cancel the pending flush frame once no terminal has buffered parts left. */
  function cancelIdleStreamingFlush(): void {
    if (pendingParts.size === 0 && flushRafId !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(flushRafId)
      flushRafId = null
    }
  }

  /**
   * Drain a terminal's buffered parts into its streaming message's reactive
   * `parts`, coalescing consecutive text/thinking deltas, and nudge scroll once
   * if the owning conversation is focused. Also called synchronously by
   * `completeAgentMessage` so a turn never finalizes with parts still buffered.
   */
  /**
   * Reconcile a late tool-result against candidate messages. Returns the kind
   * of match found, the index of the existing pending placeholder to replace
   * (if any), and the origin call id / summary / pending task id for merging.
   */
  function reconcileMatch(
    part: Extract<ChatMessagePart, { type: 'tool-result' }>,
    incomingTaskId: string | null,
    msg: ChatMessage
  ): {
    matchType: 'append' | 'replace'
    replaceIdx: number
    originCallId: string | undefined
    originSummary: string | undefined
    pendingTaskId: string | undefined
  } | null {
    const callId = part.callId
    // First: existing callId match where the message has a tool-use with the
    // same callId and either no matching tool-result OR its matching tool-result
    // is a background-pending placeholder.
    if (callId) {
      const toolUse = msg.parts?.find(
        (p): p is Extract<ChatMessagePart, { type: 'tool-use' }> =>
          p.type === 'tool-use' && p.callId === callId
      )
      if (toolUse) {
        const resIdx =
          msg.parts?.findIndex((p) => p.type === 'tool-result' && p.callId === callId) ?? -1
        if (resIdx === -1) {
          return {
            matchType: 'append',
            replaceIdx: -1,
            originCallId: callId,
            originSummary: toolUse.summary,
            pendingTaskId: undefined
          }
        }
        const existingResult = msg.parts![resIdx] as Extract<
          ChatMessagePart,
          { type: 'tool-result' }
        >
        if (isBackgroundPendingResult(existingResult) && !isBackgroundPendingResult(part)) {
          return {
            matchType: 'replace',
            replaceIdx: resIdx,
            originCallId: callId,
            originSummary: toolUse.summary,
            pendingTaskId: extractBackgroundTaskId(existingResult.content) ?? undefined
          }
        }
      }
    }
    // Second: background taskId correlation when incomingTaskId is present
    // (even if part.callId differs or is missing). Find a message containing a
    // pending tool-result whose extractBackgroundTaskId(content) === incomingTaskId.
    if (incomingTaskId && !isBackgroundPendingResult(part)) {
      const resIdx =
        msg.parts?.findIndex(
          (p) =>
            p.type === 'tool-result' &&
            isBackgroundPendingResult(p) &&
            extractBackgroundTaskId(
              (p as Extract<ChatMessagePart, { type: 'tool-result' }>).content
            ) === incomingTaskId
        ) ?? -1
      if (resIdx !== -1 && msg.parts) {
        const existing = msg.parts[resIdx] as Extract<ChatMessagePart, { type: 'tool-result' }>
        const toolUse = existing.callId
          ? msg.parts.find((p) => p.type === 'tool-use' && p.callId === existing.callId)
          : undefined
        return {
          matchType: 'replace',
          replaceIdx: resIdx,
          originCallId: existing.callId ?? part.callId,
          originSummary: toolUse?.type === 'tool-use' ? toolUse.summary : undefined,
          pendingTaskId: incomingTaskId
        }
      }
    }
    return null
  }

  /**
   * Route a late tool result to the message holding its tool-use part
   * (WS31-13): the streaming message when the call launched there, else the
   * completed launching message — whose frozen entry is replaced whole
   * (the freezeCompletedMessage precedent) with the result appended and
   * flat content rebuilt, so the pairing composable squares the card.
   * False when no message owns the call (caller falls back / drops).
   */
  function appendLateToolResult(
    terminalId: string,
    found: ReturnType<typeof findStreamingMessage>,
    part: Extract<ChatMessagePart, { type: 'tool-result' }>
  ): boolean {
    const callId = part.callId
    const incomingTaskId = part.taskId ?? extractBackgroundTaskId(part.content)
    if (!callId && !incomingTaskId) return false

    // Try the found streaming message first (if not soft-stopped).
    if (found && found.state.softStopTerminal === terminalId) return false
    if (found) {
      const match = reconcileMatch(part, incomingTaskId ?? null, found.msg)
      if (match) {
        let reconciledPart = part
        const targetMsg = found.msg
        // Build reconciled part by merging attribution onto part.
        const finalCallId = match.originCallId ?? part.callId
        const finalTaskId: string | undefined =
          part.taskId ?? match.pendingTaskId ?? incomingTaskId ?? undefined
        const finalSourceSummary: string | undefined = part.sourceSummary ?? match.originSummary
        let finalDurationMs: number | undefined = part.durationMs
        if (finalDurationMs === undefined && match.matchType === 'replace' && targetMsg.timestamp) {
          const ts = Date.parse(targetMsg.timestamp)
          finalDurationMs = Number.isFinite(ts) ? Math.max(0, Date.now() - ts) : undefined
        }
        reconciledPart = {
          ...part,
          callId: finalCallId,
          ...(finalTaskId !== undefined && { taskId: finalTaskId }),
          ...(finalSourceSummary !== undefined && { sourceSummary: finalSourceSummary }),
          ...(finalDurationMs !== undefined && { durationMs: finalDurationMs })
        }
        if (match.matchType === 'replace') {
          found.msg.parts![match.replaceIdx] = reconciledPart
        } else {
          ;(found.msg.parts ??= []).push(reconciledPart)
        }
        return true
      }
    }

    // Otherwise search ownerState.messages for !m.streaming matching the helper.
    const owner = ownerKeyOf(terminalId)
    const ownerState = owner ? convStates.get(owner) : undefined
    if (!ownerState) return false

    for (let idx = 0; idx < ownerState.messages.length; idx++) {
      const m = ownerState.messages[idx]
      if (m.streaming) continue
      const match = reconcileMatch(part, incomingTaskId ?? null, m)
      if (!match) continue
      const targetMsg = m
      let reconciledPart = part
      // Build reconciled part by merging attribution onto part.
      const finalCallId = match.originCallId ?? part.callId
      const finalTaskId: string | undefined =
        part.taskId ?? match.pendingTaskId ?? incomingTaskId ?? undefined
      const finalSourceSummary: string | undefined = part.sourceSummary ?? match.originSummary
      let finalDurationMs: number | undefined = part.durationMs
      if (finalDurationMs === undefined && match.matchType === 'replace' && targetMsg.timestamp) {
        const ts = Date.parse(targetMsg.timestamp)
        finalDurationMs = Number.isFinite(ts) ? Math.max(0, Date.now() - ts) : undefined
      }
      reconciledPart = {
        ...part,
        callId: finalCallId,
        ...(finalTaskId !== undefined && { taskId: finalTaskId }),
        ...(finalSourceSummary !== undefined && { sourceSummary: finalSourceSummary }),
        ...(finalDurationMs !== undefined && { durationMs: finalDurationMs })
      }
      const raw = toRaw(targetMsg)
      const parts = [...(raw.parts ?? [])]
      if (match.matchType === 'replace') {
        parts[match.replaceIdx] = reconciledPart
      } else {
        parts.push(reconciledPart)
      }
      const updated: ChatMessage = markRaw({ ...raw, parts, content: buildFlatContent(parts) })
      ownerState.messages[idx] = updated
      if (owner && owner !== DRAFT_KEY && !isExecutorSessionId(owner)) {
        const persistChain = c
          .persistMessageUpdate(owner, updated)
          .catch(reportPersistFailure('late tool result'))
        c.trackPersist(updated.id, persistChain)
      }
      if (owner && owner === keyFor(_currentConvId.value)) notifyScroll()
      return true
    }

    return false
  }

  function applyBufferedParts(terminalId: string): void {
    const buffered = pendingParts.get(terminalId)
    pendingParts.delete(terminalId)
    if (!buffered || buffered.length === 0) return

    const found = findStreamingMessage(terminalId)
    const dropped: string[] = []
    let appendedToStreaming = false
    for (const part of buffered) {
      // A late result for preserved background work (WS31-13) belongs to
      // the message that launched the call, streaming or long completed.
      if (part.type === 'tool-result' && appendLateToolResult(terminalId, found, part)) {
        appendedToStreaming = true
        continue
      }
      if (!found) {
        dropped.push(part.type)
        continue
      }
      const { state, msg } = found
      // Soft-stopped turn — remaining output is discarded until turn:end arrives.
      if (state.softStopTerminal === terminalId) {
        dropped.push(part.type)
        continue
      }
      if (!msg.parts) msg.parts = []
      // Merge consecutive text or thinking blocks so streaming deltas coalesce.
      if (part.type === 'text' || part.type === 'thinking') {
        const last = msg.parts[msg.parts.length - 1]
        if (part.segmentId) {
          const existing = msg.parts.find(
            (p) => p.type === part.type && p.segmentId === part.segmentId
          )
          if (existing?.type === part.type) {
            existing.text = part.replaceSegment ? part.text : existing.text + part.text
            appendedToStreaming = true
            continue
          }
        } else if (last?.type === part.type && !last.segmentId) {
          last.text += part.text
          appendedToStreaming = true
          continue
        }
      }
      msg.parts.push(part)
      appendedToStreaming = true
    }
    if (dropped.length > 0) {
      console.warn(
        `[chat] appendPart dropped — no streaming message for terminal ${terminalId}`,
        dropped.join(', ')
      )
    }
    if (appendedToStreaming && found && found.convKey === keyFor(_currentConvId.value)) {
      notifyScroll()
    }
  }

  const saveTimers = new Map<string, ReturnType<typeof setTimeout>>()
  /** The parts of each running reply as they were last saved. */
  const savedParts = new WeakMap<ChatMessage, ChatMessagePart[]>()

  function scheduleReplySave(terminalId: string): void {
    if (saveTimers.has(terminalId)) return
    const save = (): void => {
      saveTimers.delete(terminalId)
      void saveRunningReply(terminalId)
    }
    saveTimers.set(terminalId, setTimeout(save, SAVE_REPLY_EVERY_MS))
  }

  /** Save what a running reply has so far, from its first changed part on. Never rejects. */
  async function saveRunningReply(terminalId: string): Promise<void> {
    // A hidden window gets no animation frames, so the parts may still be buffered.
    applyBufferedParts(terminalId)
    const found = findStreamingMessage(terminalId)
    if (!found || !replyStarted(terminalId, found.convKey)) return
    const { msg, convKey } = found
    if (convKey === DRAFT_KEY || closedSpaceConvIds.has(convKey) || isExecutorSessionId(convKey)) {
      return
    }
    const raw = toRaw(msg)
    const parts = (raw.parts ?? []).map((p) => ({ ...toRaw(p) }))
    const saved = savedParts.get(raw) ?? []
    const changed = parts.findIndex((p, i) => !saved[i] || !samePart(saved[i], p))
    const from = changed === -1 ? parts.length : changed
    if (from === parts.length && from === saved.length) return
    savedParts.set(raw, parts)
    try {
      if (!(await c.persistUnfinished(convKey, msg, parts, from))) savedParts.delete(raw)
    } catch (err) {
      savedParts.delete(raw)
      const { report, repeats } = unsavedReplies(convKey, Date.now())
      if (!report) return
      diagEvent(
        'chat:persist',
        'a running reply could not be saved; the next save tries again',
        {
          conversationId: convKey,
          messageId: raw.id,
          error: serializeError(err),
          ...(repeats && { repeats })
        },
        'warn'
      )
    }
  }

  /** Save a reply that nothing will finish any more, as far as it got. */
  function settleUnfinished(convKey: string, messageId: string): void {
    const msg = convStates.get(convKey)?.messages.find((m) => m.id === messageId)
    if (!msg) return
    msg.content = buildFlatContent(msg.parts ?? []) || TOOL_CALLS_ONLY_PLACEHOLDER
    c.persistMessage(convKey, msg)
      .then((saved) => (saved ? countCompactions(convKey, msg) : undefined))
      .catch(reportPersistFailure('unfinished reply'))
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
      scheduleReplySave(terminalId)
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
    clearTimeout(saveTimers.get(terminalId))
    saveTimers.delete(terminalId)

    const found = findStreamingMessage(terminalId)
    if (found) savedParts.delete(toRaw(found.msg))
    const streamTerminal = isStreamTerminal(terminalId)
    const cutOff = streamTerminal && sessionEnd ? takeCutOff(terminalId, endReason) : undefined
    const isCommand = !!found && commandBubbles.delete(found.msg.id)
    const hasOutput = !!found?.msg.parts?.some((p) => p.type !== 'thinking' && p.type !== 'error')
    const acceptedTurn = found?.state.acceptedTurn ?? null
    if (found) found.state.acceptedTurn = null
    const shouldAdvanceWatermark =
      !isCommand && endReason !== 'error' && !cutOff && (hasOutput || !!acceptedTurn)
    const watermarkBrand = found?.msg.brand ?? acceptedTurn?.brand ?? found?.state.chatSession.brand

    // An error keeps its bubble: it holds the message and Retry.
    const dropEmpty = isCommand || (!!cutOff && cutOff !== 'error-reap')
    if (found && dropEmpty && !found.msg.parts?.length) {
      found.state.messages.splice(found.state.messages.indexOf(found.msg), 1)
    } else if (found) {
      const { state, msg, convKey } = found
      if (endReason === 'error' && msg.brand === 'openai' && state.messageQueue.length)
        state.queuePaused = true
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
          .then(() => c.persistMessage(realConvId, msg))
          .then((saved) => {
            if (saved) {
              if (shouldAdvanceWatermark) {
                c.advanceSyncWatermark(realConvId, watermarkBrand, msg.id)
              }
              countCompactions(realConvId, msg).catch(
                reportPersistFailure('context compaction count')
              )
            }
            if (closedSpaceConvIds.has(realConvId)) return
            maybeAutoTitle(realConvId)
            void titleFromReply(realConvId, msg.content)
            return syncConversationIcon(realConvId)
          })
          .catch(reportPersistFailure('agent message'))
        // Tracked so a stop marker for this reply is written after it.
        c.trackPersist(msg.id, persistChain)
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
    if (!found && ownerState) ownerState.acceptedTurn = null

    // A turn parked on background work was going to carry on, so losing the session cuts it off too.
    const parked = !!ownerState?.backgroundWaitTasks.length
    const lostWork = parked || (!!found && (hasOutput || cutOff !== 'error-reap'))
    if (cutOff && ownerKey && ownerState && ownerKey !== DRAFT_KEY && !isCommand && lostWork) {
      markCutOff(ownerKey, ownerState, cutOff, found?.msg.id)
      // An error has raised its own notification.
      if (!cutOffByUser(cutOff) && cutOff !== 'error-reap') {
        notifyChatEvent(ownerKey, { type: 'turnError', message: cutOffText(cutOff) })
      }
    }

    if (streamTerminal && !sessionEnd) {
      // Turn completed but stream session is still alive — only clear per-turn state.
      // A message sent while the CLI woke by itself has its own reply open already, which comes
      // next: with nothing marked as streaming, stdoutParser would drop everything but its tool results.
      if (ownerState?.streamingTurnTerminalId === terminalId && !findStreamingMessage(terminalId))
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
          const failed = cutOff && !cutOffByUser(cutOff) && endReason !== 'idle-timeout'
          recordSessionEnd(convId, failed ? 'error' : (endReason ?? 'completed'))
          // Reap the main-side CLI process. A network-outage error ends the turn
          // (parser emits agent:error → session-end here) but leaves the `claude`
          // process alive — it never exits, so main would otherwise keep the
          // orphan (and its parser) until the idle timeout. claudeStreamEnd no-ops
          // when the process already exited (agent:complete / idle paths).
          window.api.claudeStreamEnd(convId, 'error-reap')
        }
        // Freeze the session-lifetime timer: the session is over, so stop the
        // live `now - sessionStartedAt` clock while keeping the final cost/token
        // summary visible until the next session re-stamps its start.
        useUsageStore().endSessionTimer(terminalId)
      }
    }
  }

  return {
    sessionEndStates,
    markCutOff,
    getSessionStatus,
    recordSessionEnd,
    clearSessionEndState,
    endSession,
    isStreamTerminal,
    hasActiveTerminal,
    ingestTaskCreate,
    ingestTaskUpdate,
    ingestChecklistSnapshot,
    findStreamingMessage,
    addMessage,
    startAgentMessage,
    markCommandBubble,
    setBackgroundWaiting,
    ensureResumeMessage,
    relabelStreamingMessage,
    ingestAgentCommands,
    ingestStreamEvent,
    editCompactionSummary,
    replayActiveTurn,
    settleUnfinished,
    pendingParts,
    flushRafId,
    scheduleStreamingFlush,
    cancelIdleStreamingFlush,
    applyBufferedParts,
    appendPart,
    freezeCompletedMessage,
    completeAgentMessage
  }
}
