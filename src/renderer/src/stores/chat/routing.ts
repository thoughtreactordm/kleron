// Conversation routing: which conversation owns a terminal, which space it belongs to, and which
// has focus. The chat store writes these, and backgroundTasks, usage and contextCards read them.
// It imports no other store, so they can ask without importing chat, which would close an import
// cycle.

import { defineStore } from 'pinia'
import { markRaw, reactive, ref } from 'vue'
import type { SpaceId } from '@shared/spaces'
import { DRAFT_KEY, STREAM_PREFIX } from './shared'

export const useChatRoutingStore = defineStore('chatRouting', () => {
  /** Terminal id → owning conversation key. The authoritative routing map. Not reactive on purpose. */
  const terminalOwner = markRaw(new Map<string, string>())
  /**
   * The space each space chat belongs to, recorded when its list loads; a space's close drops
   * exactly these threads. Kept after the close so every store's close handler can still ask, in
   * any order. Hub chats never appear here.
   */
  const convSpace = markRaw(new Map<string, SpaceId>())
  /** Conversations whose space closed in this window; their terminals route nowhere. */
  const closedSpaceConvIds = reactive(new Set<string>())
  /** Mirror of the chat store's focused conversation (null = the draft). */
  const focusedConversationId = ref<string | null>(null)

  function setFocusedConversation(id: string | null): void {
    focusedConversationId.value = id
  }

  /**
   * Resolves a terminal's owning conversation. The owner map is authoritative; `stream:{convId}`
   * terminals fall back to that shape, so events resolve after a restart when the map is empty.
   * Null only for an unknown non-stream terminal or a closed space.
   */
  function ownerKeyOf(terminalId: string): string | null {
    const owner = terminalOwner.get(terminalId)
    if (owner) return closedSpaceConvIds.has(owner) ? null : owner
    if (terminalId.startsWith(STREAM_PREFIX)) {
      const convId = terminalId.slice(STREAM_PREFIX.length)
      return closedSpaceConvIds.has(convId) ? null : convId
    }
    return null
  }

  /**
   * Owning conversation id for a terminal, for cross-store routing (agentRuns,
   * backgroundTasks). Null for the draft thread or an unknown terminal.
   */
  function convIdForTerminal(terminalId: string): string | null {
    const key = ownerKeyOf(terminalId)
    return key && key !== DRAFT_KEY ? key : null
  }

  /** The live space a space chat belongs to, or null (a Hub chat, or not loaded). */
  function spaceOfConversation(convId: string): SpaceId | null {
    return convSpace.get(convId) ?? null
  }

  let turnCheck: (convId: string) => boolean = () => false

  /** The chat store supplies the answer, because it owns the turn state. */
  function setTurnCheck(check: (convId: string) => boolean): void {
    turnCheck = check
  }

  /** Whether a turn runs, or waits on background work or a permission. */
  function isTurnRunning(convId: string): boolean {
    return turnCheck(convId)
  }

  return {
    terminalOwner,
    convSpace,
    closedSpaceConvIds,
    focusedConversationId,
    setFocusedConversation,
    ownerKeyOf,
    convIdForTerminal,
    spaceOfConversation,
    setTurnCheck,
    isTurnRunning
  }
})
