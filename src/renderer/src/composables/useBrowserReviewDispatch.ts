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
import type { BrowserAnnotationFrame, BrowserAnnotationItem } from '@shared/preview/annotations'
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

interface PromotedFrame {
  frame: BrowserAnnotationFrame
  dataUri: string
  filePath: string
}

async function promoteMicroRecordingFrames(
  items: readonly BrowserAnnotationItem[]
): Promise<{ pathOverrides: Record<string, string>; chatImages: PromotedFrame[] }> {
  const pathOverrides: Record<string, string> = {}
  const chatImages: PromotedFrame[] = []
  const previewBridge = window.kleron?.preview
  const writeImage = window.api?.attachmentsWriteImage

  for (const item of items) {
    if (item.kind !== 'micro-recording') continue
    const recordingId = item.recordingId ?? item.id
    for (const frame of item.annotatedFrames) {
      let dataUri: string | null = null
      if (previewBridge?.readRecordingFrameDataUri && frame.imagePath) {
        try {
          const res = await previewBridge.readRecordingFrameDataUri(recordingId, frame.imagePath)
          dataUri = res.dataUri
        } catch {
          // Fall back to embedded thumbnail when temp file is no longer readable.
        }
      }
      if (!dataUri && frame.thumbDataUri?.startsWith('data:image/')) {
        dataUri = frame.thumbDataUri
      }
      if (!dataUri || !dataUri.startsWith('data:image/')) continue

      let durablePath = frame.imagePath
      if (writeImage) {
        try {
          durablePath = await writeImage(dataUri)
        } catch {
          // Keep original scratch path if durable attachment copy fails.
        }
      }
      if (frame.imagePath && durablePath) {
        pathOverrides[frame.imagePath] = durablePath
      }
      chatImages.push({ frame, dataUri, filePath: durablePath })
    }
  }

  return { pathOverrides, chatImages }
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

    try {
      const { pathOverrides, chatImages } = await promoteMicroRecordingFrames(items)
      const bundle = formatReviewBundleMarkdown(items, {
        pageUrl: effectivePageUrl,
        imagePathOverrides: pathOverrides
      })
      if (!bundle) return false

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

      for (const { frame, dataUri, filePath } of chatImages) {
        const card: ContextCard = {
          id: crypto.randomUUID(),
          type: 'image',
          title: frame.caption || `Recording frame #${frame.frameIndex + 1}`,
          summary: `${frame.timestampMs}ms`,
          content: dataUri,
          source: {
            panelId: 'preview',
            metadata: {
              category: 'image',
              filePath,
              imagePath: filePath,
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
          icon: 'i-tabler-send',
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
    const priority = deriveReviewKanbanPriority(items)

    try {
      const { pathOverrides } = await promoteMicroRecordingFrames(items)
      const body = formatReviewBundleMarkdown(items, {
        pageUrl: effectivePageUrl,
        imagePathOverrides: pathOverrides
      })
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
        icon: 'i-tabler-plus',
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
