// model.ts — kleron_model_* tools over the project model (WS3-17,
// spec-widget-sdk-inspectors §4.3, W3). Agents read and write the same records
// the inspector shows, through the same ProjectModelService methods, so a write
// here lands in an open inspector through the usual `model:changed` push.
//
// Results are compact text. Every record is named by its ref, `<type>/<id>`
// (type ids can't hold a slash, so the first one splits it), which agents pass
// back unchanged to kleron_model_get and kleron_model_write.
//
// Every space also has the read-only built-in types `kleron.card` and
// `kleron.doc` (§7.6 Q4), with or without a model.json; kleron_model_write
// refuses them and points at the kanban and wiki tools.

import { z } from 'zod'
import {
  BODY_FIELD,
  MODEL_PAGE_MAX,
  hasMarkdownBody,
  type JSONSchema,
  type ModelIssue,
  type ModelRecord,
  type ModelState,
  type ModelType,
  type RecordRef
} from '../../shared/projectModel'
import type { SpaceId } from '../../shared/spaces'
import type { ProjectModelService } from '../services/projectModel/ProjectModelService'
import { stableStringify } from '../services/projectModel/query'
import { projectModelForRoot } from '../services/projectModel/registry'
import {
  HUB_NEEDS_SPACE,
  declined,
  defineTool,
  errMessage,
  gateOr,
  textResult,
  toolRoot,
  type KleronToolContext
} from './core'
import { gateModel } from './gate'
import type { ToolResult } from './toolResult'

/** The error for a space without `.kleron/model.json`, saying how to add one. */
export const NO_MODEL =
  'This space has no project model: there is no .kleron/model.json, and Kleron never guesses at types. ' +
  "To add one, create .kleron/model.json declaring each type's source and JSON Schema, e.g. " +
  '{"version":1,"types":{"product":{"source":{"kind":"json-dir","path":"data/products"},' +
  '"schema":"schemas/product.schema.json","title":"name"}}}, or for markdown notes ' +
  '{"version":1,"types":{"character":{"source":{"kind":"frontmatter","glob":"story/characters/*.md"},' +
  '"schema":"schemas/character.schema.json","relations":{"home":"place"}}}}. ' +
  'Sources: json-file (one array; set "id" to the id field), json-dir (one .json per record), ' +
  'frontmatter ("glob" of markdown files; the schema covers the YAML fields, the body is "$body") and sqlite ("path" and "table", read-only). ' +
  'Kleron picks the file up as soon as it is saved.'

/** A string value longer than this is cut in query rows; kleron_model_get shows it whole. */
const ROW_STRING_MAX = 160

// ── Refs ─────────────────────────────────────────────────────────────────────

export function formatRef(ref: Pick<RecordRef, 'typeId' | 'recordId'>): string {
  return `${ref.typeId}/${ref.recordId}`
}

export function parseRef(raw: string): { typeId: string; recordId: string } | null {
  const at = raw.indexOf('/')
  if (at <= 0 || at === raw.length - 1) return null
  return { typeId: raw.slice(0, at).trim(), recordId: raw.slice(at + 1) }
}

const REF_ARG = z
  .string()
  .describe(
    'A record ref, "<type>/<id>", exactly as kleron_model_query or kleron_model_get printed it'
  )

// ── Resolving the space's model ──────────────────────────────────────────────

interface OpenModel {
  service: ProjectModelService
  spaceId: SpaceId
  state: ModelState
}

/** The model of the space this call acts on; throws the error the agent sees. */
async function openModel(ctx: KleronToolContext): Promise<OpenModel> {
  const root = toolRoot(ctx)
  if (!root) throw new Error(HUB_NEEDS_SPACE)
  const served = projectModelForRoot(root)
  if (!served) {
    throw new Error(
      "This project's model is served only while its space is open, and no open space has it. " +
        'Open the project as a space, then ask again.'
    )
  }
  const state = await served.service.state()
  // The built-in types load without a model.json; with neither, there's nothing to read.
  if (!state.declared && state.types.length === 0) throw new Error(NO_MODEL)
  return { ...served, state }
}

