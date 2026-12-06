import { CONTEXT_CARD_MIME, type ContextCard } from '@shared/contextCards'
import type { ModelRecord, ModelType, RecordRef } from '@shared/projectModel'

/** Longest record JSON a card carries into the prompt; the agent can `kleron_model_get` the rest. */
const ENTITY_PREVIEW_MAX = 4000

/**
 * A project-model record as an `entity` context card (W6). The `RecordRef`
 * rides in `source.metadata.ref`, so the agent can look the record up again
 * rather than trust a stale copy; the preview is the record as stored.
 */
export function buildEntityCard(
  record: ModelRecord,
  type: Pick<ModelType, 'id' | 'label'>,
  panelId: string
): ContextCard {
  const ref: RecordRef = { ...record.ref }
  const json = JSON.stringify(record.data, null, 2)
  const preview =
    json.length > ENTITY_PREVIEW_MAX ? `${json.slice(0, ENTITY_PREVIEW_MAX)}\n…(truncated)` : json
  return {
    id: crypto.randomUUID(),
    type: 'entity',
    title: `${type.label}: ${record.title}`,
    summary: `${type.id} record ${ref.recordId}`,
    content: record.data,
    preview: `Record ${type.id}/${ref.recordId}\n${preview}`,
    source: { panelId, metadata: { ref, typeLabel: type.label } },
    pinned: true,
    createdAt: Date.now()
  }
}

/** Load a record onto a drag so it drops into chat as an `entity` card. */
export function setEntityDragData(
  event: DragEvent,
  record: ModelRecord,
  type: Pick<ModelType, 'id' | 'label'>,
  panelId: string
): void {
  if (!event.dataTransfer) return
  const card = buildEntityCard(record, type, panelId)
  event.dataTransfer.setData(CONTEXT_CARD_MIME, JSON.stringify(card))
  event.dataTransfer.setData('text/plain', card.title)
  event.dataTransfer.effectAllowed = 'copy'
}
