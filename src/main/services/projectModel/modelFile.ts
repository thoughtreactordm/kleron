/**
 * Parse and check `.kleron/model.json` (spec-widget-sdk-inspectors §7.1).
 * Pure: takes the file's text, returns the type declarations that passed and
 * one diagnostic per problem. A type with a fatal problem is left out, and its
 * problem goes in the file-level diagnostics.
 */
import path from 'path'
import { MODEL_TYPE_ID_PATTERN, type ModelSource } from '../../../shared/projectModel'

/** The sources `model.json` can declare: built-in types are never declared. */
export type DeclaredSource = Exclude<ModelSource, { kind: 'builtin' }>

export interface TypeDecl {
  id: string
  label: string
  source: DeclaredSource
  /** Project-root-relative; unset only for `sqlite`. */
  schemaPath?: string
  idField?: string
  titleField?: string
  relations: Record<string, string>
  /** Non-fatal problems (a relation to an unknown type, an ignored key). */
  diagnostics: string[]
}

export interface ParsedModelFile {
  types: TypeDecl[]
  diagnostics: string[]
}

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

class DeclError extends Error {}

/**
 * A project-root-relative path, normalized to `/` separators. Absolute paths
 * and `..` escapes are type errors (§7.1).
 */
function relPath(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new DeclError(`"${field}" must be a non-empty string`)
  }
  if (path.isAbsolute(value) || /^[a-zA-Z]:/.test(value)) {
    throw new DeclError(`"${field}" must be relative to the project root`)
  }
  const norm = path.posix.normalize(value.replace(/\\/g, '/')).replace(/\/$/, '')
  if (norm === '..' || norm.startsWith('../')) {
    throw new DeclError(`"${field}" leaves the project root`)
  }
  return norm === '.' ? '' : norm
}

function parseSource(raw: unknown): DeclaredSource {
  if (!isObj(raw)) throw new DeclError('"source" must be an object')
  switch (raw.kind) {
    case 'json-file': {
      const pointer = raw.pointer
      if (pointer !== undefined && (typeof pointer !== 'string' || !/^(\/|$)/.test(pointer))) {
        throw new DeclError('"source.pointer" must be a JSON Pointer such as "/items"')
      }
      return {
        kind: 'json-file',
        path: relPath(raw.path, 'source.path'),
        ...(pointer ? { pointer: pointer as string } : {})
      }
    }
    case 'json-dir': {
      if (raw.glob !== undefined && (typeof raw.glob !== 'string' || raw.glob.trim() === '')) {
        throw new DeclError('"source.glob" must be a non-empty string')
      }
      const glob = raw.glob as string | undefined
      if (glob !== undefined) relPath(glob, 'source.glob')
      return {
        kind: 'json-dir',
        path: relPath(raw.path, 'source.path'),
        ...(glob ? { glob } : {})
      }
    }
    case 'frontmatter':
      return { kind: 'frontmatter', glob: relPath(raw.glob, 'source.glob') }
    case 'sqlite': {
      if (typeof raw.table !== 'string' || raw.table.trim() === '') {
        throw new DeclError('"source.table" must be a non-empty string')
      }
      return { kind: 'sqlite', path: relPath(raw.path, 'source.path'), table: raw.table }
    }
    default:
      throw new DeclError(
        `"source.kind" must be one of json-file, json-dir, frontmatter, sqlite (got ${JSON.stringify(raw.kind)})`
      )
  }
}

function parseType(id: string, raw: unknown, typeIds: Set<string>): TypeDecl {
  if (!MODEL_TYPE_ID_PATTERN.test(id)) {
    throw new DeclError(
      'the id must be lowercase letters, digits and hyphens, starting with a letter'
    )
  }
  if (!isObj(raw)) throw new DeclError('the declaration must be an object')
  const diagnostics: string[] = []
  const source = parseSource(raw.source)

  let schemaPath: string | undefined
  if (source.kind === 'sqlite') {
    if (raw.schema !== undefined) {
      diagnostics.push('"schema" is ignored for a sqlite source: the table defines it')
    }
  } else {
    schemaPath = relPath(raw.schema, 'schema')
  }

  let idField: string | undefined
  if (source.kind === 'json-file') {
    if (typeof raw.id !== 'string' || raw.id.trim() === '') {
      throw new DeclError('a json-file type needs "id", the field that holds each record id')
    }
    idField = raw.id
  } else if (raw.id !== undefined) {
    diagnostics.push(`"id" is ignored for a ${source.kind} source: ids come from the source`)
  }

  if (raw.label !== undefined && typeof raw.label !== 'string') {
    throw new DeclError('"label" must be a string')
  }
  if (raw.title !== undefined && (typeof raw.title !== 'string' || raw.title === '')) {
    throw new DeclError('"title" must be a field name')
  }

  const relations: Record<string, string> = {}
  if (raw.relations !== undefined) {
    if (!isObj(raw.relations)) throw new DeclError('"relations" must be an object')
    for (const [field, target] of Object.entries(raw.relations)) {
      if (typeof target !== 'string' || !typeIds.has(target)) {
        diagnostics.push(
          `relation "${field}" points at ${JSON.stringify(target)}, which is not a declared type`
        )
        continue
      }
      relations[field] = target
    }
  }

  return {
    id,
    label: (raw.label as string | undefined)?.trim() || id,
    source,
    ...(schemaPath !== undefined ? { schemaPath } : {}),
    ...(idField !== undefined ? { idField } : {}),
    ...(raw.title !== undefined ? { titleField: raw.title as string } : {}),
    relations,
    diagnostics
  }
}

export function parseModelFile(text: string): ParsedModelFile {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return { types: [], diagnostics: [`model.json is not valid JSON: ${(err as Error).message}`] }
  }
  if (!isObj(raw)) return { types: [], diagnostics: ['model.json must hold an object'] }
  if (raw.version !== 1) {
    return {
      types: [],
      diagnostics: [`model.json "version" must be 1 (got ${JSON.stringify(raw.version)})`]
    }
  }
  if (!isObj(raw.types)) return { types: [], diagnostics: ['model.json "types" must be an object'] }

  const typeIds = new Set(Object.keys(raw.types))
  const types: TypeDecl[] = []
  const diagnostics: string[] = []
  for (const [id, decl] of Object.entries(raw.types)) {
    try {
      types.push(parseType(id, decl, typeIds))
    } catch (err) {
      if (!(err instanceof DeclError)) throw err
      diagnostics.push(`type "${id}": ${err.message}`)
    }
  }
  return { types, diagnostics }
}
