import { computed, watch } from 'vue'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { useUsageStore } from '@renderer/stores/usage'
import { notifyError } from '@renderer/utils/notifyError'
import {
  agentContentForHistory,
  historyBeforeCurrentTurn
} from '@renderer/utils/conversationHistory'
import type { AgentConfig, ChatMessage } from '@renderer/types'
import type { AgentImageBlock } from '@shared/agentImages'
import type { StreamEvent } from '@shared/streamEvents'
import type { SessionStopReason } from '@shared/sessionStop'
import { continuePrompt } from '@shared/turnCutOff'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { IsolationFailedError, placementChangeNote, samePlace } from '@shared/chatPlacement'
import { buildEmulatedPlanPrompt, isHttpAgenticBrand } from '@shared/adapters'
import { AGENT_BRAND_LABELS } from '@shared/agentBrands'
import { normalizeReasoningEffort } from '@shared/modelCapabilities'
import { adapterOf, forkSessionFor, resumeSessionFor, usesStreamSession } from './useAgentConfig'
import { useKickoff } from './useKickoff'
import { shownSpaceId } from './spaceScope'

/** Resolve with the first parser event of one of `types` for `terminalId`. */
export function waitForParserEvent(
  terminalId: string,
  types: string[],
  timeoutMs: number
): Promise<StreamEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsub()
      reject(new Error(`Timed out waiting for ${types.join('/')} on ${terminalId}`))
    }, timeoutMs)

    const unsub = window.api.onParserEvent((event) => {
      if (event.agentId === terminalId && types.includes(event.type)) {
        clearTimeout(timer)
        unsub()
        resolve(event)
      }
    })
  })
}

/**
 * Stop a conversation's live session and wait for its closing event, so that
 * event cannot land on (and reap) the session started next.
 */
export async function endStreamSession(convId: string, reason: SessionStopReason): Promise<void> {
  const killDone = waitForParserEvent(`stream:${convId}`, ['agent:complete', 'agent:error'], 5_000)
  await window.api.claudeStreamEnd(convId, reason)
  await killDone.catch(() => {
    // No closing event within 5 s: the session was already gone, so there is nothing to wait for.
  })
}

/**
 * Build an XML conversation-history block from prior messages and prepend it
 * to the current prompt so a freshly spawned CLI session has full context.
 */
function buildContextEnrichedPrompt(
  currentPrompt: string,
  messages: readonly Pick<ChatMessage, 'role' | 'content'>[]
): string {
  const history = messages.filter(
    (m) => (m.role === 'user' || m.role === 'agent') && m.content.trim()
  )
  if (history.length === 0) return currentPrompt

  const turns = history
    .map((m) => {
      if (m.role === 'user') return `<user>\n${m.content}\n</user>`
      return `<assistant>\n${agentContentForHistory(m.content)}\n</assistant>`
    })
    .join('\n')

  return (
    `<conversation_history>\n${turns}\n</conversation_history>\n\n` +
    `The above is our conversation history from a previous session that was interrupted. ` +
    `Continue the conversation naturally, taking the full history into account.\n\n` +
    currentPrompt
  )
}

/**
 * Conversations whose fresh session is still owed the thread's history: the
 * turn that would have carried it was stopped before it was sent.
 */
const owedHistory = new Set<string>()

/**
 * What a chat's agent still has to be told about its folder changing. Kept until
 * a message carrying it is accepted, so a Stop or a failed send can't lose it.
 */
const owedMoveNote = new Map<string, string>()

/**
 * Why a chat on this agent can't compact its context on request, or null when
 * it can (spec-chat-compaction CC4). The text is a disabled control's tooltip.
 */
export function compactUnsupportedReason(agent: AgentConfig | null): string | null {
  if (!agent) return 'Pick an agent for this chat first.'
  if (adapterOf(agent)?.capabilities.manualCompact) return null
  const brand = AGENT_BRAND_LABELS[agent.brand ?? 'claude'] ?? agent.label
  return `${brand} can't compact its context on request.`
}

/** A command turn run in place of a prompt: `/compact [focus]`. */
interface CompactCommand {
  focus?: string
}

export interface SendMessageOptions {
  /** Retry action for a failed agent start. Omitted, the error has no action. */
  onRetry?: () => void
}

