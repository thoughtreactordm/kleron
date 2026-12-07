/**
 * The inspector's JSON Schema walker (WS3-16, spec-widget-sdk-inspectors §7.3):
 * which Nuxt UI control each property gets, and the table's columns.
 *
 * `UForm` validates but doesn't generate fields, so this maps a type's bundled
 * schema onto field specs the form renders. Anything on the §7.3 fallback list
 * becomes a `json` field (a CodeMirror JSON editor for that property only).
 * Kept free of Vue so it unit-tests in node.
 */
import { BODY_FIELD, hasMarkdownBody, type JSONSchema, type ModelType } from '@shared/projectModel'

/** Deepest nesting the form renders natively; anything below is a JSON field (§7.3). */
export const MAX_FORM_DEPTH = 2

export type FieldKind =
  | 'text'
  | 'textarea'
  | 'email'
  | 'url'
  | 'date'
  | 'datetime'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'enum'
  | 'const'
  | 'tags'
  | 'multi-enum'
  | 'relation'
  | 'relation-multi'
  | 'object'
  | 'object-array'
  | 'json'
  | 'markdown'
  /** The `json-file` id field: shown, never edited inline (§7.2). */
  | 'id'

export interface FieldSpec {
  /** The property key at its own level. */
  key: string
  /** Dotted path from the record root, matching zod issue paths (`price.amount`). */
  name: string
  label: string
  kind: FieldKind
  /** The property's schema, `$ref` resolved. */
  schema: JSONSchema
  required: boolean
  /** `["T", "null"]`: the control for T plus a clear button that sets null. */
  nullable: boolean
  description?: string
  /** `enum` / `multi-enum` choices. */
  options?: unknown[]
  /** `const` value. */
  constValue?: unknown
  /** `relation` / `relation-multi` target type id. */
  relation?: string
  minimum?: number
  maximum?: number
  /** `object`: its fields. `object-array`: one item's fields, named from the item root. */
  children?: FieldSpec[]
}

type Schema = Record<string, unknown>

const isObject = (v: unknown): v is Schema => !!v && typeof v === 'object' && !Array.isArray(v)

/** `#/$defs/x` or `#/definitions/x` in the root, or null. */
function lookupRef(root: Schema, ref: string): Schema | null {
  const match = /^#\/(\$defs|definitions)\/([^/]+)$/.exec(ref)
  if (!match) return null
  const defs = root[match[1]]
  const def = isObject(defs) ? defs[decodeURIComponent(match[2])] : undefined
  return isObject(def) ? def : null
}

/**
 * Follow a local `$ref` chain. Returns null for a ref already on `seen` (a
 * recursive schema, which falls back to JSON) or one that doesn't resolve.
 */
function resolve(root: Schema, schema: Schema, seen: Set<string>): Schema | null {
  let current = schema
  const local = new Set(seen)
  while (typeof current.$ref === 'string') {
    const ref = current.$ref
    if (local.has(ref)) return null
    local.add(ref)
    const next = lookupRef(root, ref)
    if (!next) return null
    current = next
  }
  return current
}

function refsOf(schema: Schema): string | null {
  return typeof schema.$ref === 'string' ? schema.$ref : null
}

/** `type` as a single name plus nullability; null for any other `type` array. */
function typeOf(schema: Schema): { type: string | undefined; nullable: boolean } | null {
  const t = schema.type
  if (Array.isArray(t)) {
    const nonNull = t.filter((x) => x !== 'null')
    if (t.length === 2 && nonNull.length === 1 && typeof nonNull[0] === 'string') {
      return { type: nonNull[0], nullable: true }
    }
    return null
  }
  return { type: typeof t === 'string' ? t : undefined, nullable: false }
}

const FALLBACK_KEYS = ['oneOf', 'anyOf', 'allOf', 'patternProperties', 'prefixItems', 'not', 'if']

function isScalarEnum(values: unknown): values is unknown[] {
  return (
    Array.isArray(values) &&
    values.every((v) => v === null || ['string', 'number', 'boolean'].includes(typeof v))
  )
}

