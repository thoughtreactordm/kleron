import { inject, provide, type InjectionKey } from 'vue'

/**
 * Context describing how the chat component is embedded.
 *
 * `embedded` is set by the project-less welcome-screen chat, which renders
 * `Chat.vue` outside of Dockview. It drives a streamlined chrome (no
 * conversation sidebar, no usage HUD, no FAFO/Fresh toggles). In-panel usage
 * provides nothing, so the injected default keeps the full chrome.
 */
export interface ChatEmbedContext {
  embedded: boolean
}

const CHAT_EMBED_KEY: InjectionKey<ChatEmbedContext> = Symbol('chatEmbed')

export function provideChatEmbed(ctx: ChatEmbedContext): void {
  provide(CHAT_EMBED_KEY, ctx)
}

export function useChatEmbed(): ChatEmbedContext {
  return inject(CHAT_EMBED_KEY, { embedded: false })
}