/**
 * Send a message into a conversation by id. Nothing here reads the mounted
 * Chat panel, so a queued message can be sent for a chat that isn't on screen
 * (see `useQueueDrain`). The panel's own composer concerns stay in Chat.vue
 * and arrive here as a resolved target.
 */
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function useChatSend() {
  const chatStore = useChatStore()
  const settingsStore = useSettingsStore()
  const { kickoff, resolvePlacement } = useKickoff()

  /**
   * Record the turn's git baseline, add and persist the user bubble, and kick
   * the agent off. `target` is null only for the welcome draft, which becomes
   * a conversation here.
   */
  async function sendMessage(
    target: string | null,
    queued: QueuedChatMessage,
    opts: SendMessageOptions = {}
  ): Promise<void> {
    if (target && chatStore.isReadOnlyFor(target)) {
      notifyError({
        title: 'Chat is read-only',
        description:
          'This conversation belongs to a closed project. Reopen that project or start a new chat here.'
      })
      return
    }
    chatStore.setLastSubmittedPromptFor(target, queued.text)
    // A dispatch is the user taking the thread forward — any pause set by a
    // manual Stop is spent.
    chatStore.setQueuePaused(target, false)

    // Capture git baseline per-message so diff cards show per-turn changes, not cumulative.
    // Git answers for the shown space, so a hidden space's chat (a Hub dispatch,
    // a queued send) or an isolated bug-diagnosis workspace takes no baseline
    // rather than another repo's.
    const home = target ? chatStore.spaceOfConversation(target) : null
    const isBugDiagnosis = target
      ? chatStore.summaryOf(target)?.origin?.kind === 'bug-diagnosis'
      : false
    const [msgBaselineSha, msgUntrackedBaseline] =
      isBugDiagnosis || (home && home !== shownSpaceId.value)
        ? [undefined, [] as string[]]
        : await Promise.all([
            window.api.gitHeadSha().catch(() => undefined as string | undefined),
            window.api.gitDiffNames('HEAD').catch(() => [] as string[])
          ])

    const userMsg: ChatMessage = {
      id: queued.id,
      role: 'user',
      content: queued.agentPrompt,
      displayContent: queued.displayContent,
      timestamp: new Date().toISOString(),
      parts: queued.parts,
      baselineSha: msgBaselineSha ?? undefined,
      untrackedBaseline: msgUntrackedBaseline
    }
    chatStore.addMessageTo(target, userMsg)

    const convId = target ?? (await chatStore.ensureConversation(queued.text))
    const persisted = await chatStore.persistMessage(convId, userMsg).catch((err) => {
      chatStore.reportPersistFailure('saving your message')(err)
      return false
    })
    if (persisted === false) return
    // Name the chat from this message now, not after the first reply.
    // It reports nothing on failure, so the send never waits on it.
    // A config without a brand is a Claude agent, as everywhere else in the send path.
    const titleAgent = chatStore.agentConfigFor(convId)
    void chatStore.maybeAutoTitle(
      convId,
      queued.text,
      titleAgent ? (titleAgent.brand ?? 'claude') : undefined
    )

    const agent = chatStore.agentConfigFor(convId)
    if (!agent) return
    if (usesStreamSession(agent, settingsStore)) {
      await streamSessionKickoff(
        agent,
        queued.agentPrompt,
        queued.imageBlocks,
        convId,
        opts.onRetry
      )
      return
    }
    const sendEffort = chatStore.effectiveEffortFor(convId)
    await kickoff({
      agent,
      prompt: queued.agentPrompt,
      effort:
        agent.capability && sendEffort
          ? normalizeReasoningEffort(agent.capability, sendEffort)
          : sendEffort,
      fafo: chatStore.fafoFor(convId),
      userMsgId: userMsg.id
    })
  }

  /**
   * Start or continue a persistent stream-session for an agent.
   * First turn spawns the process; subsequent turns write NDJSON to stdin.
   *
   * When reattaching to a dead session (SIGINT, app restart, idle timeout),
   * attempts --resume first. If resume fails, injects the full conversation
   * history (both user and agent turns) as context in the first prompt so the
   * fresh CLI has complete awareness of the prior thread.
   */
  async function streamSessionKickoff(
    agent: AgentConfig,
    prompt: string,
    imageBlocks: AgentImageBlock[] | undefined,
    convId: string,
    onRetry?: () => void,
    compact?: CompactCommand
  ): Promise<void> {
    const terminalId = `stream:${convId}`
    let effectivePrompt = prompt

    // A live session keeps answering on the brand, model and isolation mode
    // (worktree vs FAFO live branch) it was started with, whatever the composer
    // says now. Main knows what it runs (the store's own record of a live
    // session can be missing after a reload), so ask it and end a session on
    // another agent or FAFO mode: the start below then runs the new one.
    // Before the placeholder, so the old session's closing event has no bubble
    // to close.
    const fafo = chatStore.fafoFor(convId)
    const live = await window.api.claudeStreamGetAgent(convId).catch(() => null)
    const fafoChanged = live?.fafo !== undefined && live.fafo !== fafo
    const agentChanged =
      !!live &&
      (live.brand !== (agent.brand ?? 'claude') ||
        live.model !== (agent.model?.trim() || undefined))
    if (agentChanged || fafoChanged) {
      await endStreamSession(convId, agentChanged ? 'model-switch' : 'fafo-change')
      chatStore.clearPersistentStream(convId)
    }

    // Show the agent's generating placeholder up front so the UI reflects activity
    // during the (potentially slow) worktree-create + process-spawn below, rather
    // than only once the session is live. Empty-content placeholders are excluded
    // by hasHistory / buildContextEnrichedPrompt, so this never affects the turn.
    const bubbleId = chatStore.startAgentMessage(
      terminalId,
      agent.label,
      agent.icon,
      agent.model ?? '',
      agent.brand
    )
    if (compact) chatStore.markCommandBubble(bubbleId)
    // Wake the brand's plan-usage poller: the HUD shows session/weekly windows
    // only for brands the user is actually chatting with.
    if (agent.brand) useUsageStore().recordActivity(agent.brand)

    const stopsBefore = chatStore.stopCountFor(convId)

    try {
      const isAlive = await window.api.claudeStreamIsAlive(convId)
      let needsContextInjection = owedHistory.has(convId)

      if (!isAlive) {
        const effort = chatStore.effectiveEffortFor(convId)
        const session = chatStore.getChatSessionFor(convId)
        const messages = chatStore.getMessagesFor(convId)

        // Copied BEFORE resolving the worktree: creating a fresh one binds the
        // agent id into chatSession, and that must not change this turn's resume
        // decision below.
        const sessionBefore = { ...session }

        // Restore worktree-create + FAFO on the stream path (B3): FAFO off →
        // create-or-reuse an isolated worktree; FAFO on → run on the live branch.
        const placement = await resolvePlacement({
          agent,
          conversationId: convId,
          terminalId,
          fafo
        })

        // The saved record, not a live session, says where the chat last ran: a
        // restart, an idle timeout or a lost worktree leaves no session to ask.
        const last = chatStore.placementFor(convId)
        const moved = !!last && !samePlace(last, placement)
        const fafoSwitched =
          fafoChanged || (moved && (last.reason === 'fafo') !== (placement.reason === 'fafo'))
        if (moved) owedMoveNote.set(convId, placementChangeNote(last, placement))
        // The user switching FAFO asks for a fresh session. Any other move keeps
        // the agent's own context, where resuming from a new folder is known to work.
        const canResume = !fafoSwitched && (!moved || (agent.brand ?? 'claude') === 'claude')
        const resumeSessionId =
          canResume && agent.supportsResume ? resumeSessionFor(sessionBefore, agent) : undefined
        const forkSession = !!resumeSessionId && forkSessionFor(sessionBefore, agent)

        // Genuine PRIOR history only — the current turn's user message (appended
        // before this send) must not count, or a fresh/cleared conversation would
        // treat its own first message as a resumed session (see
        // historyBeforeCurrentTurn). A compaction adds no message, so all of
        // the thread is prior.
        const hasHistory = (compact ? messages : historyBeforeCurrentTurn(messages)).some(
          (m) => (m.role === 'user' || m.role === 'agent') && m.content.trim()
        )

        // Claude's start() confirms a resume before it returns (see
        // ClaudeStreamSession.confirmResume). It can't wait for init here: the CLI
        // emits init only after the first user message, so that wait always timed
        // out and replayed the whole history into a session that already had it.
        const confirmsResume = (agent.brand ?? 'claude') === 'claude'
        // Kiro's start() loads the session and reports the id it landed on, so
        // that event says whether the resume held. Muse ACP sessions (MuseAcpSession)
        // extend AcpChatSession with the exact same `start()`-time `loadSession` behavior.
        // Every other brand resumes inside its first turn and emits nothing until a
        // message is sent: waiting here always ran out the 30 s, held the conversation's
        // dispatch claim throughout, and then replayed the history into a session that
        // was about to resume with it.
        const reportsSessionOnStart = agent.brand === 'kiro' || agent.brand === 'muse'
        const initPromise =
          resumeSessionId && hasHistory && reportsSessionOnStart
            ? waitForParserEvent(terminalId, ['agent:started', 'turn:start'], 30_000)
            : null
        // Awaited below, but not if start() throws first: without a handler
        // its 30 s timeout would then reject with nobody listening.
        initPromise?.catch(() => {
          // Handled where it is awaited below.
        })

        // Codex wants the normalized reasoning-effort token (`-c
        // model_reasoning_effort`); Claude takes the raw `--effort` level.
        const startEffort =
          agent.brand === 'openai' && agent.capability && effort
            ? normalizeReasoningEffort(agent.capability, effort)
            : effort

        const startOpts = {
          conversationId: convId,
          cwd: placement.cwd,
          placement: placement.reason,
          movedFrom: moved ? last.cwd : undefined,
          model: agent.model,
          effort: startEffort ?? undefined,
          resumeSessionId,
          forkSession,
          brand: agent.brand,
          agentLabel: agent.label,
          fafo
        }
        await window.api.claudeStreamStart(startOpts)

        // A Claude resume that didn't land (its session is gone) leaves nothing
        // alive: start fresh, and the history is injected below instead.
        let resumed = confirmsResume && !!resumeSessionId
        if (resumed && !(await window.api.claudeStreamIsAlive(convId))) {
          resumed = false
          await window.api.claudeStreamStart({
            ...startOpts,
            resumeSessionId: undefined,
            forkSession: undefined
          })
        }
        // A lazily resuming brand is taken at its word unless start() already
        // found the session gone (Cursor checks its store).
        if (resumeSessionId && !confirmsResume && !reportsSessionOnStart) {
          resumed = !(await window.api.claudeStreamLostResume(convId))
        } else if (isHttpAgenticBrand(agent.brand)) {
          // An HTTP session rebuilds its history from the stored chat (from the
          // latest checkpoint on) unless that read failed (spec-chat-compaction CC6).
          resumed = !(await window.api.claudeStreamLostResume(convId))
        }

        chatStore.recordPlacement(convId, placement)

        // Capture which brand/agent actually started this stream — unconditionally,
        // not only when bindChatWorktree fires (worktree-creation paths only) — so
        // setClaudeSessionId attributes this turn's session id to the right
        // sessionIds slot even if the composer moves to a different brand before
        // the stream finishes. See the ChatSession.brand doc in chat.ts.
        session.agentId = agent.id
        session.brand = agent.brand

        chatStore.markPersistentStream(convId)
        chatStore.clearSessionEndState(convId)
        // Re-apply the conversation's permission mode (Plan/Auto) to the fresh
        // session before its first turn. Written to stdin ahead of the user message
        // below, so the CLI is in the right mode when the turn is processed.
        chatStore.syncPermissionMode(convId)

        if (initPromise) {
          try {
            const initEvent = await initPromise
            needsContextInjection = initEvent.sessionId !== resumeSessionId
          } catch {
            needsContextInjection = true
          }
        } else {
          needsContextInjection = hasHistory && !resumed
        }

        // Stop landed during the setup above (worktree, spawn, resume wait). It
        // closed this turn's bubble and found nothing to interrupt, so sending
        // now would run a turn the user already stopped. A bubble closed by
        // anything else (a late event from the session that died) is not a
        // Stop, and that turn is still sent.
        if (chatStore.stopCountFor(convId) !== stopsBefore && !chatStore.isStreamingFor(convId)) {
          if (needsContextInjection) owedHistory.add(convId)
          return
        }
      }

      if (compact && needsContextInjection) {
        // The agent's own session is gone, so the one just started holds none
        // of the thread: there is nothing to compact. The next message still
        // owes it the history.
        owedHistory.add(convId)
        chatStore.completeAgentMessage(terminalId, false, 'error')
        notifyError({
          title: "Couldn't compact context",
          description:
            "This chat's agent session couldn't be resumed, so it has no context to compact. Your next message starts a fresh session with the thread's history."
        })
        return
      }

      if (needsContextInjection) {
        // WS20-9: the store holds only the loaded tail window. Re-injecting
        // context into a fresh CLI session needs the FULL thread, so read it
        // straight from the DB (legacy full-history shape) instead of the
        // window; fall back to the window if that read fails.
        const fullHistory = await window.api
          .chatGetMessages(convId)
          .catch(() => chatStore.getMessagesFor(convId) as Pick<ChatMessage, 'role' | 'content'>[])
        // Strip the current turn's user message so only genuine prior turns are
        // re-injected — otherwise a fresh/cleared thread gets its own first
        // message framed as a "previous interrupted session".
        const priorHistory = historyBeforeCurrentTurn(fullHistory)
        effectivePrompt = buildContextEnrichedPrompt(prompt, priorHistory)
        // Still owed until the send below is accepted: a rejected or failed
        // send leaves a live session that the retry would not re-examine.
        owedHistory.add(convId)
      }

      // Emulated plan mode (Codex): prepend the read-only planning discipline so
      // the agent designs a plan and calls kleron_propose_plan instead of
      // implementing. Claude's plan flow is CLI-native (set_permission_mode), so
      // this never fires for it. HTTP-agentic brands (Ollama/OpenRouter/Kimi)
      // inject the instruction server-side via setPermissionMode → syncPlanInstruction,
      // so skip them here to avoid double-injection.
      const adapter = adapterOf(agent)
      const isNativeReview =
        adapter?.capabilities.nativeReview === true &&
        /^\/review(?:\s|$)/.test(effectivePrompt.trim())
      if (
        !compact &&
        !isNativeReview &&
        !isHttpAgenticBrand(agent.brand) &&
        adapter?.capabilities.planFlow === 'emulated' &&
        settingsStore.get('agents.planFlow.enabled') &&
        chatStore.permissionModeFor(convId) === 'plan'
      ) {
        effectivePrompt = `${buildEmulatedPlanPrompt()}\n\n${effectivePrompt}`
      }

      if (compact) {
        const result = await window.api.chatCompact(convId, compact.focus)
        if (!result.ok) {
          chatStore.completeAgentMessage(terminalId, false, 'error')
          notifyError({
            title: "Couldn't compact context",
            description: `${result.error ?? 'The agent refused it.'} Try again when it's idle.`,
            actions: onRetry
              ? [{ label: 'Retry', icon: 'i-tabler-rotate', onClick: onRetry }]
              : undefined
          })
        }
        return
      }

      // A slash command must stay first in its message: the note waits for the next one.
      const moveNote = prompt.trimStart().startsWith('/') ? undefined : owedMoveNote.get(convId)
      if (moveNote) effectivePrompt = `${moveNote}\n\n${effectivePrompt}`

      const sent = await window.api.claudeStreamSendUser(convId, effectivePrompt, imageBlocks)
      if (sent) {
        owedHistory.delete(convId)
        if (moveNote) owedMoveNote.delete(convId)
      }
      if (!sent) {
        chatStore.completeAgentMessage(terminalId, false, 'error')
        notifyError({
          title: 'Send failed',
          description:
            'Agent session rejected the message — it may still be processing the previous turn.'
        })
      }
    } catch (err) {
      // Worktree-create or process-spawn failed: clear the placeholder so it
      // doesn't hang as a perpetual spinner, and surface the error.
      chatStore.completeAgentMessage(terminalId, false, 'error')
      const actions = onRetry
        ? [{ label: 'Retry', icon: 'i-tabler-rotate', onClick: onRetry }]
        : undefined
      // Running in the user's own checkout is their choice to make, not a fallback.
      if (actions && onRetry && err instanceof IsolationFailedError && chatStore.fafoAllowed) {
        actions.push({
          label: 'Run in my checkout',
          icon: 'i-tabler-bomb',
          onClick: () => {
            chatStore.setFafoFor(convId, true)
            onRetry()
          }
        })
      }
      notifyError({ title: 'Failed to start agent', error: err, actions })
    }
  }

  /**
   * Send the next queued message for `convId`. A manual Stop pauses the queue
   * so the backlog doesn't immediately undo the stop; `force` is the user
   * asking directly (Resume), which outranks both the auto-send preference and
   * a pause.
   */
  async function drainQueue(convId: string, opts?: { force?: boolean }): Promise<void> {
    if (chatStore.isStreamingFor(convId)) return
    if (!opts?.force) {
      if (!settingsStore.get('chat.queue.autoSend')) return
      if (chatStore.isQueuePaused(convId)) return
    }
    if (!chatStore.beginQueueDispatch(convId)) return
    try {
      const next = chatStore.dequeueMessage(convId)
      if (!next) return
      await sendMessage(convId, next)
    } finally {
      chatStore.endQueueDispatch(convId)
    }
  }

  /**
   * Send `queued` into `convId` as if typed there — focused or not. A chat
   * that is mid-turn (or already draining its queue) gets it queued instead,
   * so the owner can still interrupt.
   */
  async function sendOrQueue(convId: string, queued: QueuedChatMessage): Promise<void> {
    await chatStore.hydrateConversation(convId)
    if (chatStore.isStreamingFor(convId) || !chatStore.beginQueueDispatch(convId)) {
      chatStore.enqueueMessage(convId, queued)
      return
    }
    try {
      await sendMessage(convId, queued)
    } finally {
      chatStore.endQueueDispatch(convId)
    }
  }

  /** Pick up a turn that was cut off, telling the agent why and what its delegates did since. */
  async function continueTurn(convId: string, reason: SessionStopReason): Promise<void> {
    await sendOrQueue(convId, {
      id: crypto.randomUUID(),
      agentPrompt: continuePrompt(reason, useBackgroundTasksStore().delegateCounts(convId)),
      text: 'Continue',
      displayContent: 'Continue',
      queuedAt: new Date().toISOString()
    })
  }

  /**
   * Compact a conversation's agent context now, with an optional focus for
   * the summary (spec-chat-compaction CC4). Resumes the agent's session when
   * it isn't running. The turn shows as a compaction divider; failures report
   * with a Retry.
   */
  async function compactConversation(convId: string, focus?: string): Promise<void> {
    const retry = (): void => {
      compactConversation(convId, focus).catch((err) =>
        notifyError({ title: "Couldn't compact context", error: err })
      )
    }
    const agent = chatStore.agentConfigFor(convId)
    const unsupported =
      compactUnsupportedReason(agent) ??
      (usesStreamSession(agent, settingsStore)
        ? null
        : "This agent doesn't keep a chat session to compact.")
    if (unsupported || !agent) {
      notifyError({ title: "Couldn't compact context", description: unsupported ?? undefined })
      return
    }
    if (chatStore.isReadOnlyFor(convId)) {
      notifyError({
        title: 'Chat is read-only',
        description: 'This conversation belongs to a closed project. Reopen that project first.'
      })
      return
    }
    if (chatStore.isStreamingFor(convId) || !chatStore.beginQueueDispatch(convId)) {
      notifyError({
        title: 'The agent is busy',
        description: 'Compact the context once this turn ends.'
      })
      return
    }
    try {
      await streamSessionKickoff(agent, '', undefined, convId, retry, {
        focus: focus?.trim() || undefined
      })
    } finally {
      chatStore.endQueueDispatch(convId)
    }
  }

  return {
    sendMessage,
    sendOrQueue,
    continueTurn,
    streamSessionKickoff,
    drainQueue,
    compactConversation
  }
}

