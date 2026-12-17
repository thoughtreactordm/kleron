import { inject, provide, type ComputedRef, type InjectionKey } from 'vue'
import type { FamiliarExpression } from '@renderer/components/panels/familiar/avatar/kit'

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
  /**
   * A popover hosts it (a Familiar's thread over a space, WS37-10): the host
   * draws the thread's header, and the messages get a narrow column's padding.
   */
  popover?: boolean
  /**
   * Suppress repeated per-message Familiar avatars inside the thread (used in
   * Familiar threads where a larger companion perches centrally on the composer).
   */
  hideFamiliarAvatars?: boolean
  /** Live expression for a popover's perched Familiar companion. */
  familiarExpression?: ComputedRef<FamiliarExpression>
}

const CHAT_EMBED_KEY: InjectionKey<ChatEmbedContext> = Symbol('chatEmbed')

export function provideChatEmbed(ctx: ChatEmbedContext): void {
  provide(CHAT_EMBED_KEY, ctx)
}

export function useChatEmbed(): ChatEmbedContext {
  return inject(CHAT_EMBED_KEY, { embedded: false })
}
