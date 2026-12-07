/**
 * The file-backed sources (spec-widget-sdk-inspectors §7.1, §7.2): `json-file`,
 * `json-dir` and `frontmatter`. Each reads its records with their ids and
 * writes one record back. Validation, signatures and change diffing live in
 * ProjectModelService; a source only knows its storage.
 */
import fs from 'fs/promises'
import path from 'path'
import yaml from 'js-yaml'
import { BODY_FIELD, type ModelSource } from '../../../shared/projectModel'
import {
  parse as parseFrontmatter,
  stringify as stringifyFrontmatter
} from '../../util/frontmatter'
import { atomicWriteFile } from '../../util/atomicWrite'
import { compileGlob, listGlob, MAX_SOURCE_FILES, type CompiledGlob } from './glob'

export interface RawRecord {
  id: string
  data: Record<string, unknown>
  /** Project-root-relative, `/` separators. */
  file: string
}

export interface ReadResult {
  records: RawRecord[]
  diagnostics: string[]
}

export interface FileSource {
  /** The project-relative folder the records live under, and whether subfolders count. */
  readonly watch: { dir: string; recursive: boolean }
  read(): Promise<ReadResult>
  /**
   * Write `next` as record `id`; `current` is the record as just read, or null
   * to create it. Returns the record's id after the write (a `json-file` id
   * field edit renames).
   */
  write(id: string, next: Record<string, unknown>, current: RawRecord | null): Promise<string>
}

/** A record id that is safe as a file name. */
const SAFE_ID = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/

