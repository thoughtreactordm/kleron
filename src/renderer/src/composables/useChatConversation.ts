import { computed, inject, provide, type ComputedRef, type InjectionKey } from 'vue'

/**
 * The conversation a chat subtree renders, provided by each `Chat.vue`, so descendants ask about
 * their own thread instead of the store's focused projections, which follow whichever conversation
 * has focus. Default `null` is the welcome-screen draft thread.
 */
export interface ChatConversationContext {
  conversationId: ComputedRef<string | null>
  /**
   * The message a subtree renders, inside an `AgentMessage` (null elsewhere). Parts deep in it
   * (tool cards, errors, code blocks) record it as the source of a spin-off.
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
