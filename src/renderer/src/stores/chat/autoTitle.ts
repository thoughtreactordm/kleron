// Auto-titling from the first prompt and agent-supplied titles (WS47-6).

import { clampTitle, DEFAULT_CHAT_TITLE, DRAFT_KEY, TITLE_MAX } from './shared'
import type { AutoTitleContext } from './context'
import { DEFAULT_HELPER_MODEL, OllamaCallError, useOllama } from '@renderer/composables/useOllama'
import { copyCommandAction, notifyError } from '@renderer/utils/notifyError'

/** The header `contextCards.serialize` puts before pinned context. */
const CONTEXT_HEADER = /^\[Context: \d+ items? pinned\]\s*/

/** A title from an agent reply: the first sentence of its first prose line outside code fences. */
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

  // ── Auto-titling via Ollama ─────────────────────────────────────────────
  const titledConversations = new Set<string>()

  /**
   * Image-only chats whose first reply may still name them, each with its
   * model attempt: true once a model has titled the chat.
   */
  const replyNames = new Map<string, Promise<boolean>>()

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
   * a model's title replaces that when it comes back: Ollama's, else (when the
   * user wrote nothing and only pinned context) the chat's own provider's.
   * @param label is the send path's own name for the message (typed text, else an edited card intent, else the card titles); it beats the raw prompt for the first-pass title.
   * @param brand is the chat's agent brand; a caller without it leaves it to the chat's session.
   */
  async function maybeAutoTitle(
    conversationId: string,
    label?: string,
    brand?: string
  ): Promise<void> {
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
    const parts = first.parts ?? []
    const images = parts.flatMap((p) =>
      p.type === 'image' ? [p.dataUri.replace(/^data:[^,]*,/, '')] : []
    )
    // What the message is, not a guess at how good its first-pass title reads:
    // a pin-only send shows no text of the user's own under its previews.
    const wroteNothing = !first.displayContent?.trim() && parts.length > 0
    const imageOnly = wroteNothing && images.length === parts.length
    // None is a Claude agent, as everywhere else in the send path.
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
      // The provider call is text-only, so it cannot describe an image.
      if (
        !title &&
        wroteNothing &&
        !imageOnly &&
        settingsStore.get('chat.autoTitleRemote') !== false
      ) {
        title = await window.api
          .chatTitleFromModel({ brand: titleBrand, text: source })
          .catch(() => null)
      }
      if (!title) return false
      await setAutoTitle(conversationId, clampTitle(title), 'Updating chat title')
      return true
    })()
    // Only the agent, which saw the image, can describe it when no model here did.
    if (imageOnly) replyNames.set(conversationId, named)
    await named
  }

  /**
   * Name an image-only chat from its first agent reply's opening line, once
   * its model attempt has finished without a title.
   */
  async function titleFromReply(conversationId: string, reply: string): Promise<void> {
    const named = replyNames.get(conversationId)
    if (!named) return
    const modelNamedIt = await named
    // Gone meanwhile: the agent titled the chat itself, or an earlier reply did.
    if (!replyNames.delete(conversationId) || modelNamedIt) return
    await setAutoTitle(conversationId, clampTitle(titleFromReplyText(reply)), 'Naming chat')
  }

  /** Write a generated title, unless the user renamed the chat meanwhile. */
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
