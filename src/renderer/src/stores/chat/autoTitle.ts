// Auto-titling from the first prompt and agent-supplied titles (WS47-6).

import { clampTitle, DEFAULT_CHAT_TITLE, DRAFT_KEY, TITLE_MAX } from './shared'
import type { AutoTitleContext } from './context'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the API is the inferred return; see ./context
export function createAutoTitle(c: AutoTitleContext) {
  const { closedSpaceConvIds, convStates, ownerKeyOf, runConvWrite, settingsStore, summaryOf } = c

  // ── Auto-titling via Ollama ─────────────────────────────────────────────
  const titledConversations = new Set<string>()

  /**
   * Title the chat from its first message, as soon as that message is saved
   * rather than after the first reply. A chat opened from a new tab still
   * reads "New conversation" then, so it takes the message text at once, and
   * the Ollama title replaces that when it comes back.
   */
  async function maybeAutoTitle(conversationId: string): Promise<void> {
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

    const userText = userMessages[0].displayContent || userMessages[0].content
    const overrides = settingsStore.get('ollama.models') as Record<string, string>
    const model =
      overrides?.['chatTitle'] || (settingsStore.get('ollama.model') as string) || 'llama3.2'

    const prompt = `Generate a short, descriptive title (max ${TITLE_MAX - 10} characters) for a conversation that starts with this message. Return ONLY the title text, no quotes or punctuation wrapping.\n\nUser: ${userText.slice(0, 800)}`

    try {
      if (conv?.title === DEFAULT_CHAT_TITLE) {
        await setAutoTitle(conversationId, clampTitle(userText), 'Naming chat')
      }
      const res = await window.api.ollamaGenerate(prompt, model)
      if (!res.ok) throw new Error(res.error.message)
      await setAutoTitle(conversationId, clampTitle(res.result), 'Updating chat title')
    } catch (err) {
      console.debug('[auto-title] Ollama unavailable, keeping fallback title:', err)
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
