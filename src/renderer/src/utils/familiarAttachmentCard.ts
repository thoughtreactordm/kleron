import { CONTEXT_CARD_MIME, type ContextCard } from '@shared/contextCards'
import type { FamiliarAttachment } from '@shared/familiar/types'
import { setPillDragImage } from './dragImage'

/** Where a card dragged out of Familiar's feed came from. */
const SOURCE_PANEL = 'familiar'

/** The few fields every context card shares. */
function base(
  attachment: FamiliarAttachment,
  fields: Pick<ContextCard, 'type' | 'title' | 'summary' | 'content'> & {
    preview?: string
    metadata?: Record<string, unknown>
  }
): ContextCard {
  return {
    id: crypto.randomUUID(),
    type: fields.type,
    title: fields.title,
    summary: fields.summary,
    content: fields.content,
    ...(fields.preview && { preview: fields.preview }),
    source: {
      panelId: SOURCE_PANEL,
      metadata: { attachment: attachment.kind, ...fields.metadata }
    },
    pinned: true,
    createdAt: Date.now()
  }
}

/** An attachment's display title. */
export function attachmentTitle(attachment: FamiliarAttachment): string {
  switch (attachment.kind) {
    case 'artifact':
    case 'card':
    case 'doc':
      return attachment.title
    case 'image':
      return attachment.caption ?? attachment.path.split(/[\\/]/).pop() ?? 'Image'
    case 'link':
      return attachment.title ?? attachment.url
    case 'file':
      return attachment.title ?? attachment.path.split(/[\\/]/).pop() ?? attachment.path
    case 'video':
      return attachment.title ?? attachment.url ?? attachment.path ?? 'Video'
  }
}

/**
 * A pinnable context card for one of Familiar's attachments (SK9), so dragging
 * it into a chat pins it. A file-backed one names its path for the agent to
 * read, as an Explorer drag does; an image carries the data URI it shows
 * (`dataUri`), with its local copy as the path agents without vision read.
 */
export function attachmentContextCard(
  attachment: FamiliarAttachment,
  opts: { dataUri?: string } = {}
): ContextCard | null {
  const title = attachmentTitle(attachment)
  switch (attachment.kind) {
    case 'artifact': {
      const what = `${attachment.artifactType} artifact, v${attachment.version}`
      return base(attachment, {
        type: 'file',
        title,
        summary: what,
        content: attachment.path
          ? `${title} (${what}): ${attachment.path}`
          : `${title} (${what}, id ${attachment.artifactId})`,
        metadata: {
          artifactId: attachment.artifactId,
          ...(attachment.path && { filePath: attachment.path })
        }
      })
    }
    case 'image':
      if (!opts.dataUri) return null
      return base(attachment, {
        type: 'image',
        title,
        summary: 'image',
        content: opts.dataUri,
        preview: 'Image',
        metadata: {
          category: 'image',
          filePath: attachment.path,
          ...(attachment.sourceUrl && { sourceUrl: attachment.sourceUrl })
        }
      })
    case 'link':
    case 'video': {
      const where =
        attachment.kind === 'link' ? attachment.url : (attachment.url ?? attachment.path)
      if (!where) return null
      const note = attachment.kind === 'link' ? attachment.note : undefined
      return base(attachment, {
        type: 'pasted-text',
        title,
        summary: where,
        content: [title === where ? '' : title, where, note ?? ''].filter(Boolean).join('\n')
      })
    }
    case 'file':
      return base(attachment, {
        type: 'file',
        title,
        summary: attachment.path,
        content: attachment.path,
        metadata: { filePath: attachment.path }
      })
    // A card on the open board is pinned whole by the caller (buildKanbanContextCard).
    case 'card':
      return base(attachment, {
        type: 'pasted-text',
        title,
        summary: `card ${attachment.taskId}`,
        content: `Kanban card ${attachment.taskId}: "${title}". Read it with kleron_kanban_get_card.`,
        metadata: { taskId: attachment.taskId }
      })
    case 'doc':
      return base(attachment, {
        type: 'pasted-text',
        title,
        summary: `wiki doc ${attachment.name}`,
        content: `Wiki doc "${title}" ([[${attachment.name}]]). Read it with kleron_wiki_read.`
      })
  }
}

/** Start dragging one of Familiar's chips into a chat as `card`. */
export function setContextCardDrag(dataTransfer: DataTransfer, card: ContextCard): void {
  dataTransfer.effectAllowed = 'copy'
  dataTransfer.setData(CONTEXT_CARD_MIME, JSON.stringify(card))
  dataTransfer.setData('text/plain', card.summary)
  setPillDragImage(dataTransfer, card.title, { tone: 'neutral', offsetX: 0, offsetY: 0 })
}
