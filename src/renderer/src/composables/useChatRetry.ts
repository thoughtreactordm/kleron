import { ref, type ComputedRef, type Ref, type WritableComputedRef } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAppStore } from '@renderer/stores/app'
import { notifyError } from '@renderer/utils/notifyError'
import { inlineImageBlocks, type AgentImageBlock } from '@shared/agentImages'
import { normalizeReasoningEffort } from '@shared/modelCapabilities'
import type { AgentConfig, ChatMessage } from '@renderer/types'
import { usesStreamSession, supportsInlineImages } from './useAgentConfig'
import { endStreamSession, waitForParserEvent } from './useChatSend'

export interface ChatRetryOptions {
  /** The panel's conversation (null = the welcome draft). */
  convId: ComputedRef<string | null>
  /** The key the composer reads and writes its agent/effort under. */
  composerKey: ComputedRef<string | null>
  composerAgent: ComputedRef<AgentConfig | null | undefined>
  /** The composer's text, restored when a retry can't go through. */
  input: WritableComputedRef<string>
  /** Send whatever the composer now holds (the panel's `onSubmit`). */
  submit: () => Promise<void>
}

export interface ChatRetry {
  /**
   * Set by a non-stream retry whose turn had a separate agent-facing prompt;
   * the next composed message consumes it (see Chat.vue `composeQueued`).
   */
  retryPayload: Ref<{ content: string; displayContent: string } | null>
  /** Remove the last turn and send it again. */
  retryLastMessage: () => Promise<void>
}