function typeOf(model: OpenModel, typeId: string): ModelType {
  const type = model.state.types.find((t) => t.id === typeId)
  if (type) return type
  if (!model.state.declared) throw new Error(NO_MODEL)
  const known = model.state.types.map((t) => t.id).join(', ') || 'none load'
  throw new Error(`No model type "${typeId}". Declared types: ${known}.`)
}

/** Run a handler body, turning a throw into the tool's error result. */
async function run(body: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await body()
  } catch (err) {
    // surfaced: becomes the tool's error result
    return textResult(errMessage(err), true)
  }
}

// ── Formatting ───────────────────────────────────────────────────────────────

function sourceLine(type: ModelType): string {
  const s = type.source
  switch (s.kind) {
    case 'json-file':
      return `json-file ${s.path}${s.pointer ? `#${s.pointer}` : ''}`
    case 'json-dir':
      return `json-dir ${s.path}${s.glob ? `/${s.glob}` : ''}`
    case 'frontmatter':
      return `frontmatter ${s.glob}`
    case 'sqlite':
      return `sqlite ${s.path} table ${s.table}`
    case 'builtin':
      return s.of === 'kanban' ? 'built-in, the kanban board' : 'built-in, the wiki'
  }
}

/** A short type name for one property schema: `string`, `money`, `a|b|c`, `string[]`. */
export function fieldKind(schema: unknown): string {
  if (!schema || typeof schema !== 'object') return 'any'
  const s = schema as JSONSchema
  if (typeof s.$ref === 'string') return s.$ref.split('/').pop() || 'ref'
  if (Array.isArray(s.enum)) {
    const values = s.enum.map((v) => (typeof v === 'string' ? v : JSON.stringify(v)))
    return values.length > 6 ? `${values.slice(0, 6).join('|')}|…` : values.join('|')
  }
  if ('const' in s) return JSON.stringify(s.const)
  if (Array.isArray(s.oneOf) || Array.isArray(s.anyOf))
    return Array.isArray(s.oneOf) ? 'oneOf' : 'anyOf'
  const t = s.type
  if (t === 'array') return `${fieldKind(s.items)}[]`
  if (Array.isArray(t)) return t.join('|')
  if (typeof t === 'string') return typeof s.format === 'string' ? `${t}(${s.format})` : t
  return 'any'
}

/** One line per field: `name*: string`, with ` → type` for a relation. */
export function schemaSummary(type: ModelType): string {
  const props = (type.schema.properties ?? {}) as Record<string, unknown>
  const required = new Set(
    Array.isArray(type.schema.required) ? (type.schema.required as string[]) : []
  )
  const fields = Object.entries(props).map(([name, schema]) => {
    const relation = type.relations[name] ? ` → ${type.relations[name]}` : ''
    return `${name}${required.has(name) ? '*' : ''}: ${fieldKind(schema)}${relation}`
  })
  if (hasMarkdownBody(type.source)) fields.push(`${BODY_FIELD}: string (markdown body)`)
  return fields.length > 0 ? fields.join(', ') : '(no declared fields)'
}

function typeBlock(type: ModelType): string {
  const head = [
    `${type.id} "${type.label}"`,
    sourceLine(type),
    type.writable ? 'writable' : `read-only (${type.readOnlyReason ?? 'no writable source'})`
  ]
  if (type.idField) head.push(`id field: ${type.idField}`)
  if (type.titleField) head.push(`title: ${type.titleField}`)
  const lines = [head.join(' · '), `  fields: ${schemaSummary(type)}`]
  for (const d of type.diagnostics) lines.push(`  ! ${d}`)
  return lines.join('\n')
}

function cutStrings(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.length > ROW_STRING_MAX
      ? `${value.slice(0, ROW_STRING_MAX)}… (+${value.length - ROW_STRING_MAX} chars)`
      : value
  }
  if (Array.isArray(value)) return value.map(cutStrings)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cutStrings(v)]))
  }
  return value
}

function issuesLine(issues: ModelIssue[] | undefined): string | null {
  if (!issues?.length) return null
  return `  ! schema issues: ${issues.map((i) => `${i.path || '(record)'}: ${i.message}`).join('; ')}`
}

