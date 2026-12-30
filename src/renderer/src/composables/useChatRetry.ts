import { computed, shallowReactive, type ComputedRef } from 'vue'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useChatStore } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { useKickoff } from './useKickoff'
import { changedFiles, nameFiles } from '@renderer/utils/changedFiles'
import { notifyError } from '@renderer/utils/notifyError'
import { errorMessage } from '@shared/errorStrategy'
import { diagEvent } from '@renderer/diagnostics/install'
import type { RetryRoute } from '@renderer/stores/chat/types'
import { inlineImageBlocks, type AgentImageBlock } from '@shared/agentImages'
import type { AgentConfig, ChatMessage } from '@renderer/types'
import { usesStreamSession, supportsInlineImages } from './useAgentConfig'
import { endStreamSession, RewindFailedError, useChatSend, withNote } from './useChatSend'

/** Event names, terminal keys and session ids mean nothing in a toast. The log has the whole error. */
const INTERNAL_WORDS = /\b(agent|turn|stream):\w|\b[\da-f]{8}-[\da-f]{4}-/i

export interface RetryQuestion {
  replyId: string
  files: number
  delegates: number
}

const openQuestions = shallowReactive(new Map<string, RetryQuestion>())

export function retryQuestionFor(convId: string | null): RetryQuestion | null {
  const open = convId && openQuestions.get(convId)
  if (!open) return null
  const chatStore = useChatStore()
  if (chatStore.isStreamingFor(convId)) return null
  return chatStore.retryTargetIdFor(convId) === open.replyId ? open : null
}

export function cancelRetry(convId: string | null): void {
  if (convId) openQuestions.delete(convId)
}

export function retryWarning({ files, delegates }: RetryQuestion): string {
  const running = `${delegates} running delegate${delegates === 1 ? '' : 's'}.`
  if (!files) return `Retrying stops ${running}`
  const changed =
    files === 1
      ? "This turn changed 1 file. Retrying doesn't undo it."
      : `This turn changed ${files} files. Retrying doesn't undo them.`
  return delegates ? `${changed} It also stops ${running}` : changed
}

export interface ChatRetryOptions {
  /** The panel's conversation (null = the welcome draft). */
  convId: ComputedRef<string | null>
  composerAgent: ComputedRef<AgentConfig | null | undefined>
}

export interface ChatRetry {
  retryLastMessage: (opts?: { confirmed?: boolean }) => Promise<void>
}

