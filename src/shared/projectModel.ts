/**
 * The project model ("project engine", WS3-15, spec-widget-sdk-inspectors §4.1
 * and §7): typed records a project declares in `.kleron/model.json`, read and
 * written by the inspectors, the agent model tools and widgets alike.
 *
 * The declaration format and the record-id rules are locked in §7.1 and §7.2.
 * No `model.json` means no model: Kleron never guesses at types (W9).
 */
import type { SpaceId, SpaceTag } from './spaces'

/** The declaration file, under the project's `.kleron/` folder. */
export const MODEL_FILE = 'model.json'

/** A `model.json` type id. Dots are reserved for built-in types (`kleron.card`, §7.6). */
export const MODEL_TYPE_ID_PATTERN = /^[a-z][a-z0-9-]*$/

/** Where a type's records live. Every path is relative to the project root (§7.1). */
export type ModelSource =
  /** One JSON array of objects; `pointer` is a JSON Pointer to the array (default: the root). */
  | { kind: 'json-file'; path: string; pointer?: string }
  /** One object per file in `path`; `glob` defaults to `*.json`, not recursive. */
  | { kind: 'json-dir'; path: string; glob?: string }
  /** Markdown files with YAML front matter; the body is the reserved field `$body`. */
  | { kind: 'frontmatter'; glob: string }
  /** A SQLite table, read-only in v1 (§6 Q3). */
  | { kind: 'sqlite'; path: string; table: string }
  /**
   * A Kleron built-in type (§7.6 Q4): the kanban board's cards or the wiki's
   * docs. Never declared in `model.json`, always read-only.
   */
  | { kind: 'builtin'; of: BuiltinModelSource }

export type ModelSourceKind = ModelSource['kind']

/** What a built-in type reads: the board's cards or the wiki vault's docs. */
export type BuiltinModelSource = 'kanban' | 'wiki'

/** The reserved built-in type ids. Dotted, so they can't collide with `model.json` ids. */
export const BUILTIN_MODEL_TYPE = {
  card: 'kleron.card',
  doc: 'kleron.doc'
} as const

/** Whether a type's records carry a markdown body as {@link BODY_FIELD}. */
export function hasMarkdownBody(source: ModelSource): boolean {
  return source.kind === 'frontmatter' || source.kind === 'builtin'
}

/** A JSON Schema object, with any external `$ref`s bundled into `$defs` (§7.3). */
export type JSONSchema = Record<string, unknown>

/** The reserved field that holds a front-matter record's markdown body (§7.1). */
export const BODY_FIELD = '$body'

export interface ModelType {
  id: string
  /** Display name; defaults to the id. */
  label: string
  /**
   * The top-level field that titles a record. Unset means the default chain:
   * the `title` field, then `name`, then the record id (§7.1).
   */
  titleField?: string
  /** The bundled JSON Schema (derived from the table for `sqlite`). */
  schema: JSONSchema
  source: ModelSource
  /** False for `sqlite`, built-in types, and a schema zod can't validate (§7.3). */
  writable: boolean
  /** Why the type is read-only, when it is. */
  readOnlyReason?: string
  /** `json-file` only: the field that holds each record's id (§7.2). */
  idField?: string
  /** False when ids are SQLite rowids, which `VACUUM` can renumber (§7.2). */
  idStable: boolean
  /** Field → target type id. A UI and agent hint only; nothing cascades (§7.1). */
  relations: Record<string, string>
  /** Problems with this type or its records, for the inspector to show. */
  diagnostics: string[]
}

/** The model of one space: whether it declares one, its types, and file-level problems. */
export interface ModelState {
  /** False when the project has no `.kleron/model.json`. */
  declared: boolean
  /** The declared types, then the built-in ones, which every project has. */
  types: ModelType[]
  /** Problems with `model.json` itself. A type's own problems sit on the type. */
  diagnostics: string[]
}

export interface RecordRef {
  typeId: string
  recordId: string
  spaceId: SpaceId
}

/** One schema problem with a record, at a dotted path (`price.amount`, `tags.1`). */
export interface ModelIssue {
  path: string
  message: string
}

export interface ModelRecord {
  ref: RecordRef
  title: string
  /** The record as stored, defaults not applied. Front matter adds `$body`. */
  data: Record<string, unknown>
  /** Present when the record fails its schema or its id rule. */
  issues?: ModelIssue[]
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
  /** The match count, when it is cheap to know. */
  total?: number
}

/**
 * What changed in one type. `recordIds` empty on an upsert means "anything in
 * the type may have changed" (a SQLite poll, which doesn't diff rows, §7.4).
 */
export interface ModelChange {
  typeId: string
  recordIds: string[]
  kind: 'upsert' | 'delete'
  /**
   * File renames paired by content signature (§7.2). A rename's `from` and `to`
   * appear here only, not in `recordIds`. Set on upserts.
   */
  renames?: { from: string; to: string }[]
}

/** The `model:changed` push, tagged with the spaces whose PM root it is. */
export interface ModelChangedEvent extends SpaceTag {
  changes: ModelChange[]
  /** `model.json`, a schema or a SQLite table shape changed: re-read the types. */
  typesChanged: boolean
}

export interface ModelWriteRequest {
  ref: RecordRef
  /** Fields to set. For front matter, `$body` sets the markdown body. */
  patch: Record<string, unknown>
  /** Fields to remove. */
  unset?: string[]
  /** Create the record; fails when it already exists. Without it, a missing record fails. */
  create?: boolean
}

export type ModelWriteResult =
  | {
      ok: true
      /** False when the record already held these values, so nothing was written. */
      written: boolean
      record: ModelRecord
    }
  | { ok: false; error: string; issues?: ModelIssue[] }
