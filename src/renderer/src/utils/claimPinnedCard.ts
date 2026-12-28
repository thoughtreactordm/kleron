import type { ChatMessagePart } from '@renderer/types'
import type { TaskWorktreeBinding } from '@shared/kanban'
import { notifyError } from './notifyError'

export type KanbanCardMessagePart = Extract<ChatMessagePart, { type: 'kanban-card' }>

/** Extract pinned kanban card parts in pin order, deduplicated by taskId. */
export function pinnedKanbanCardsFromParts(
  parts?: readonly ChatMessagePart[]
): KanbanCardMessagePart[] {
  if (!parts?.length) return []
  const seen = new Set<string>()
  const cards: KanbanCardMessagePart[] = []
  for (const part of parts) {
    if (part.type !== 'kanban-card' || !part.taskId || seen.has(part.taskId)) continue
    seen.add(part.taskId)
    cards.push(part)
  }
  return cards
}

export interface ClaimPinnedCardOptions {
  /** Custom assignee label for the toast title (e.g. a Familiar's name). Defaults to chat. */
  assigneeLabel?: string
}

/**
 * Ask main to assign the first eligible pinned kanban card to `conversationId` in that chat's own
 * space. When a card is claimed, shows a toast naming it with an Undo action.
 */
export async function claimPinnedCardForChat(
  conversationId: string,
  parts?: readonly ChatMessagePart[],
  opts: ClaimPinnedCardOptions = {}
): Promise<TaskWorktreeBinding | null> {
  const cards = pinnedKanbanCardsFromParts(parts)
  if (cards.length === 0) return null

  let binding: TaskWorktreeBinding | null
  try {
    binding = await window.api.taskClaimPinnedCard({
      conversationId,
      taskIds: cards.map((c) => c.taskId)
    })
  } catch (err) {
    notifyError({ title: 'Could not assign pinned card', error: err })
    return null
  }
  if (!binding) return null

  const card = cards.find((c) => c.taskId === binding.taskId)
  const cardLabel = card
    ? card.workstreamId
      ? `${card.workstreamId}: ${card.title}`
      : card.title
    : binding.taskId

  const toast = useToast()
  let undone = false
  const entry = toast.add({
    title: opts.assigneeLabel ? `Assigned to ${opts.assigneeLabel}` : 'Assigned to chat',
    description: cardLabel,
    color: 'success',
    icon: 'i-tabler-user-check',
    actions: [
      {
        label: 'Undo',
        color: 'neutral',
        variant: 'outline',
        onClick: () => {
          if (undone) return
          undone = true
          void window.api
            .taskReleaseChatAssignment({ taskId: binding.taskId, conversationId })
            .then(() => {
              if (entry?.id != null && typeof toast.remove === 'function') {
                toast.remove(entry.id)
              }
            })
            .catch((err) => {
              undone = false
              notifyError({ title: 'Could not unassign card', error: err })
            })
        }
      }
    ]
  })
  return binding
}
