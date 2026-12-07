/**
 * The project model: the shapes widgets read Kleron's own data through
 * (`kleron.model.*`, spec-widget-sdk-inspectors as cut back on 2026-12-06).
 *
 * Only built-in, read-only types exist: the kanban board's cards as
 * `kleron.card` and the wiki's docs as `kleron.doc`. Projects no longer
 * declare their own types; cards and docs change through the board, the wiki
 * and their agent tools.
 */
import type { SpaceId, SpaceTag } from './spaces'

/** What a built-in type reads: the board's cards or the wiki vault's docs. */
export type BuiltinModelSource = 'kanban' | 'wiki'

/** The built-in type ids, the only ones a widget may name in `model.read`. */
export const BUILTIN_MODEL_TYPE = {
  card: 'kleron.card',
  doc: 'kleron.doc'
} as const

export type BuiltinModelTypeId = (typeof BUILTIN_MODEL_TYPE)[keyof typeof BUILTIN_MODEL_TYPE]

export const BUILTIN_MODEL_TYPE_IDS: readonly string[] = Object.values(BUILTIN_MODEL_TYPE)

export function isBuiltinModelType(value: unknown): value is BuiltinModelTypeId {
  return typeof value === 'string' && BUILTIN_MODEL_TYPE_IDS.includes(value)
}

/** A JSON Schema object, describing a type's fields. */
export type JSONSchema = Record<string, unknown>

/** The reserved field that holds a card's or doc's markdown body. */
export const BODY_FIELD = '$body'

export interface ModelType {
  id: string
  label: string
  /** The field that titles a record. */
  titleField: string
  /** The record's fields, as JSON Schema, so a widget can lay them out. */
  schema: JSONSchema
  /** Field → target type id: the fields that hold ids of other records. */
  relations: Record<string, string>
}

/** The types a space serves. */
export interface ModelState {
  types: ModelType[]
}

export interface RecordRef {
  typeId: string
  recordId: string
  spaceId: SpaceId
}

export interface ModelRecord {
  ref: RecordRef
  title: string
  /** The card's or doc's fields, plus its body as `$body`. */
  data: Record<string, unknown>
}

export interface ModelSort {
  field: string
  dir: 'asc' | 'desc'
}

export interface ModelQuery {
  typeId: string
  /**
   * Field → value. A scalar matches equal values, or array fields that contain
   * it; an array value matches any one of its items.
   */
  filter?: Record<string, unknown>
  /** Case-insensitive substring over the record's string fields. */
  search?: string
  sort?: ModelSort[]
  /** Page size; defaults to {@link MODEL_PAGE_DEFAULT}, capped at {@link MODEL_PAGE_MAX}. */
  limit?: number
  /** The `nextCursor` of the previous page. */
  cursor?: string
}

export const MODEL_PAGE_DEFAULT = 50
export const MODEL_PAGE_MAX = 200

export interface ModelPage {
  records: ModelRecord[]
  /** Null on the last page. */
  nextCursor: string | null
  total: number
}

/** What changed in one type. `recordIds` empty on an upsert means "re-read the type". */
export interface ModelChange {
  typeId: string
  recordIds: string[]
  kind: 'upsert' | 'delete'
  /** Renames paired by content, set on upserts. A rename's ids appear here only. */
  renames?: { from: string; to: string }[]
}

/** The `model:changed` push, tagged with the spaces whose PM root it is. */
export interface ModelChangedEvent extends SpaceTag {
  changes: ModelChange[]
}
