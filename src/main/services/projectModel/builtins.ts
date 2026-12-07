/**
 * Built-in model types (WS3-25, spec-widget-sdk-inspectors §7.6 Q4): the
 * kanban board's cards as `kleron.card` and the wiki's docs as `kleron.doc`.
 * They sit on the same table, selection and `entity` card path as declared
 * types, but are read-only: writes stay with the kanban and wiki services and
 * their tools, which carry lifecycle rules a generic model write must not skip.
 *
 * Electron-free: the registry passes the readers, bound to the PM root.
 */
import { KANBAN_CARDS_DIR, KLERON_DIR, type KanbanCard } from '../../../shared/kanban'
import {
  BODY_FIELD,
  BUILTIN_MODEL_TYPE,
  type BuiltinModelSource,
  type JSONSchema,
  type ModelType
} from '../../../shared/projectModel'
import { WIKI_DIR, type WikiDoc } from '../../../shared/wiki'
import type { RawRecord } from './fileSources'

/** Reads the PM root's cards and docs, through their own services. */
export interface BuiltinReaders {
  cards(): KanbanCard[] | Promise<KanbanCard[]>
  docs(): WikiDoc[] | Promise<WikiDoc[]>
}

export interface BuiltinType {
  type: ModelType
  read(readers: BuiltinReaders): Promise<RawRecord[]>
}

const str = { type: 'string' } as const
const strList = { type: 'array', items: str } as const
const dateTime = { type: 'string', format: 'date-time' } as const

const CARD_SCHEMA: JSONSchema = {
  type: 'object',
  properties: {
    title: str,
    status: str,
    priority: { type: 'string', enum: ['none', 'low', 'medium', 'high', 'urgent'] },
    labels: strList,
    triageKind: { type: 'string', enum: ['bug', 'suggestion', 'human-verify'] },
    workstream: str,
    workstreamId: str,
    workstreamDependsOn: strList,
    dependsOn: strList,
    agent: str,
    effort: str,
    created: dateTime,
    updated: dateTime,
    order: { type: 'integer' }
  },
  required: ['title', 'status', 'priority', 'labels', 'created', 'updated', 'order']
}

const DOC_SCHEMA: JSONSchema = {
  type: 'object',
  properties: { title: str, created: dateTime, updated: dateTime },
  required: ['title', 'created', 'updated']
}

function builtinType(
  id: string,
  label: string,
  of: BuiltinModelSource,
  schema: JSONSchema,
  readOnlyReason: string,
  relations: Record<string, string> = {}
): ModelType {
  return {
    id,
    label,
    titleField: 'title',
    schema,
    source: { kind: 'builtin', of },
    writable: false,
    readOnlyReason,
    idStable: true,
    relations,
    diagnostics: []
  }
}

/** The card as a record: its front matter, foreign keys first so Kleron's win, then `$body`. */
export function cardRecord(card: KanbanCard): RawRecord {
  const { taskId, body, extra, ...fields } = card
  const data: Record<string, unknown> = { ...extra }
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) data[key] = value
  data[BODY_FIELD] = body
  return { id: taskId, data, file: `${KLERON_DIR}/${KANBAN_CARDS_DIR}/${taskId}.md` }
}

/** The doc as a record, id = its vault-relative name (`notes/setup`). */
export function docRecord(doc: WikiDoc): RawRecord {
  const { name, body, extra, title, created, updated } = doc
  return {
    id: name,
    data: { ...extra, title, created, updated, [BODY_FIELD]: body },
    file: `${WIKI_DIR}/${name}.md`
  }
}

/** Every built-in type, in the order the model lists them (after the declared ones). */
export function builtinTypes(): BuiltinType[] {
  return [
    {
      type: builtinType(
        BUILTIN_MODEL_TYPE.card,
        'Kanban cards',
        'kanban',
        CARD_SCHEMA,
        'Cards change through the board and the kleron_kanban_* tools, which keep their moves, worktree binding and approvals',
        { dependsOn: BUILTIN_MODEL_TYPE.card }
      ),
      read: async (readers) => (await readers.cards()).map(cardRecord)
    },
    {
      type: builtinType(
        BUILTIN_MODEL_TYPE.doc,
        'Wiki docs',
        'wiki',
        DOC_SCHEMA,
        'Docs change through the wiki and the kleron_wiki_* tools'
      ),
      read: async (readers) => (await readers.docs()).map(docRecord)
    }
  ]
}
