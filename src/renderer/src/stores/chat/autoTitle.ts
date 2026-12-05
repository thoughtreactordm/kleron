// Auto-titling from the first prompt and agent-supplied titles (WS47-6).

import { clampTitle, DEFAULT_CHAT_TITLE, DRAFT_KEY, TITLE_MAX } from './shared'
import type { AutoTitleContext } from './context'
import { DEFAULT_HELPER_MODEL, OllamaCallError, useOllama } from '@renderer/composables/useOllama'
import { copyCommandAction, notifyError } from '@renderer/utils/notifyError'

/** The header `contextCards.serialize` puts before pinned context. */
const CONTEXT_HEADER = /^\[Context: \d+ items? pinned\]\s*/

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the API is the inferred return; see ./context
export function createAutoTitle(c: AutoTitleContext) {
  const { closedSpaceConvIds, convStates, ownerKeyOf, runConvWrite, summaryOf } = c

  // ── Auto-titling via Ollama ─────────────────────────────────────────────
  const titledConversations = new Set<string>()

  /** Set once the no-usable-model notice has shown, so it appears once per session. */
  let reportedNoModel = false

  /**
   * Say once, with the fix, when Ollama is installed but has no model that can
   * name chats. An Ollama that is absent or not running is not reported.
   */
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

  /**
   * Title the chat from its first message, as soon as that message is saved
   * rather than after the first reply. A chat opened from a new tab still
   * reads "New conversation" then, so it takes the message text at once, and
   * the Ollama title replaces that when it comes back.
   * @param label is the send path's own name for the message (typed text, else an edited card intent, else the card titles); it beats the raw prompt for the first-pass title.
   */
  async function maybeAutoTitle(conversationId: string, label?: string): Promise<void> {
    if (titledConversations.has(conversationId) || closedSpaceConvIds.has(conversationId)) return

    const conv = summaryOf(conversationId)
    if (conv?.titleManuallySet) return

    const state = convStates.get(conversationId)
    // Only a chat whose loaded messages start at its very first one: a
    // tail-only window (WS20-9) can hold a single user message of a long chat.
    if (!state || state.windowBaseSortOrder !== 0) return
    const userMessages = state.messages.filter((m) => m.role === 'user')
    if (userMessages.length !== 1) return
    titledConversations.add(conversationId)

    const first = userMessages[0]
    const userText = first.displayContent || first.content
    const firstTitle = clampTitle(label?.trim() || userText)
    const source = userText.replace(CONTEXT_HEADER, '').slice(0, 800)
    const images = (first.parts ?? []).flatMap((p) =>
      p.type === 'image' ? [p.dataUri.replace(/^data:[^,]*,/, '')] : []
    )

    const prompt = `Generate a short, descriptive title (max ${TITLE_MAX - 10} characters) for a conversation that starts with this message. Return ONLY the title text, no quotes or punctuation wrapping.\n\nUser: ${source}${images.length ? '\n\n(The message includes the attached image.)' : ''}`

    try {
      if (conv?.title === DEFAULT_CHAT_TITLE) {
        await setAutoTitle(conversationId, firstTitle, 'Naming chat')
      }
      const result = await useOllama().generate(prompt, 'chatTitle', { images })
      // A model that echoes the context header back has named nothing.
      if (CONTEXT_HEADER.test(result.trim())) return
      await setAutoTitle(conversationId, clampTitle(result), 'Updating chat title')
    } catch (err) {
      reportNoTitleModel(err)
      console.debug('[auto-title] Ollama unavailable:', err)
    }
  }

  /** Write a generated title, unless the user renamed the chat meanwhile. */
  async function setAutoTitle(conversationId: string, title: string, what: string): Promise<void> {
    if (!title || closedSpaceConvIds.has(conversationId)) return
    const entry = summaryOf(conversationId)
    if (entry?.titleManuallySet || entry?.title === title) return
    const updated = await runConvWrite(conversationId, what, () =>
      window.api.chatUpdateConversation(conversationId, { title })
    )
    if (updated === null) return
    const current = summaryOf(conversationId)
    if (current && !current.titleManuallySet) current.title = title
  }

  /**
   * A title the agent generated itself (ACP `session_info_update`). Same rules
   * as the auto-title: a user rename wins, and once the agent has titled the
   * chat the Ollama pass stands down.
   */
  async function applyAgentTitle(terminalId: string, rawTitle: string): Promise<void> {
    const conversationId = ownerKeyOf(terminalId)
    if (!conversationId || conversationId === DRAFT_KEY) return
    const conv = summaryOf(conversationId)
    if (!conv || conv.titleManuallySet) return
    titledConversations.add(conversationId)
    const title = clampTitle(rawTitle)
    if (!title || title === conv.title) return
    try {
      const updated = await runConvWrite(conversationId, 'Updating agent chat title', () =>
        window.api.chatUpdateConversation(conversationId, { title })
      )
      if (updated !== null) conv.title = title
    } catch (err) {
      console.debug('[agent-title] keeping the current title:', err)
    }
  }

  return {
    titledConversations,
    maybeAutoTitle,
    setAutoTitle,
    applyAgentTitle
  }
}
