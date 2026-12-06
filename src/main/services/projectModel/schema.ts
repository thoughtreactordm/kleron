/**
 * Load a type's JSON Schema, bundle its external `$ref`s and compile the zod
 * validator main and the renderer share (spec-widget-sdk-inspectors §7.3).
 *
 * zod can't follow an external `$ref`, so each relative file ref inside the
 * project root is copied into `$defs/<name>` and the ref rewritten to point
 * there. Constructs zod can't convert (`if`/`then`/`else`, `not`,
 * `dependent*`) leave the type read-only with the reason, never unvalidated.
 */
import fs from 'fs/promises'
import path from 'path'
import { z } from 'zod'
import type { JSONSchema, ModelIssue } from '../../../shared/projectModel'
import { isWithinProjectRoot } from '../../util/pathConfinement'

export class SchemaError extends Error {}

export interface LoadedSchema {
  schema: JSONSchema
  /** Every schema file read, absolute: a change to any of them reloads the type. */
  files: string[]
}

export type Validator = z.ZodType

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

async function readSchemaFile(abs: string, shown: string): Promise<Obj> {
  let text: string
  try {
    text = await fs.readFile(abs, 'utf8')
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    throw new SchemaError(
      code === 'ENOENT' ? `schema ${shown} not found` : `schema ${shown} unreadable (${code})`
    )
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (err) {
    throw new SchemaError(`schema ${shown} is not valid JSON: ${(err as Error).message}`)
  }
  if (!isObj(parsed)) throw new SchemaError(`schema ${shown} must be a JSON object`)
  return parsed
}

/** A JSON Pointer's segments, unescaped. */
function pointerSegments(pointer: string): string[] {
  return pointer
    .split('/')
    .slice(1)
    .map((t) => decodeURIComponent(t).replace(/~1/g, '/').replace(/~0/g, '~'))
}

function resolvePointer(doc: unknown, pointer: string): unknown {
  let node = doc
  for (const seg of pointerSegments(pointer)) {
    if (Array.isArray(node)) node = node[Number(seg)]
    else if (isObj(node)) node = node[seg]
    else return undefined
  }
  return node
}

/** `common.schema.json` + `/$defs/money` → `money`; a whole file → `common`. */
function defName(abs: string, pointer: string): string {
  const last = pointerSegments(pointer).pop()
  const base = last ?? path.basename(abs).replace(/(\.schema)?\.json$/i, '')
  return base.replace(/[^A-Za-z0-9_-]/g, '_') || 'def'
}

/** zod reads refs only as `#/<defsKey>/<name>`, by the root's draft (§7.3). */
function defsKeyFor(schema: Obj): '$defs' | 'definitions' {
  const draft = schema.$schema
  return draft === undefined || draft === 'https://json-schema.org/draft/2020-12/schema'
    ? '$defs'
    : 'definitions'
}

/**
 * Load `relPath` under `root` and bundle every external ref it reaches.
 *
 * zod resolves only one-level refs (`#/$defs/<name>`), so each external target,
 * and each local ref inside an external file, becomes its own top-level def.
 * Refs local to the root schema are left as written.
 */
export async function loadSchema(root: string, relPath: string): Promise<LoadedSchema> {
  const rootAbs = path.resolve(root, relPath)
  const rootDoc = await readSchemaFile(rootAbs, relPath)
  const defsKey = defsKeyFor(rootDoc)
  // zod reads defs from `$defs`, else `definitions`: add to the one it reads.
  const container: '$defs' | 'definitions' = isObj(rootDoc.$defs)
    ? '$defs'
    : isObj(rootDoc.definitions)
      ? 'definitions'
      : defsKey
  const existing = isObj(rootDoc[container]) ? (rootDoc[container] as Obj) : {}
  const taken = new Set(Object.keys(existing))
  const docs = new Map<string, Obj>()
  const embedded = new Map<string, string>()
  const defs: Obj = {}

  const docAt = async (abs: string): Promise<Obj> => {
    const known = docs.get(abs)
    if (known) return known
    const doc = await readSchemaFile(abs, path.relative(root, abs).split(path.sep).join('/'))
    docs.set(abs, doc)
    return doc
  }

  const embed = async (abs: string, pointer: string): Promise<string> => {
    const key = `${abs}#${pointer}`
    const known = embedded.get(key)
    if (known) return known
    let name = defName(abs, pointer)
    for (let n = 2; taken.has(name); n++) name = `${defName(abs, pointer)}-${n}`
    taken.add(name)
    embedded.set(key, name)
    const target = resolvePointer(await docAt(abs), pointer)
    if (target === undefined) {
      throw new SchemaError(
        `$ref target ${path.relative(root, abs).split(path.sep).join('/')}#${pointer} not found`
      )
    }
    const node = isObj(target) ? { ...target } : target
    if (isObj(node)) {
      delete node.$schema
      delete node.$defs
      delete node.definitions
    }
    defs[name] = await rewrite(node, abs)
    return name
  }

  /** `file` is the schema the node came from; refs local to an external file are embedded too. */
  const rewrite = async (node: unknown, file: string): Promise<unknown> => {
    if (Array.isArray(node)) return Promise.all(node.map((n) => rewrite(n, file)))
    if (!isObj(node)) return node
    const out: Obj = {}
    for (const [key, value] of Object.entries(node)) {
      // `$id` would rebase ref resolution; every ref is local after bundling.
      if (key === '$id') continue
      if (key === '$ref' && typeof value === 'string') {
        out.$ref = await rewriteRef(value, file)
        continue
      }
      out[key] = await rewrite(value, file)
    }
    return out
  }

  const rewriteRef = async (ref: string, file: string): Promise<string> => {
    if (ref.startsWith('#') && file === rootAbs) return ref
    if (/^[a-z][a-z0-9+.-]*:/i.test(ref)) {
      throw new SchemaError(`remote $ref "${ref}" is not supported; keep schemas in the project`)
    }
    const hash = ref.indexOf('#')
    const target = hash === -1 ? ref : ref.slice(0, hash)
    const pointer = hash === -1 ? '' : ref.slice(hash + 1)
    const abs = target === '' ? file : path.resolve(path.dirname(file), target)
    if (!isWithinProjectRoot(root, abs)) {
      throw new SchemaError(`$ref "${ref}" leaves the project root`)
    }
    if (abs === rootAbs) return `#${pointer}`
    return `#/${defsKey}/${await embed(abs, pointer)}`
  }

  const schema = (await rewrite(rootDoc, rootAbs)) as Obj
  if (Object.keys(defs).length > 0) {
    schema[container] = { ...(isObj(schema[container]) ? (schema[container] as Obj) : {}), ...defs }
  }
  return { schema, files: [rootAbs, ...docs.keys()] }
}

/**
 * The zod validator for a bundled schema, or the reason there is none (a
 * construct zod can't convert, §7.3).
 */
export function compileSchema(
  schema: JSONSchema
): { validator: Validator; error?: undefined } | { validator: null; error: string } {
  try {
    return { validator: z.fromJSONSchema(schema as Parameters<typeof z.fromJSONSchema>[0]) }
  } catch (err) {
    return { validator: null, error: (err as Error).message }
  }
}

/** Schema issues for `data`, with dotted paths that match `UFormField` names. */
export function validateRecord(validator: Validator, data: unknown): ModelIssue[] {
  const result = validator.safeParse(data)
  if (result.success) return []
  return result.error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message
  }))
}