function recordRow(record: ModelRecord): string {
  const lines = [
    `${formatRef(record.ref)} · ${record.title} · ${JSON.stringify(cutStrings(record.data))}`
  ]
  const issues = issuesLine(record.issues)
  if (issues) lines.push(issues)
  return lines.join('\n')
}

// ── Tools ────────────────────────────────────────────────────────────────────

export const modelTypes = defineTool({
  name: 'kleron_model_types',
  description:
    "List the project model's record types from .kleron/model.json, plus the read-only built-in " +
    "types kleron.card (kanban cards) and kleron.doc (wiki docs): each type's source, whether " +
    'it is writable, and a one-line field summary (* = required, → = relation to another type). ' +
    'Start here before kleron_model_query.',
  inputSchema: {},
  hubScope: 'read',
  gate: gateModel,
  handler: (_args, ctx) =>
    run(async () => {
      const model = await openModel(ctx)
      const { types, diagnostics } = model.state
      const lines = [
        types.length === 1 ? '1 type' : `${types.length} types`,
        ...types.map(typeBlock),
        ...diagnostics.map((d) => `! model.json: ${d}`)
      ]
      if (!model.state.declared) lines.push(`Only the built-in types load. ${NO_MODEL}`)
      return textResult(lines.join('\n'))
    })
})

export const modelQuery = defineTool({
  name: 'kleron_model_query',
  description:
    'Query records of one project model type. One line per record: its ref ("<type>/<id>"), ' +
    'its title and its fields as JSON, long strings cut short (kleron_model_get shows a record whole). ' +
    'Pages with "cursor".',
  inputSchema: {
    type: z.string().describe('The type id, from kleron_model_types'),
    filter: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(
        'Field → value. A scalar matches equal values, or array fields containing it; an array matches any one of its items.'
      ),
    search: z
      .string()
      .optional()
      .describe("Case-insensitive substring over the records' string fields"),
    sort: z
      .array(z.object({ field: z.string(), dir: z.enum(['asc', 'desc']) }))
      .optional()
      .describe('Sort keys, first one wins'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MODEL_PAGE_MAX)
      .optional()
      .describe('Page size (default 50)'),
    cursor: z.string().optional().describe('The "next cursor" of the previous page')
  },
  hubScope: 'read',
  gate: gateModel,
  handler: ({ type, filter, search, sort, limit, cursor }, ctx) =>
    run(async () => {
      const model = await openModel(ctx)
      typeOf(model, type)
      const page = await model.service.query(
        { typeId: type, filter, search, sort, limit, cursor },
        model.spaceId
      )
      const count =
        page.total !== undefined
          ? `${page.records.length} of ${page.total}`
          : `${page.records.length}`
      const lines = [
        `${type}: ${count} record${page.records.length === 1 ? '' : 's'}` +
          (page.nextCursor ? ` · next cursor: ${page.nextCursor}` : ''),
        ...page.records.map(recordRow)
      ]
      return textResult(lines.join('\n'))
    })
})

export const modelGet = defineTool({
  name: 'kleron_model_get',
  description:
    'Read one project model record whole by its ref ("<type>/<id>"), with any schema issues it has.',
  inputSchema: { ref: REF_ARG },
  hubScope: 'read',
  gate: gateModel,
  handler: ({ ref }, ctx) =>
    run(async () => {
      const parsed = parseRef(ref)
      if (!parsed) return textResult(`"${ref}" isn't a record ref: use "<type>/<id>".`, true)
      const model = await openModel(ctx)
      typeOf(model, parsed.typeId)
      const record = await model.service.get({ ...parsed, spaceId: model.spaceId })
      if (!record) return textResult(`No record ${ref}.`, true)
      const lines = [`${formatRef(record.ref)} · ${record.title}`]
      const issues = issuesLine(record.issues)
      if (issues) lines.push(issues)
      lines.push(JSON.stringify(record.data, null, 2))
      return textResult(lines.join('\n'))
    })
})

/** One field change on the approval card: what the record holds now and after. */
export interface ModelFieldChange {
  field: string
  /** Absent when the field isn't set now. */
  before?: unknown
  /** Absent when the write removes the field. */
  after?: unknown
}

