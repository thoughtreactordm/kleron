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

// A file-per-record id is a file name, so natural names (`The Silver Gate`,
// `Éowyn`) are fine. What's refused breaks a file name on some OS, hides the
// file or leaves the folder. `/` separates folders under the glob's base (§7.2).
// eslint-disable-next-line no-control-regex -- control characters are what it refuses
const BAD_NAME_CHARS = /[\\:*?"<>|\u0000-\u001f\u007f]/
const RESERVED_NAME = /^(con|prn|aux|nul|com\d|lpt\d)$/i
const MAX_NAME_LENGTH = 200

const badSegment = (seg: string): boolean =>
  seg === '' ||
  seg !== seg.trim() ||
  seg.startsWith('.') ||
  seg.endsWith('.') ||
  seg.length > MAX_NAME_LENGTH ||
  BAD_NAME_CHARS.test(seg) ||
  RESERVED_NAME.test(seg.split('.')[0])

export function assertFileId(id: string): void {
  if (id.split('/').some(badSegment)) {
    throw new Error(
      `"${id}" can't be a record id here: it becomes a file name, so it can't be empty, ` +
        `start or end with "." or a space, be a device name like CON, or use \\ : * ? " < > |`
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

/** `file` under `base`, without its extension: a folder-qualified id. */
function qualifiedId(base: string, file: string, stem: string): string {
  const rel = base ? file.slice(base.length + 1) : file
  const dir = path.posix.dirname(rel)
  return dir === '.' ? stem : `${dir}/${stem}`
}

/**
 * A file-per-record id is the file's stem (§7.2). Files that share a stem are
 * each served under their path below the glob's base instead (`north/harbor`,
 * `south/harbor`), with a diagnostic, since a bare `harbor` reference can't say
 * which is meant. Rename one and the other gets its plain id back.
 */
function assignFileIds(
  files: { file: string; data: Obj }[],
  base: string,
  stemOf: (file: string) => string,
  diagnostics: string[]
): RawRecord[] {
  const byStem = new Map<string, number>()
  for (const { file } of files) byStem.set(stemOf(file), (byStem.get(stemOf(file)) ?? 0) + 1)
  const records = files.map(({ file, data }) => {
    const stem = stemOf(file)
    return { id: byStem.get(stem)! > 1 ? qualifiedId(base, file, stem) : stem, data, file }
  })
  for (const [stem, n] of byStem) {
    if (n < 2) continue
    const ids = records.filter((r) => stemOf(r.file) === stem).map((r) => `"${r.id}"`)
    diagnostics.push(
      `"${stem}" names ${n} files, so each is served by its folder: ${ids.join(', ')}. ` +
        `A reference to "${stem}" resolves only once the names differ.`
    )
  }
  return dropDuplicateIds(records, diagnostics)
}

/**
 * The file a create writes for `id` (`name` or `folder/name` under the glob's
 * base). It refuses a name another file in the type already has: a duplicate
 * would turn that record's plain id into a folder-qualified one under its
 * references (§7.2).
 */
async function createTarget(
  root: string,
  glob: CompiledGlob,
  pattern: string,
  id: string,
  ext: string,
  stemOf: (file: string) => string
): Promise<string> {
  assertFileId(id)
  const file = path.posix.join(glob.base, `${id}${ext}`)
  if (!glob.matches(file)) throw new Error(`${file} would fall outside "${pattern}"`)
  const name = path.posix.basename(id)
  const { files } = await listGlob(root, glob)
  const clash = files.find((f) => stemOf(f) === name)
  if (clash === file || (await readText(root, file)) !== null) {
    throw new Error(`${file} already exists`)
  }
  if (clash) {
    throw new Error(
      `"${name}" is already the name of ${clash}. Records are referred to by file name, so pick another name.`
    )
  }
  return file
}

/** Safety net: keep one record per id, naming the files of any id still shared. */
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

const jsonStem = (file: string): string => path.posix.basename(file).replace(/\.json$/i, '')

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
    const loaded: { file: string; data: Obj }[] = []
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
      loaded.push({ file, data })
    }
    return { records: assignFileIds(loaded, this.glob.base, jsonStem, diagnostics), diagnostics }
  }

  async write(id: string, next: Obj, current: RawRecord | null): Promise<string> {
    const file =
      current?.file ??
      (await createTarget(this.root, this.glob, this.pattern, id, '.json', jsonStem))
    const before = current ? await readText(this.root, file) : null
    await atomicWriteFile(path.join(this.root, file), toJson(next, before))
    // A create's id is its file name; any folder in `id` only placed the file.
    return current ? id : path.posix.basename(id)
  }
}

// ── frontmatter ─────────────────────────────────────────────────────────────

/**
 * Front matter loads and dumps with `CORE_SCHEMA`, so an unquoted date stays a
 * string and isn't requoted on write (§7.1). Flow lists come back as block
 * lists on first edit; that churn is accepted in v1.
 */
const FM_OPTS = { schema: yaml.CORE_SCHEMA }

const mdStem = (file: string): string => path.posix.basename(file, path.posix.extname(file))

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
    const loaded: { file: string; data: Obj }[] = []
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
      loaded.push({ file, data: { ...parsed.data, [BODY_FIELD]: parsed.content } })
    }
    // Ids are basenames even under `**`, so `home: saltmarsh` resolves (§7.2).
    return { records: assignFileIds(loaded, this.glob.base, mdStem, diagnostics), diagnostics }
  }

  async write(id: string, next: Obj, current: RawRecord | null): Promise<string> {
    const file =
      current?.file ??
      (await createTarget(this.root, this.glob, this.source.glob, id, '.md', mdStem))
    const { [BODY_FIELD]: rawBody, ...data } = next
    const body = typeof rawBody === 'string' ? rawBody : ''
    let text = stringifyFrontmatter(body, data, FM_OPTS)
    // stringify ends an empty body with a blank line; a body-less file has none.
    if (body === '') text = text.replace(/\n\n$/, '\n')
    await atomicWriteFile(path.join(this.root, file), text)
    return current ? id : path.posix.basename(id)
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