/**
 * Drain every conversation's queue when its turn ends, whether or not a Chat
 * panel shows it. Install once, from App.vue.
 *
 * Level-triggered on purpose: the old per-panel watcher caught the falling
 * edge of "streaming", so a turn that ended while its chat was hidden was
 * never noticed. Reading the store's idle-with-a-queue set covers every way a
 * turn can end (completion, error, idle timeout, session death) for every
 * brand, and a chat that becomes eligible later (Resume) drains too.
 */
export function useQueueDrain(): void {
  const chatStore = useChatStore()
  const settingsStore = useSettingsStore()
  const { drainQueue } = useChatSend()

  const ready = computed(() => {
    if (!settingsStore.get('chat.queue.autoSend')) return []
    // The one-shot kickoff path still sends into the focused conversation, so
    // a one-shot agent's queue waits until its chat is focused.
    return chatStore
      .idleQueuedConversationIds()
      .filter(
        (id) =>
          usesStreamSession(chatStore.agentConfigFor(id), settingsStore) ||
          id === chatStore.currentConversationId
      )
  })

  watch(
    ready,
    (ids) => {
      for (const id of ids) {
        drainQueue(id).catch((err) =>
          notifyError({ title: 'Could not send a queued message', error: err })
        )
      }
    },
    { immediate: true }
  )
}