export function useChatRetry(opts: ChatRetryOptions): ChatRetry {
  const chatStore = useChatStore()
  const settingsStore = useSettingsStore()
  const backgroundTasks = useBackgroundTasksStore()
  const { kickoff } = useKickoff()
  const { streamSessionKickoff, startFailureActions } = useChatSend()

  /**
   * Ask the last question again, in a session that has never seen it. The old answer and session
   * stay as they are until the agent has accepted the question, so a retry that fails loses nothing.
   */
  async function retryLastMessage({ confirmed = false } = {}): Promise<void> {
    const convId = opts.convId.value
    const agent = opts.composerAgent.value
    if (convId && chatStore.isReadOnlyFor(convId)) {
      notifyError({
        title: 'Chat is read-only',
        description:
          'This conversation belongs to a closed project. Reopen that project or start a new chat here.'
      })
      return
    }
    if (chatStore.isStreamingFor(convId)) return
    const turn = chatStore.lastTurnFor(convId)
    if (!convId || !agent || !turn) {
      notifyError({
        title: 'Nothing to retry',
        description: agent
          ? 'This chat has no question to ask again. Type one below.'
          : 'This chat has no agent. Pick one below, then press Retry.'
      })
      return
    }
    const files = [
      ...new Set([
        ...changedFiles(turn.replies, chatStore.placementFor(convId)?.cwd),
        ...(turn.question.answers?.otherFiles ?? [])
      ])
    ]
    const replyId = chatStore.retryTargetIdFor(convId)
    if (!confirmed && replyId) {
      const { running, queued } = backgroundTasks.delegateCounts(convId)
      const question = { replyId, files: files.length, delegates: running + queued }
      if (question.files || question.delegates) {
        openQuestions.set(convId, question)
        return
      }
    }
    cancelRetry(convId)
    // Also stops a second click, and queues what is typed until the retry has settled.
    if (!chatStore.beginQueueDispatch(convId)) return
    const { failed } = await attempt(convId, agent, turn, files).finally(() =>
      chatStore.endQueueDispatch(convId)
    )
    if (failed) reportFailure(convId, turn, failed.error)
  }

  type Turn = NonNullable<ReturnType<typeof chatStore.lastTurnFor>>

  async function attempt(
    convId: string,
    agent: AgentConfig,
    turn: Turn,
    files: readonly string[]
  ): Promise<{ failed?: { error: unknown } }> {
    const session = chatStore.getChatSessionFor(convId)
    const { agentId, brand } = session
    const { question } = turn
    const isStream = usesStreamSession(agent, settingsStore)
    const note = files.length
      ? `An earlier attempt at this already changed ${nameFiles(files)}. Look at them first.`
      : undefined
    const onRetry = (): void => retryReported(turn)
    let accepted = false
    let failed: { error: unknown } | undefined
    const route: RetryRoute =
      isStream && (agent.brand ?? 'claude') === 'claude'
        ? chatStore.retryRouteFor(convId, turn)
        : { why: 'not Claude' }
    let rewind = route.rewind
    let said: string | undefined
    let why = route.rewind ? undefined : route.why

    const onAccepted = async (): Promise<void> => {
      accepted = true
      if (isStream) {
        window.api.claudeStreamSettleDelegates(convId, 'retry').catch((error: unknown) =>
          notifyError({
            title: "Couldn't stop the old answer's delegates",
            description: 'They may still be running. Stop them from the Agents panel.',
            error
          })
        )
      }
      const sessionId = chatStore.heldEventsFor(convId).findLast((e) => e.sessionId)?.sessionId
      await chatStore.replaceTurn(convId, turn, {
        agentId: agent.id,
        brand: agent.brand ?? 'claude',
        sessionId,
        rewind
      })
      diagEvent('chat:retry', rewind ? 'asked in the rewound session' : 'asked with the history', {
        conversationId: convId,
        route: rewind ? 'rewind' : 'history',
        why,
        said
      })
    }

    chatStore.holdEvents(convId)
    try {
      if (isStream) {
        const ask = (): Promise<void> =>
          streamSessionKickoff(
            agent,
            question.content,
            retryImages(agent, question),
            convId,
            onRetry,
            undefined,
            question.id,
            { onAccepted, rewind, note }
          )
        await ask().catch((error: unknown) => {
          if (!(error instanceof RewindFailedError)) throw error
          rewind = undefined
          why = error.message
          said = chatStore
            .heldEventsFor(convId)
            .findLast((e) => e.type === 'agent:warning' || e.type === 'agent:error')?.message
          return ask()
        })
      } else {
        // A one-shot run starts in the focused chat, and an error toast's Retry can be pressed
        // while another one has focus.
        chatStore.currentConversationId = convId
        const terminalId = await kickoff({
          agent,
          prompt: withNote(note, question.content),
          effort: chatStore.effectiveEffortFor(convId),
          fafo: chatStore.fafoFor(convId),
          userMsgId: question.id,
          retry: true
        })
        if (terminalId) await onAccepted()
      }
    } catch (error) {
      failed = { error }
    }

    if (!accepted) {
      const reported = chatStore.heldEventsFor(convId).findLast((e) => e.type === 'agent:error')
      if (failed && reported?.message) failed = { error: new Error(reported.message) }
      if (isStream) {
        if (await window.api.claudeStreamIsAlive(convId)) {
          await endStreamSession(convId, 'superseded')
        }
        chatStore.clearPersistentStream(convId)
      }
      Object.assign(session, { agentId, brand })
    }
    chatStore.releaseEvents(convId, accepted)
    return { failed }
  }

  /** Retry on the error of a retry: what `turn` left behind was agreed to already. */
  function retryReported(turn: Turn): void {
    const last = chatStore.lastTurnFor(opts.convId.value)
    retryLastMessage({ confirmed: last?.question.id === turn.question.id }).catch(
      (error: unknown) => notifyError({ title: 'Retry failed', error })
    )
  }

  function reportFailure(convId: string, turn: Turn, error: unknown): void {
    const said = errorMessage(error).replace(/[.\s]*$/, '.')
    const why = INTERNAL_WORDS.test(said) ? "The agent didn't take the question." : said
    notifyError({
      title: "Retry didn't start",
      description: `${why} Nothing in this chat was changed. Press Retry to try again, or type a new message.`,
      error,
      actions: startFailureActions(convId, error, () => retryReported(turn))
    })
  }

  return { retryLastMessage }
}

export function useFocusedChatRetry(): ChatRetry {
  const chatStore = useChatStore()
  return useChatRetry({
    convId: computed(() => chatStore.currentConversationId),
    composerAgent: computed(() => chatStore.agentConfigFor(chatStore.currentConversationId))
  })
}

function retryImages(
  agent: AgentConfig,
  question: Pick<ChatMessage, 'parts'>
): AgentImageBlock[] | undefined {
  if (!supportsInlineImages(agent)) return undefined
  const uris = question.parts?.flatMap((p) => (p.type === 'image' ? [p.dataUri] : []))
  return uris?.length ? inlineImageBlocks(uris) : undefined
}
