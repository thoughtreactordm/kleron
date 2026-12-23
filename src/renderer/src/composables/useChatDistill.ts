import ChatDistillModal from '@renderer/components/chat/ChatDistillModal.vue'
import { useLayoutStore } from '@renderer/stores/layout'
import { notifyError } from '@renderer/utils/notifyError'
import { useWikiPanel } from './useWikiPanel'

/** What to distill: a whole chat, or the chat up to one compaction checkpoint. */
export interface ChatDistillTarget {
  conversationId: string
  checkpointId?: string
  dividerMessageId?: string
  dividerId?: string
}

/**
 * Distill to Wiki (spec-chat-compaction CC8): open the preview modal, then
 * show the saved doc. Shared by the usage HUD, compaction dividers and the
 * `chat:distill-to-wiki` palette command.
 */
export function useChatDistill(): {
  wikiAvailable: () => boolean
  distillToWiki: (target: ChatDistillTarget) => Promise<void>
} {
  const overlay = useOverlay()
  const toast = useToast()
  const layout = useLayoutStore()
  const { openDoc } = useWikiPanel()

  const wikiAvailable = (): boolean => layout.isPanelAvailable('wiki')

  async function distillToWiki(target: ChatDistillTarget): Promise<void> {
    if (!wikiAvailable()) {
      notifyError({
        title: "Couldn't distill to Wiki",
        description: 'The Wiki is turned off. Turn it on in Settings → Wiki, then try again.',
        icon: 'i-tabler-book-off'
      })
      return
    }
    const saved = (await overlay
      .create(ChatDistillModal, { destroyOnClose: true, props: target })
      .open()) as string | null
    if (!saved) return
    toast.add({
      title: 'Saved to Wiki',
      description: saved,
      icon: 'i-tabler-bookmark-check',
      color: 'success'
    })
    openDoc(saved)
  }

  return { wikiAvailable, distillToWiki }
}