function humanize(key: string): string {
  const spaced = key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

interface WalkContext {
  root: Schema
  relations: Record<string, string>
}

function field(
  ctx: WalkContext,
  key: string,
  name: string,
  raw: Schema,
  required: boolean,
  depth: number,
  seen: Set<string>
): FieldSpec {
  const ref = refsOf(raw)
  const resolved = resolve(ctx.root, raw, seen)
  const base: FieldSpec = {
    key,
    name,
    label: typeof raw.title === 'string' ? raw.title : humanize(key),
    kind: 'json',
    schema: resolved ?? raw,
    required,
    nullable: false,
    description:
      typeof raw.description === 'string'
        ? raw.description
        : typeof resolved?.description === 'string'
          ? resolved.description
          : undefined
  }
  if (!resolved || depth > MAX_FORM_DEPTH) return base
  if (FALLBACK_KEYS.some((k) => k in resolved)) return base

  const nextSeen = ref ? new Set([...seen, ref]) : seen
  const typed = typeOf(resolved)
  if (!typed) return base
  const { type, nullable } = typed
  base.nullable = nullable

  if ('const' in resolved) return { ...base, kind: 'const', constValue: resolved.const }

  // Relations are declared in model.json, only for top-level fields (§7.1).
  const relation = depth === 0 ? ctx.relations[key] : undefined

  if (isScalarEnum(resolved.enum) && type !== 'array' && type !== 'object') {
    return { ...base, kind: 'enum', options: resolved.enum }
  }

  switch (type) {
    case 'string': {
      if (relation) return { ...base, kind: 'relation', relation }
      const format = resolved.format
      if (format === 'email') return { ...base, kind: 'email' }
      if (format === 'uri' || format === 'url') return { ...base, kind: 'url' }
      if (format === 'date') return { ...base, kind: 'date' }
      if (format === 'date-time') return { ...base, kind: 'datetime' }
      const long =
        (typeof resolved.maxLength === 'number' && resolved.maxLength > 200) ||
        resolved.contentMediaType === 'text/markdown'
      return { ...base, kind: long ? 'textarea' : 'text' }
    }
    case 'number':
    case 'integer':
      return {
        ...base,
        kind: type,
        minimum: typeof resolved.minimum === 'number' ? resolved.minimum : undefined,
        maximum: typeof resolved.maximum === 'number' ? resolved.maximum : undefined
      }
    case 'boolean':
      return { ...base, kind: 'boolean' }
    case 'array': {
      if (!isObject(resolved.items)) return base
      const itemRef = refsOf(resolved.items)
      const items = resolve(ctx.root, resolved.items, nextSeen)
      if (!items || FALLBACK_KEYS.some((k) => k in items)) return base
      const itemType = typeOf(items)
      if (!itemType || itemType.nullable) return base
      if (isScalarEnum(items.enum)) return { ...base, kind: 'multi-enum', options: items.enum }
      if (itemType.type === 'string') {
        return relation ? { ...base, kind: 'relation-multi', relation } : { ...base, kind: 'tags' }
      }
      if (itemType.type === 'object' && depth < MAX_FORM_DEPTH) {
        const children = objectFields(
          ctx,
          items,
          '',
          depth + 1,
          itemRef ? new Set([...nextSeen, itemRef]) : nextSeen
        )
        return children ? { ...base, kind: 'object-array', children } : base
      }
      return base
    }
    case 'object': {
      if (depth >= MAX_FORM_DEPTH) return base
      const children = objectFields(ctx, resolved, `${name}.`, depth + 1, nextSeen)
      return children ? { ...base, kind: 'object', children } : base
    }
    default:
      return base
  }
}

/**
 * The fields of an object schema, or null when it is a map (no `properties`,
 * or `additionalProperties` that is a schema), which falls back to JSON.
 */
function objectFields(
  ctx: WalkContext,
  schema: Schema,
  prefix: string,
  depth: number,
  seen: Set<string>
): FieldSpec[] | null {
  const props = schema.properties
  if (!isObject(props)) return null
  if (isObject(schema.additionalProperties)) return null
  const required = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : [])
  return Object.entries(props)
    .filter((entry): entry is [string, Schema] => isObject(entry[1]))
    .map(([key, sub]) => field(ctx, key, `${prefix}${key}`, sub, required.has(key), depth, seen))
}