/** The fields `set`/`unset` actually change on `current` (null for a new record). */
export function fieldChanges(
  current: Record<string, unknown> | null,
  set: Record<string, unknown>,
  unset: string[]
): ModelFieldChange[] {
  const changes: ModelFieldChange[] = []
  for (const [field, after] of Object.entries(set)) {
    const before = current?.[field]
    if (before !== undefined && stableStringify(before) === stableStringify(after)) continue
    changes.push({ field, ...(before !== undefined ? { before } : {}), after })
  }
  for (const field of unset) {
    if (field in set || current?.[field] === undefined) continue
    changes.push({ field, before: current[field] })
  }
  return changes
}

export const modelWrite = defineTool({
  name: 'kleron_model_write',
  description:
    'Change or create one project model record. "set" fields are merged into the record and ' +
    '"unset" removes fields; front-matter types take the markdown body as "$body". The result is ' +
    "validated against the type's schema before anything is written. Requires user approval.",
  inputSchema: {
    ref: REF_ARG,
    set: z
      .record(z.string(), z.unknown())
      .optional()
      .describe('Fields to set, merged into the record'),
    unset: z.array(z.string()).optional().describe('Fields to remove'),
    create: z
      .boolean()
      .optional()
      .describe(
        'Create a new record with this id. Without it, the record must exist. For a type ' +
          'stored one file per record, the id is the file name ("The Silver Gate"), and a ' +
          'folder prefix ("north/harbor") places it in a subfolder.'
      )
  },
  hubScope: 'write',
  gate: gateModel,
  handler: ({ ref, set = {}, unset = [], create = false }, ctx) =>
    run(async () => {
      const parsed = parseRef(ref)
      if (!parsed) return textResult(`"${ref}" isn't a record ref: use "<type>/<id>".`, true)
      const model = await openModel(ctx)
      const type = typeOf(model, parsed.typeId)
      if (!type.writable) {
        return textResult(
          `${type.id} is read-only: ${type.readOnlyReason ?? 'no writable source'}.`,
          true
        )
      }
      const recordRef: RecordRef = { ...parsed, spaceId: model.spaceId }
      const current = await model.service.get(recordRef)
      if (create && current) {
        return textResult(`${ref} already exists. Drop "create" to change it.`, true)
      }
      if (!create && !current) {
        return textResult(`No record ${ref}. Pass "create": true to add it.`, true)
      }
      const changes = fieldChanges(current?.data ?? null, set, unset)
      if (!create && changes.length === 0) {
        return textResult(`${ref} already holds these values; nothing to write.`)
      }

      const title = current?.title ?? parsed.recordId
      const gate = await gateOr(
        ctx,
        'kleron_model_write',
        { ref, title, typeLabel: type.label, create, changes },
        create
          ? `Agent wants to create ${type.label} record "${parsed.recordId}"`
          : `Agent wants to change ${changes.length === 1 ? '1 field' : `${changes.length} fields`} on ${type.label} "${title}"`
      )
      if ('error' in gate) return gate.error
      if (!gate.allowed) return declined(`write ${ref}`, gate.message)

      const result = await model.service.write({
        ref: recordRef,
        patch: set,
        ...(unset.length > 0 ? { unset } : {}),
        ...(create ? { create } : {})
      })
      if (!result.ok) {
        const lines = [result.error]
        for (const i of result.issues ?? []) lines.push(`- ${i.path || '(record)'}: ${i.message}`)
        return textResult(lines.join('\n'), true)
      }
      const newRef = formatRef(result.record.ref)
      if (!result.written)
        return textResult(`${newRef} already holds these values; nothing written.`)
      // A create's folder (`place/north/harbor`) only places the file; its id is the name.
      const renamed = newRef === ref ? '' : create ? ` (filed as ${ref})` : ` (renamed from ${ref})`
      return textResult(
        `${create ? 'Created' : 'Wrote'} ${newRef} · ${result.record.title}${renamed}` +
          (changes.length > 0 ? `: ${changes.map((c) => c.field).join(', ')}` : '')
      )
    })
})
