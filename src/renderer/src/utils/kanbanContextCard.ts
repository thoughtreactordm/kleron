import { SHELL_CHECKS_NUDGE } from '@shared/checks'
import type { ContextCard } from '@shared/contextCards'
import type { KanbanCard } from '@shared/kanban'
import type { ChatMessagePart } from '../types/chat'

export function kanbanBodyExcerpt(body: string, max = 160): string {
  const collapsed = body.replace(/\s+/g, ' ').trim()
  if (!collapsed) return ''
  return collapsed.length > max ? `${collapsed.slice(0, max - 1)}…` : collapsed
}

interface KanbanCardFields {
  title: string
  statusTitle: string
  priority: string
  labels: string[]
  workstreamId?: string
}

function kanbanFieldLines(f: KanbanCardFields): string[] {
  return [
    `**${f.title}**`,
    `Status: ${f.statusTitle}`,
    `Priority: ${f.priority}`,
    f.labels.length ? `Labels: ${f.labels.join(', ')}` : '',
    f.workstreamId ? `Id: ${f.workstreamId}` : ''
  ].filter(Boolean)
}

/**
 * The agent-facing text of a pinned kanban card: its fields and the full body. Not `preview`, a
 * one-line excerpt cut mid-sentence: sent as the prompt, Opus 5.5 finished such turns in the
 * user's voice and acted on a request it invented.
 */
export function kanbanCardPromptText(card: ContextCard): string {
  const meta = (card.source?.metadata ?? {}) as Record<string, unknown>
  const fields = kanbanFieldLines({
    title: card.title,
    statusTitle:
      typeof meta.statusTitle === 'string' ? meta.statusTitle : card.summary.split(' · ')[0] || '',
    priority: typeof meta.priority === 'string' ? meta.priority : '',
    labels: Array.isArray(meta.labels)
      ? meta.labels.filter((l): l is string => typeof l === 'string')
      : [],
    workstreamId: typeof meta.workstreamId === 'string' ? meta.workstreamId : undefined
  })
  const body = typeof card.content === 'string' ? card.content.trim() : ''
  const text = body ? `${fields.join('\n')}\n\n${body}` : fields.join('\n')
  return `${text}\n\n${SHELL_CHECKS_NUDGE}`
}

/**
 * Build a pinnable context card from a kanban board card.
 * Metadata is structured so the transcript can render a basic preview on send.
 */
export function buildKanbanContextCard(card: KanbanCard, columnTitle?: string): ContextCard {
  const statusTitle = columnTitle ?? card.status
  const excerpt = kanbanBodyExcerpt(card.body, 400)
  return {
    id: `kanban-${card.taskId}`,
    type: 'kanban-card',
    title: card.title,
    summary: `${statusTitle} · ${card.priority}`,
    content: card.body,
    preview: [
      ...kanbanFieldLines({
        title: card.title,
        statusTitle,
        priority: card.priority,
        labels: card.labels,
        workstreamId: card.workstreamId
      }),
      excerpt ? `\n${excerpt}` : ''
    ]
      .filter(Boolean)
      .join('\n'),
    source: {
      panelId: 'kanban',
      metadata: {
        taskId: card.taskId,
        status: card.status,
        statusTitle,
        priority: card.priority,
        labels: card.labels,
        workstreamId: card.workstreamId,
        bodyExcerpt: kanbanBodyExcerpt(card.body)
      }
    },
    pinned: true,
    createdAt: Date.now()
  }
}

export function kanbanContextCardToPart(
  card: ContextCard
): Extract<ChatMessagePart, { type: 'kanban-card' }> | null {
  if (card.type !== 'kanban-card') return null
  const meta = (card.source?.metadata ?? {}) as Record<string, unknown>
  const taskId = typeof meta.taskId === 'string' ? meta.taskId : card.id.replace(/^kanban-/, '')
  const labels = Array.isArray(meta.labels)
    ? meta.labels.filter((l): l is string => typeof l === 'string')
    : []
  const bodyFromMeta = typeof meta.bodyExcerpt === 'string' ? meta.bodyExcerpt : ''
  const bodyFromContent = typeof card.content === 'string' ? kanbanBodyExcerpt(card.content) : ''
  return {
    type: 'kanban-card',
    taskId,
    title: card.title,
    status:
      typeof meta.statusTitle === 'string' ? meta.statusTitle : card.summary.split(' · ')[0] || '',
    priority: typeof meta.priority === 'string' ? meta.priority : '',
    labels,
    workstreamId: typeof meta.workstreamId === 'string' ? meta.workstreamId : undefined,
    bodyExcerpt: bodyFromMeta || bodyFromContent || undefined
  }
}