/** The form's fields for a type, in schema order, plus `$body` for front matter and built-ins. */
export function formFields(type: ModelType): FieldSpec[] {
  const root = type.schema as Schema
  const ctx: WalkContext = { root, relations: type.relations }
  const fields = objectFields(ctx, root, '', 0, new Set()) ?? []
  const withId = fields.map((f) =>
    type.idField && f.key === type.idField ? { ...f, kind: 'id' as const } : f
  )
  if (hasMarkdownBody(type.source)) {
    withId.push({
      key: BODY_FIELD,
      name: BODY_FIELD,
      label: 'Body',
      kind: 'markdown',
      schema: { type: 'string' },
      required: false,
      nullable: false
    })
  }
  return withId
}

/** One table column: a top-level property. */
export interface ColumnSpec {
  key: string
  label: string
  /** Enum choices, offered as a filter. */
  options?: unknown[]
  /** Booleans filter on true/false. */
  boolean?: boolean
}

/** The table's columns: every top-level property, the title field first. */
export function tableColumns(type: ModelType): ColumnSpec[] {
  const root = type.schema as Schema
  const props = isObject(root.properties) ? root.properties : {}
  const cols = Object.entries(props).map(([key, raw]): ColumnSpec => {
    const sub = isObject(raw) ? (resolve(root, raw, new Set()) ?? raw) : {}
    const label = typeof sub.title === 'string' ? sub.title : humanize(key)
    const typed = typeOf(sub)
    if (isScalarEnum(sub.enum)) return { key, label, options: sub.enum }
    if (typed?.type === 'boolean') return { key, label, boolean: true }
    return { key, label }
  })
  const title = titleKey(type)
  const index = cols.findIndex((c) => c.key === title)
  if (index > 0) cols.unshift(...cols.splice(index, 1))
  return cols
}

/** The field that titles a record: the declared one, else `title`, else `name` (§7.1). */
export function titleKey(type: ModelType): string | undefined {
  if (type.titleField) return type.titleField
  const props = isObject(type.schema.properties) ? type.schema.properties : {}
  if ('title' in props) return 'title'
  if ('name' in props) return 'name'
  return undefined
}

/**
 * The tree view's parent field: the first top-level single-value field whose
 * relation points back at the type itself (`place.region → place`). Undefined
 * when the type has none, so it gets no tree view (§4.2).
 */
export function treeParentField(type: ModelType): string | undefined {
  const root = type.schema as Schema
  const props = isObject(root.properties) ? root.properties : {}
  return Object.entries(type.relations).find(([key, target]) => {
    if (target !== type.id || !isObject(props[key])) return false
    const sub = resolve(root, props[key] as Schema, new Set()) ?? {}
    return typeOf(sub)?.type === 'string'
  })?.[0]
}

/** Integer fields whose name says they order records (`chapter`, `order`). */
const ORDER_FIELD =
  /^(order|position|sequence|seq|index|rank|step|chapter|episode|scene|part|act)$/i

export interface TimelineField {
  key: string
  label: string
  kind: 'date' | 'order'
}

/**
 * The fields a timeline can run on: top-level `date` / `date-time` strings,
 * then integers named for an order. A plain integer (`population`) doesn't
 * count. Empty means the type gets no timeline view.
 */
export function timelineFields(type: ModelType): TimelineField[] {
  const root = type.schema as Schema
  const props = isObject(root.properties) ? root.properties : {}
  const dates: TimelineField[] = []
  const orders: TimelineField[] = []
  for (const [key, raw] of Object.entries(props)) {
    if (!isObject(raw)) continue
    const sub = resolve(root, raw, new Set()) ?? {}
    const typed = typeOf(sub)
    const label = typeof sub.title === 'string' ? sub.title : humanize(key)
    if (typed?.type === 'string' && (sub.format === 'date' || sub.format === 'date-time')) {
      dates.push({ key, label, kind: 'date' })
    } else if ((typed?.type === 'integer' || typed?.type === 'number') && ORDER_FIELD.test(key)) {
      orders.push({ key, label, kind: 'order' })
    }
  }
  return [...dates, ...orders]
}

