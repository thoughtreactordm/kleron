// composables/useVerifyChat.ts — a chat-run card's Verify failures (WS43-9).
// A bounce sends the digest into the card's chat as a follow-up turn (K48):
// queued behind a running turn, so the owner can still interrupt. Stuck (K49)
// posts the three ways out in that chat and sends nothing.

import { verifyFollowUp, verifyNoticeText, type VerifyChatEvent } from '@shared/checks'
import type { ChatMessage } from '@renderer/types'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import { notifyError } from '@renderer/utils/notifyError'
import { useChatSend } from './useChatSend'
import { useIpcListener } from './useIpcListener'

/** Answer main's Verify events. Install once, from the app bootstrap. */
export function useVerifyChat(): void {
  const chat = useChatStore()
  const { sendOrQueue } = useChatSend()

  async function bounce(event: VerifyChatEvent): Promise<void> {
    const text = verifyFollowUp(event)
    const queued: QueuedChatMessage = {
      id: crypto.randomUUID(),
      agentPrompt: text,
      text,
      displayContent: text,
      queuedAt: new Date().toISOString()
    }
    await sendOrQueue(event.conversationId, queued)
  }

  async function postStuck(event: VerifyChatEvent): Promise<void> {
    const msg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'system',
      content: `Checks failed ${event.failures} times in a row on "${event.cardTitle}".`,
      timestamp: new Date().toISOString(),
      parts: [{ type: 'verify-stuck', event }]
    }
    await chat.hydrateConversation(event.conversationId)
    chat.addMessageTo(event.conversationId, msg)
    await chat.persistMessage(event.conversationId, msg)
  }

  async function postNotice(event: VerifyChatEvent): Promise<void> {
    const msg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'system',
      content: verifyNoticeText(event),
      timestamp: new Date().toISOString()
    }
    await chat.hydrateConversation(event.conversationId)
    chat.addMessageTo(event.conversationId, msg)
    await chat.persistMessage(event.conversationId, msg)
  }

  useIpcListener(window.api.onVerifyChat, (event: VerifyChatEvent) => {
    const job =
      event.kind === 'bounce'
        ? bounce(event)
        : event.kind === 'stuck'
          ? postStuck(event)
          : postNotice(event)
    job.catch((error) =>
      notifyError({
        title:
          event.kind === 'bounce' || event.kind === 'stuck'
            ? `Couldn't send the failed checks for "${event.cardTitle}" to its chat`
            : `Couldn't deliver check update for "${event.cardTitle}" to its chat`,
        error,
        description:
          event.kind === 'bounce' || event.kind === 'stuck'
            ? 'The card is back in In Progress: open its chat and ask the agent to fix the checks.'
            : 'Open the Checks panel or card to inspect the run.'
      })
    )
  })
}