export function assertFileId(id: string): void {
  if (!SAFE_ID.test(id) || id.includes('..')) {
    throw new Error(
      `"${id}" can't be a record id here: use letters, digits, ".", "_" and "-" (it becomes a file name)`
    )
  }
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

async function readText(root: string, rel: string): Promise<string | null> {
  try {
    return await fs.readFile(path.join(root, rel), 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

/** The indent a JSON file already uses, so a write doesn't reformat it. */
function detectIndent(text: string | null): string | number {
  const m = text?.match(/^[ \t]+(?=["{[\]}\d])/m)
  return m ? m[0] : 2
}

function toJson(value: unknown, like: string | null): string {
  return `${JSON.stringify(value, null, detectIndent(like))}\n`
}

const truncatedNote = (glob: string): string =>
  `"${glob}" matches more than ${MAX_SOURCE_FILES} files; only the first ${MAX_SOURCE_FILES} are read`

/**
 * Keep one record per id. Two files with the same basename are a type error
 * naming both; neither is served, since Kleron won't guess which is meant (§7.2).
 */
function dropDuplicateIds(records: RawRecord[], diagnostics: string[]): RawRecord[] {
  const byId = new Map<string, RawRecord[]>()
  for (const r of records) byId.set(r.id, [...(byId.get(r.id) ?? []), r])
  const out: RawRecord[] = []
  for (const [id, group] of byId) {
    if (group.length === 1) out.push(group[0])
    else diagnostics.push(`id "${id}" is used by ${group.map((r) => r.file).join(' and ')}`)
  }
  return out
}

// ── json-file ───────────────────────────────────────────────────────────────

function pointerTokens(pointer: string | undefined): string[] {
  if (!pointer) return []
  return pointer
    .split('/')
    .slice(1)
    .map((t) => t.replace(/~1/g, '/').replace(/~0/g, '~'))
}

function arrayAt(doc: unknown, tokens: string[]): unknown[] | null {
  let node = doc
  for (const t of tokens) {
    if (Array.isArray(node)) node = node[Number(t)]
    else if (isObj(node)) node = node[t]
    else return null
  }
  return Array.isArray(node) ? node : null
}

class JsonFileSource implements FileSource {
  readonly watch: { dir: string; recursive: boolean }
  private readonly tokens: string[]

  constructor(
    private readonly root: string,
    private readonly source: Extract<ModelSource, { kind: 'json-file' }>,
    private readonly idField: string
  ) {
    this.watch = { dir: path.posix.dirname(source.path).replace(/^\.$/, ''), recursive: false }
    this.tokens = pointerTokens(source.pointer)
  }

  private async load(): Promise<{ text: string | null; doc: unknown; items: unknown[] | null }> {
    const text = await readText(this.root, this.source.path)
    if (text === null) return { text, doc: undefined, items: null }
    const doc = JSON.parse(text)
    return { text, doc, items: arrayAt(doc, this.tokens) }
  }

  private idOf(item: unknown): string | null {
    if (!isObj(item)) return null
    const v = item[this.idField]
    if (typeof v === 'string' && v !== '') return v
    if (typeof v === 'number' && Number.isFinite(v)) return String(v)
    return null
  }

  async read(): Promise<ReadResult> {
    const diagnostics: string[] = []
    let loaded: Awaited<ReturnType<JsonFileSource['load']>>
    try {
      loaded = await this.load()
    } catch (err) {
      return {
        records: [],
        diagnostics: [`${this.source.path} is not valid JSON: ${(err as Error).message}`]
      }
    }
    if (loaded.text === null) {
      return { records: [], diagnostics: [`${this.source.path} not found`] }
    }
    if (!loaded.items) {
      return {
        records: [],
        diagnostics: [`${this.source.path}${this.source.pointer ?? ''} is not an array`]
      }
    }
    const records: RawRecord[] = []
    loaded.items.forEach((item, index) => {
      if (!isObj(item)) {
        diagnostics.push(`item ${index} is not an object`)
        return
      }
      const id = this.idOf(item)
      if (id === null) {
        diagnostics.push(`item ${index} has no "${this.idField}", so it has no record id`)
        return
      }
      records.push({ id, data: item, file: this.source.path })
    })
    // Duplicate ids make every copy invalid (§7.2).
    const counts = new Map<string, number>()
    for (const r of records) counts.set(r.id, (counts.get(r.id) ?? 0) + 1)
    for (const [id, n] of counts) {
      if (n > 1) diagnostics.push(`${n} items share the id "${id}"; none of them is served`)
    }
    return { records: records.filter((r) => counts.get(r.id) === 1), diagnostics }
  }

  async write(id: string, next: Obj, current: RawRecord | null): Promise<string> {
    const { text, doc, items } = await this.load()
    if (text !== null && !items) {
      throw new Error(`${this.source.path}${this.source.pointer ?? ''} is not an array`)
    }
    const nextId = this.idOf(next)
    if (nextId === null) throw new Error(`The record needs "${this.idField}", its id`)
    const list = items ?? []
    const index = current ? list.findIndex((item) => this.idOf(item) === id) : -1
    if (current && index === -1) throw new Error(`Record "${id}" is gone from ${this.source.path}`)
    if ((!current || nextId !== id) && list.some((item) => this.idOf(item) === nextId)) {
      throw new Error(`Another record already has the id "${nextId}"`)
    }
    if (index === -1) list.push(next)
    else list[index] = next
    const nextDoc = text === null && this.tokens.length === 0 ? list : doc
    if (nextDoc === undefined) throw new Error(`${this.source.path} not found`)
    await atomicWriteFile(path.join(this.root, this.source.path), toJson(nextDoc, text))
    return nextId
  }
}

// ── json-dir ────────────────────────────────────────────────────────────────

class JsonDirSource implements FileSource {
  readonly watch: { dir: string; recursive: boolean }
  private readonly glob: CompiledGlob
  private readonly pattern: string

  constructor(
    private readonly root: string,
    source: Extract<ModelSource, { kind: 'json-dir' }>
  ) {
    this.pattern = path.posix.join(source.path, source.glob ?? '*.json')
    this.glob = compileGlob(this.pattern)
    this.watch = { dir: this.glob.base, recursive: this.glob.recursive }
  }

  async read(): Promise<ReadResult> {
    const diagnostics: string[] = []
    const { files, truncated } = await listGlob(this.root, this.glob)
    if (truncated) diagnostics.push(truncatedNote(this.pattern))
    const records: RawRecord[] = []
    for (const file of files) {
      const text = await readText(this.root, file)
      if (text === null) continue // deleted between the listing and the read
      let data: unknown
      try {
        data = JSON.parse(text)
      } catch (err) {
        diagnostics.push(`${file} is not valid JSON: ${(err as Error).message}`)
        continue
      }
      if (!isObj(data)) {
        diagnostics.push(`${file} must hold one JSON object`)
        continue
      }
      records.push({ id: path.posix.basename(file).replace(/\.json$/i, ''), data, file })
    }
    return { records: dropDuplicateIds(records, diagnostics), diagnostics }
  }

  async write(id: string, next: Obj, current: RawRecord | null): Promise<string> {
    let file = current?.file
    if (!file) {
      assertFileId(id)
      file = path.posix.join(this.glob.base, `${id}.json`)
      if (!this.glob.matches(file)) {
        throw new Error(`${file} would fall outside "${this.pattern}"`)
      }
    }
    const before = await readText(this.root, file)
    if (!current && before !== null) throw new Error(`${file} already exists`)
    await atomicWriteFile(path.join(this.root, file), toJson(next, before))
    return id
  }
}

// ── frontmatter ─────────────────────────────────────────────────────────────

/**
 * Front matter loads and dumps with `CORE_SCHEMA`, so an unquoted date stays a
 * string and isn't requoted on write (§7.1). Flow lists come back as block
 * lists on first edit; that churn is accepted in v1.
 */
const FM_OPTS = { schema: yaml.CORE_SCHEMA }

class FrontmatterSource implements FileSource {
  readonly watch: { dir: string; recursive: boolean }
  private readonly glob: CompiledGlob

  constructor(
    private readonly root: string,
    private readonly source: Extract<ModelSource, { kind: 'frontmatter' }>
  ) {
    this.glob = compileGlob(source.glob)
    this.watch = { dir: this.glob.base, recursive: this.glob.recursive }
  }

  async read(): Promise<ReadResult> {
    const diagnostics: string[] = []
    const { files, truncated } = await listGlob(this.root, this.glob)
    if (truncated) diagnostics.push(truncatedNote(this.source.glob))
    const records: RawRecord[] = []
    for (const file of files) {
      const text = await readText(this.root, file)
      if (text === null) continue // deleted between the listing and the read
      let parsed: ReturnType<typeof parseFrontmatter>
      try {
        parsed = parseFrontmatter(text, FM_OPTS)
      } catch (err) {
        diagnostics.push(`${file} has invalid front matter: ${(err as Error).message}`)
        continue
      }
      // Ids are basenames even under `**`, so `home: saltmarsh` resolves (§7.2).
      const id = path.posix.basename(file, path.posix.extname(file))
      records.push({ id, data: { ...parsed.data, [BODY_FIELD]: parsed.content }, file })
    }
    return { records: dropDuplicateIds(records, diagnostics), diagnostics }
  }

  async write(id: string, next: Obj, current: RawRecord | null): Promise<string> {
    let file = current?.file
    if (!file) {
      assertFileId(id)
      file = path.posix.join(this.glob.base, `${id}.md`)
      if (!this.glob.matches(file)) {
        throw new Error(`${file} would fall outside "${this.source.glob}"`)
      }
      if ((await readText(this.root, file)) !== null) throw new Error(`${file} already exists`)
    }
    const { [BODY_FIELD]: rawBody, ...data } = next
    const body = typeof rawBody === 'string' ? rawBody : ''
    let text = stringifyFrontmatter(body, data, FM_OPTS)
    // stringify ends an empty body with a blank line; a body-less file has none.
    if (body === '') text = text.replace(/\n\n$/, '\n')
    await atomicWriteFile(path.join(this.root, file), text)
    return id
  }
}

export function createFileSource(
  root: string,
  source: Exclude<ModelSource, { kind: 'sqlite' | 'builtin' }>,
  idField: string | undefined
): FileSource {
  switch (source.kind) {
    case 'json-file':
      return new JsonFileSource(root, source, idField ?? 'id')
    case 'json-dir':
      return new JsonDirSource(root, source)
    case 'frontmatter':
      return new FrontmatterSource(root, source)
  }
}
