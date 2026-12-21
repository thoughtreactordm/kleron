// Auto-titling from the first prompt and agent-supplied titles (WS47-6).
import { clampTitle, DEFAULT_CHAT_TITLE, DRAFT_KEY, TITLE_MAX } from './shared'
import type { AutoTitleContext } from './context'
import { DEFAULT_HELPER_MODEL, OllamaCallError, useOllama } from '@renderer/composables/useOllama'
import { copyCommandAction, notifyError } from '@renderer/utils/notifyError'
import { diagEvent } from '@renderer/diagnostics/install'
import { serializeError } from '@shared/diagnostics'

const CONTEXT_HEADER = /^\[Context: \d+ items? pinned\]\s*/

export function titleFromReplyText(reply: string): string {
  let inFence = false
  for (const raw of reply.split('\n')) {
    if (raw.trim().startsWith('```')) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const line = raw
      .replace(/^#+\s*|^[-*]\s+/, '')
      .replace(/\*\*/g, '')
      .trim()
    if (line) return line.split(/(?<=[.!?])\s/)[0] ?? ''
  }
  return ''
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the API is the inferred return; see ./context
export function createAutoTitle(c: AutoTitleContext) {
  const { closedSpaceConvIds, convStates, ownerKeyOf, runConvWrite, settingsStore, summaryOf } = c

  const titledConversations = new Set<string>()

  const replyNames = new Map<string, Promise<boolean>>()

  let reportedNoModel = false

  function reportNoTitleModel(err: unknown): void {
    if (reportedNoModel || !(err instanceof OllamaCallError) || err.type !== 'MODEL_NOT_FOUND')
      return
    reportedNoModel = true
    notifyError({
      title: 'Ollama has no model that can name chats',
      error: err,
      description: `Chats keep their first line as the title. Pull ${DEFAULT_HELPER_MODEL} to have them named.`,
      actions: [copyCommandAction(`ollama pull ${DEFAULT_HELPER_MODEL}`)]
    })
  }

  async function maybeAutoTitle(
    conversationId: string,
    label?: string,
    brand?: string
  ): Promise<void> {
    if (titledConversations.has(conversationId) || closedSpaceConvIds.has(conversationId)) return

    const conv = summaryOf(conversationId)
    if (conv?.titleManuallySet) return

    const state = convStates.get(conversationId)

    if (!state || state.windowBaseSortOrder !== 0) return
    const userMessages = state.messages.filter((m) => m.role === 'user')
    if (userMessages.length !== 1) return
    titledConversations.add(conversationId)

    const first = userMessages[0]
    const userText = first.displayContent || first.content
    const firstTitle = clampTitle(label?.trim() || userText)
    const source = userText.replace(CONTEXT_HEADER, '').slice(0, 800)
    const parts = first.parts ?? []
    const images = parts.flatMap((p) =>
      p.type === 'image' ? [p.dataUri.replace(/^data:[^,]*,/, '')] : []
    )

    const wroteNothing = !first.displayContent?.trim() && parts.length > 0
    const imageOnly = wroteNothing && images.length === parts.length

    const titleBrand = brand ?? state.chatSession.brand ?? 'claude'

    const prompt = `Generate a short, descriptive title (max ${TITLE_MAX - 10} characters) for a conversation that starts with this message. Return ONLY the title text, no quotes or punctuation wrapping.\n\nUser: ${source}${images.length ? '\n\n(The message includes the attached image.)' : ''}`

    const named = (async (): Promise<boolean> => {
      let title: string | null = null
      try {
        if (conv?.title === DEFAULT_CHAT_TITLE) {
          await setAutoTitle(conversationId, firstTitle, 'Naming chat')
        }
        const result = await useOllama().generate(prompt, 'chatTitle', { images })
        if (!CONTEXT_HEADER.test(result.trim())) title = result
      } catch (err) {
        reportNoTitleModel(err)
        console.debug('[auto-title] Ollama unavailable:', err)
      }

      if (
        !title &&
        wroteNothing &&
        !imageOnly &&
        settingsStore.get('chat.autoTitleRemote') !== false
      ) {
        title = await window.api
          .chatTitleFromModel({ brand: titleBrand, text: source })
          .catch((err) => {
            diagEvent(
              'chat:auto-title',
              'auto-title model call failed',
              { conversationId, error: serializeError(err) },
              'warn'
            )
            return null
          })
      }
      if (!title) return false
      await setAutoTitle(conversationId, clampTitle(title), 'Updating chat title')
      return true
    })()

    if (imageOnly) replyNames.set(conversationId, named)
    await named
  }

  async function titleFromReply(conversationId: string, reply: string): Promise<void> {
    const named = replyNames.get(conversationId)
    if (!named) return
    const modelNamedIt = await named

    if (!replyNames.delete(conversationId) || modelNamedIt) return
    await setAutoTitle(conversationId, clampTitle(titleFromReplyText(reply)), 'Naming chat')
  }

  async function setAutoTitle(conversationId: string, title: string, what: string): Promise<void> {
    if (!title || closedSpaceConvIds.has(conversationId)) return
    const entry = summaryOf(conversationId)
    if (entry?.titleManuallySet || entry?.title === title) return
    const updated = await runConvWrite(conversationId, what, () =>
      window.api.chatUpdateConversation(conversationId, { title, onlyIfNotManual: true })
    )
    if (updated === null) return
    const current = summaryOf(conversationId)
    if (current && !current.titleManuallySet) current.title = title
  }

  async function applyAgentTitle(terminalId: string, rawTitle: string): Promise<void> {
    const conversationId = ownerKeyOf(terminalId)
    if (!conversationId || conversationId === DRAFT_KEY) return
    const conv = summaryOf(conversationId)
    if (!conv || conv.titleManuallySet) return
    titledConversations.add(conversationId)
    replyNames.delete(conversationId)
    const title = clampTitle(rawTitle)
    if (!title || title === conv.title) return
    try {
      const updated = await runConvWrite(conversationId, 'Updating agent chat title', () =>
        window.api.chatUpdateConversation(conversationId, { title, onlyIfNotManual: true })
      )
      if (updated === null) return
      const current = summaryOf(conversationId)
      if (current && !current.titleManuallySet) current.title = title
    } catch (err) {
      console.debug('[agent-title] keeping the current title:', err)
    }
  }

  return {
    titledConversations,
    maybeAutoTitle,
    setAutoTitle,
    applyAgentTitle,
    titleFromReply
  }
}