/** Retry the last turn of one chat panel's conversation. */
export function useChatRetry(opts: ChatRetryOptions): ChatRetry {
  const chatStore = useChatStore()
  const settingsStore = useSettingsStore()
  const appStore = useAppStore()
  const retryPayload = ref<{ content: string; displayContent: string } | null>(null)

  async function retryLastMessage(): Promise<void> {
    const convId = opts.convId.value
    if (chatStore.isStreamingFor(convId)) return

    const agent = opts.composerAgent.value
    const useStreamSession = agent ? usesStreamSession(agent, settingsStore) : false

    if (useStreamSession && convId && agent) {
      await retryStreamSession(agent, convId)
      return
    }

    // Non-stream retry path. Acts on this panel's conversation, which need not be
    // the focused one (a toast's Retry is clicked outside the panel). A saved
    // turn is deleted from SQLite too; a null id is the welcome draft, no rows.
    const { userMsg } = chatStore.removeLastTurn(convId)
    if (!userMsg) return
    opts.input.value = userMsg.displayContent ?? userMsg.content
    if (userMsg.displayContent && userMsg.displayContent !== userMsg.content) {
      retryPayload.value = { content: userMsg.content, displayContent: userMsg.displayContent }
    }
    await opts.submit()
  }

  // ── D2: Stream-session retry with kill → respawn → replay ─────────────

  async function retryStreamSession(agent: AgentConfig, convId: string): Promise<void> {
    if (chatStore.isReadOnlyFor(convId)) {
      notifyError({
        title: 'Chat is read-only',
        description:
          'This conversation belongs to a closed project. Reopen that project or start a new chat here.'
      })
      return
    }
    const terminalId = `stream:${convId}`

    // 1. Kill existing process and drain its terminal events.
    if (await window.api.claudeStreamIsAlive(convId)) await endStreamSession(convId, 'retry')
    // No session, but its delegates may still be running.
    else await window.api.claudeStreamEnd(convId, 'retry')

    // 2. Remove last turn from in-memory + SQLite
    const { userMsg } = chatStore.removeLastTurn(convId)
    if (!userMsg) return

    function retryImages(msg: Pick<ChatMessage, 'parts'>): AgentImageBlock[] | undefined {
      if (!supportsInlineImages(agent)) return undefined
      const uris = msg.parts?.flatMap((p) => (p.type === 'image' ? [p.dataUri] : []))
      return uris?.length ? inlineImageBlocks(uris) : undefined
    }
    const retryContent = userMsg.content
    const retryDisplay = userMsg.displayContent

    function restorePromptToInput(): void {
      opts.input.value = retryDisplay ?? retryContent
    }

    // 3. Start a fresh session (never --resume for retry — the backend session
    //    still holds the turn we just removed, so resuming creates a context
    //    mismatch; a fresh session + replay gives correct semantics)
    // Empty when no project is open (welcome chat) — main resolves to home dir.
    const cwd = appStore.currentProject?.path ?? ''

    const session = chatStore.getChatSessionFor(convId)
    let streamCwd = cwd
    if (session.worktreePath) streamCwd = session.worktreePath

    const sendEffort = chatStore.effectiveEffortFor(opts.composerKey.value)
    const retryEffort =
      agent.brand === 'openai' && agent.capability && sendEffort
        ? normalizeReasoningEffort(agent.capability, sendEffort)
        : sendEffort

    // WS20-9: replay needs EVERY prior user turn, but the panel's messages are
    // only the loaded tail window — read the full thread from the DB (fall back
    // to the window if that fails) so the reconstructed session isn't missing old turns.
    const replayHistory: Pick<ChatMessage, 'role' | 'content' | 'parts'>[] = await window.api
      .chatGetMessages(convId)
      .catch(() => chatStore.getMessagesFor(convId))
    const userMsgs = replayHistory.filter((m) => m.role === 'user')

    // Mark the replay before the process starts: its init and first usage events
    // arrive as soon as it spawns, and must not stamp the live usage snapshot.
    if (userMsgs.length > 0) {
      chatStore.beginReplay(terminalId)
    }
    try {
      await window.api.claudeStreamStart({
        conversationId: convId,
        cwd: streamCwd,
        model: agent.model,
        effort: retryEffort ?? undefined,
        brand: agent.brand,
        agentLabel: agent.label
      })
    } catch (err) {
      chatStore.endReplay()
      // The turn is already gone from the thread: keep the prompt to send again.
      restorePromptToInput()
      throw err
    }

    chatStore.markPersistentStream(convId)
    chatStore.clearSessionEndState(convId)
    chatStore.syncPermissionMode(convId)

    // 4. Replay all prior user turns so the fresh CLI has context.
    //    Send immediately — don't wait for system/init. The CLI emits init on
    //    its own and processes buffered stdin; waiting creates a deadlock when
    //    the CLI expects input before emitting init (observed in practice).
    if (userMsgs.length > 0) {
      chatStore.beginReplay(terminalId)

      try {
        for (const msg of userMsgs) {
          const turnDone = waitForParserEvent(
            terminalId,
            ['turn:end', 'agent:complete', 'agent:error'],
            120_000
          )
          const sent = await window.api.claudeStreamSendUser(convId, msg.content, retryImages(msg))
          if (!sent) throw new Error('Session died before replay message could be sent')
          const result = await turnDone
          if (result.type === 'agent:error' || result.type === 'agent:complete') {
            throw new Error('Session ended during replay')
          }
        }
      } catch (err) {
        chatStore.endReplay()
        restorePromptToInput()
        notifyError({
          title: 'Replay failed',
          error: err,
          description:
            err instanceof Error ? undefined : 'Could not reconstruct conversation history.'
        })
        return
      }

      chatStore.endReplay()
    }

    // 5. Send the retry prompt
    const newUserMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: retryContent,
      displayContent: retryDisplay,
      parts: userMsg.parts,
      timestamp: new Date().toISOString()
    }
    chatStore.addMessageTo(convId, newUserMsg)
    const persisted = await chatStore.persistMessage(convId, newUserMsg).catch((err: unknown) => {
      chatStore.reportPersistFailure('saving retry message')(err)
      return false
    })
    if (persisted === false) {
      restorePromptToInput()
      return
    }

    const images = retryImages(userMsg)
    chatStore.startAgentMessage(terminalId, agent.label, agent.icon, agent.model ?? '')
    const sent = await window.api.claudeStreamSendUser(convId, retryContent, images)
    if (!sent) {
      chatStore.completeAgentMessage(terminalId, true, 'error')
      restorePromptToInput()
      notifyError({
        title: 'Retry failed',
        description: 'Session died before the message could be sent. Send the message again.'
      })
    }
  }

  return { retryPayload, retryLastMessage }
}
