import HandoffPreviewModal from '@renderer/components/chat/HandoffPreviewModal.vue'

/**
 * Open the handoff context preview modal (spec-mid-chat-agent-handoff §6.3).
 * Shared by the composer pending-handoff chip and the `chat:preview-handoff`
 * command palette entry.
 */
export function useChatHandoff(): {
  previewHandoff: (conversationId: string) => Promise<void>
} {
  const overlay = useOverlay()

  async function previewHandoff(conversationId: string): Promise<void> {
    await overlay
      .create(HandoffPreviewModal, { destroyOnClose: true, props: { conversationId } })
      .open()
  }

  return { previewHandoff }
}
