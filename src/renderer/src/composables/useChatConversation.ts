import { computed, inject, provide, type ComputedRef, type InjectionKey } from 'vue'

/**
 * The conversation a chat subtree belongs to.
 *
 * Every mounted `Chat.vue` provides its own bound conversation id. Descendants
 * deep in the message tree (`ChatMessageList` → `AgentMessage` → `MessageParts`)
 * need it to answer "is MY thread streaming?" without threading a prop through
 * three levels — and, critically, without falling back to the store's focused
 * projections (`chatStore.messages`, `chatStore.isStreaming`), which describe
 * whichever conversation currently has focus rather than the one being rendered.
 * With N chat panels mounted at once that difference is visible leakage: the
 * GPT panel's buttons disable themselves while the Claude panel streams.
 *
 * The injected default is `null` — the welcome-screen embed's draft thread,
 * which is exactly what `readState(null)` resolves to in the store.
 */
export interface ChatConversationContext {
  conversationId: ComputedRef<string | null>
  /**
   * The message a subtree renders, inside an `AgentMessage` (null elsewhere).
   * Parts deep in it (tool cards, errors, code blocks) record it as the source
   * of a spin-off (WS65-3).
   */
  messageId: ComputedRef<string | null>
}

const CHAT_CONVERSATION_KEY: InjectionKey<ChatConversationContext> = Symbol('chatConversation')

const NO_MESSAGE = computed<string | null>(() => null)

export function provideChatConversation(conversationId: ComputedRef<string | null>): void {
  provide(CHAT_CONVERSATION_KEY, { conversationId, messageId: NO_MESSAGE })
}

/** Narrow the context to one message for its subtree, keeping the conversation. */
export function provideChatMessage(messageId: ComputedRef<string | null>): void {
  const { conversationId } = useChatConversation()
  provide(CHAT_CONVERSATION_KEY, { conversationId, messageId })
}

export function useChatConversation(): ChatConversationContext {
  return inject(CHAT_CONVERSATION_KEY, {
    conversationId: computed(() => null),
    messageId: NO_MESSAGE
  })
}