/** A tree node over model records. */
export interface RecordTreeNode<R> {
  record: R
  children: RecordTreeNode<R>[]
}

/**
 * Nest records under their parent. A parent id that doesn't resolve, or that
 * would close a cycle, leaves the record at the root, so nothing disappears.
 * Siblings keep the order they came in.
 */
export function buildRecordTree<
  R extends { ref: { recordId: string }; data: Record<string, unknown> }
>(records: R[], parentField: string): RecordTreeNode<R>[] {
  const byId = new Map(records.map((r) => [r.ref.recordId, r]))
  const parentOf = (r: R): string | undefined => {
    const p = r.data[parentField]
    return typeof p === 'string' && p !== r.ref.recordId && byId.has(p) ? p : undefined
  }
  // Drop a parent link whose chain leads back to the record itself. A record
  // that only hangs off someone else's cycle keeps its parent.
  const resolvedParent = new Map<string, string | undefined>()
  for (const r of records) {
    const seen = new Set<string>()
    let p = parentOf(r)
    let cyclic = false
    while (p && !seen.has(p)) {
      if (p === r.ref.recordId) {
        cyclic = true
        break
      }
      seen.add(p)
      p = parentOf(byId.get(p) as R)
    }
    resolvedParent.set(r.ref.recordId, cyclic ? undefined : parentOf(r))
  }
  const nodes = new Map(
    records.map((r) => [r.ref.recordId, { record: r, children: [] } as RecordTreeNode<R>])
  )
  const roots: RecordTreeNode<R>[] = []
  for (const r of records) {
    const node = nodes.get(r.ref.recordId) as RecordTreeNode<R>
    const parent = resolvedParent.get(r.ref.recordId)
    if (parent) nodes.get(parent)?.children.push(node)
    else roots.push(node)
  }
  return roots
}

const CELL_MAX = 80

/** A cell's text: scalars as is, string arrays joined, anything else summarized. */
export function cellText(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string')
    return value.length > CELL_MAX ? `${value.slice(0, CELL_MAX)}…` : value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) {
    if (value.every((v) => typeof v === 'string' || typeof v === 'number')) {
      return cellText(value.join(', '))
    }
    return `${value.length} ${value.length === 1 ? 'item' : 'items'}`
  }
  return cellText(JSON.stringify(value))
}

/**
 * What to write for a form save: the top-level fields whose value changed, and
 * the ones the form removed. Never zod's parsed output, so defaults stay out of
 * the file (§7.1).
 */
export function diffRecord(
  before: Record<string, unknown>,
  after: Record<string, unknown>
): { patch: Record<string, unknown>; unset: string[] } {
  const patch: Record<string, unknown> = {}
  const unset: string[] = []
  for (const [key, value] of Object.entries(after)) {
    if (value === undefined) {
      if (key in before) unset.push(key)
      continue
    }
    if (JSON.stringify(value) !== JSON.stringify(before[key])) patch[key] = value
  }
  for (const key of Object.keys(before)) {
    if (!(key in after)) unset.push(key)
  }
  return { patch, unset }
}

/** The value at a dotted path (`images.0.src`), or undefined. */
export function getPath(root: unknown, name: string): unknown {
  let current: unknown = root
  for (const part of name.split('.')) {
    if (current === null || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[part]
  }
  return current
}

/**
 * Set the value at a dotted path, creating the objects on the way. Undefined
 * deletes the key, so a cleared optional field leaves the record.
 */
export function setPath(root: Record<string, unknown>, name: string, value: unknown): void {
  const parts = name.split('.')
  let current: Record<string, unknown> = root
  for (const part of parts.slice(0, -1)) {
    const next = current[part]
    if (next === null || typeof next !== 'object') current[part] = {}
    current = current[part] as Record<string, unknown>
  }
  const last = parts[parts.length - 1]
  if (value === undefined) {
    if (Array.isArray(current)) current[Number(last)] = undefined
    else delete current[last]
  } else {
    current[last] = value
  }
}
