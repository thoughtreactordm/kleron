// =============================================================================
// Browser Review Tray Dispatch (WS66-4, BR6)
// =============================================================================
// One-click structured dispatch from the Browser Review Tray to:
//   - Active Chat composer (prefills/appends formatted markdown bundle, pins
//     keyframe image cards when present, opens/focuses Chat without sending)
//   - New Kanban card (creates a card via `useKanbanStore().createCard`, with
//     actionable toast to open the card or clear the tray)
// =============================================================================

import { nextTick } from 'vue'
import type { ContextCard } from '@shared/contextCards'
import type { KanbanCard } from '@shared/kanban'
import {
  deriveReviewKanbanPriority,
  deriveReviewKanbanTitle,
  formatReviewBundleMarkdown
} from '@shared/preview/reviewFormat'
import { useBrowserReviewTrayStore } from '@renderer/stores/browserReviewTray'
import { useChatStore } from '@renderer/stores/chat'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useLayoutStore } from '@renderer/stores/layout'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { resolvePreviewRoot } from '@renderer/composables/usePreviewRoot'
import { notifyError } from '@renderer/utils/notifyError'

export interface ReviewDispatchOptions {
  spaceId?: string | null
  pageUrl?: string | null
  clearAfter?: boolean
}

export interface ReviewKanbanDispatchOptions extends ReviewDispatchOptions {
  title?: string
}

export function useBrowserReviewDispatch(): {
  sendReviewTrayToChat: (opts?: ReviewDispatchOptions) => Promise<boolean>
  createKanbanCardFromReviewTray: (opts?: ReviewKanbanDispatchOptions) => Promise<KanbanCard | null>
} {
  const reviewTrayStore = useBrowserReviewTrayStore()
  const chatStore = useChatStore()
  const contextCardsStore = useContextCardsStore()
  const kanbanStore = useKanbanStore()
  const layoutStore = useLayoutStore()
  const kanbanSidePanel = useKanbanSidePanel()
  const toast = useToast()

  async function sendReviewTrayToChat(opts: ReviewDispatchOptions = {}): Promise<boolean> {
    const items = reviewTrayStore.itemsFor(opts.spaceId)
    if (items.length === 0) return false

    const effectivePageUrl = opts.pageUrl ?? items.find((i) => i.pageUrl)?.pageUrl ?? null
    const bundle = formatReviewBundleMarkdown(items, { pageUrl: effectivePageUrl })
    if (!bundle) return false

    try {
      const convId =
        chatStore.spaceConversationId ??
        chatStore.sortedConversations[0]?.id ??
        (await chatStore.createConversation())

      await layoutStore.openConversationPanel(
        convId,
        opts.spaceId ? { spaceId: opts.spaceId } : undefined
      )

      const existingDraft = chatStore.draftFor(convId).trim()
      const nextDraft = existingDraft ? `${existingDraft}\n\n${bundle}` : bundle
      chatStore.setDraftFor(convId, nextDraft)

      // Forward-compat (WS66-5): pin any annotated micro-recording keyframes as image cards.
      for (const item of items) {
        if (item.kind !== 'micro-recording') continue
        for (const frame of item.annotatedFrames) {
          if (!frame.imagePath) continue
          const card: ContextCard = {
            id: crypto.randomUUID(),
            type: 'image',
            title: frame.caption || `Recording frame #${frame.frameIndex}`,
            summary: `${frame.timestampMs}ms`,
            content: frame.imagePath,
            source: {
              panelId: 'preview',
              metadata: {
                imagePath: frame.imagePath,
                frameIndex: frame.frameIndex,
                timestampMs: frame.timestampMs,
                caption: frame.caption
              }
            },
            pinned: true,
            createdAt: Date.now()
          }
          contextCardsStore.add(card, convId)
        }
      }

      await nextTick()
      const textarea =
        document.querySelector<HTMLTextAreaElement>(
          '.dv-active-group textarea[aria-label="Message"]'
        ) ?? document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')
      textarea?.focus()

      const count = items.length
      if (opts.clearAfter) {
        reviewTrayStore.clear(opts.spaceId)
      } else {
        toast.add({
          title: `Sent ${count} review ${count === 1 ? 'item' : 'items'} to Chat`,
          icon: 'i-lucide-send',
          color: 'success',
          actions: [
            {
              label: 'Clear tray',
              onClick: () => reviewTrayStore.clear(opts.spaceId)
            }
          ]
        })
      }
      return true
    } catch (error) {
      notifyError({ title: "Couldn't send review to Chat", error })
      return false
    }
  }

  async function createKanbanCardFromReviewTray(
    opts: ReviewKanbanDispatchOptions = {}
  ): Promise<KanbanCard | null> {
    const items = reviewTrayStore.itemsFor(opts.spaceId)
    if (items.length === 0) return null

    if (!resolvePreviewRoot()) {
      notifyError({
        title: "Couldn't create Kanban card",
        description: 'Open a project first.'
      })
      return null
    }

    const effectivePageUrl = opts.pageUrl ?? items.find((i) => i.pageUrl)?.pageUrl ?? null
    const title =
      opts.title?.trim() || deriveReviewKanbanTitle(items, { pageUrl: effectivePageUrl })
    const body = formatReviewBundleMarkdown(items, { pageUrl: effectivePageUrl })
    const priority = deriveReviewKanbanPriority(items)

    try {
      const created = await kanbanStore.createCard({
        title,
        body,
        priority,
        labels: ['browser', 'review']
      })

      if (opts.clearAfter) {
        reviewTrayStore.clear(opts.spaceId)
      }

      toast.add({
        title: `Created ${created.workstreamId ?? 'Kanban card'}`,
        description: created.title,
        icon: 'i-lucide-plus',
        color: 'success',
        actions: [
          {
            label: 'Open card',
            onClick: () => {
              layoutStore.ensurePanel('kanban')
              kanbanSidePanel.openCard(created.taskId)
            }
          },
          ...(opts.clearAfter
            ? []
            : [
                {
                  label: 'Clear tray',
                  onClick: () => reviewTrayStore.clear(opts.spaceId)
                }
              ])
        ]
      })
      return created
    } catch (error) {
      notifyError({ title: "Couldn't create Kanban card", error })
      return null
    }
  }

  return {
    sendReviewTrayToChat,
    createKanbanCardFromReviewTray
  }
}
