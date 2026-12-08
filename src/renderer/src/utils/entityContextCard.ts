import type { ContextCard } from '@shared/contextCards'
import { BODY_FIELD, type ModelRecord, type ModelType, type RecordRef } from '@shared/projectModel'

/** Longest record text (fields, then any body) a card carries into the prompt. */
const ENTITY_PREVIEW_MAX = 4000

/**
 * A kanban card or wiki doc a widget picked, as an `entity` context card (W6).
 * The `RecordRef` rides in `source.metadata.ref`. The preview is the record as stored, its
 * front-matter body as markdown after the fields.
 */
export function buildEntityCard(
  record: ModelRecord,
  type: Pick<ModelType, 'id' | 'label'>,
  panelId: string
): ContextCard {
  const ref: RecordRef = { ...record.ref }
  // A front-matter body is prose: show it as written after the fields, not
  // JSON-escaped inside them, where it would eat the budget (WS3-19).
  const { [BODY_FIELD]: body, ...fields } = record.data
  const fieldsJson = JSON.stringify(typeof body === 'string' ? fields : record.data, null, 2)
  const json =
    typeof body === 'string' && body.trim() ? `${fieldsJson}\n\n${body.trim()}` : fieldsJson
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
