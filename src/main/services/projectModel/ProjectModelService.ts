/**
 * ProjectModelService — the "project engine" for one PM root (WS3-15,
 * spec-widget-sdk-inspectors §4.1 and §7). Loads `.kleron/model.json`, reads
 * and writes records through the source adapters, and turns file and SQLite
 * changes into `ModelChange`s.
 *
 * Electron-free on purpose: the registry (`registry.ts`) wires it to the live
 * spaces, the fs:changed tap, better-sqlite3 and the window broadcast, so this
 * class runs under vitest against the fixtures.
 *
 * Declarative sources only (W9): nothing here imports or evaluates project code.
 */
import fs from 'fs/promises'
import path from 'path'
import { KLERON_DIR } from '../../../shared/kanban'
import {
  BODY_FIELD,
  MODEL_FILE,
  type BuiltinModelSource,
  type ModelChange,
  type ModelPage,
  type ModelQuery,
  type ModelRecord,
  type ModelState,
  type ModelType,
  type ModelWriteRequest,
  type ModelWriteResult,
  type RecordRef
} from '../../../shared/projectModel'
import type { SpaceId } from '../../../shared/spaces'
import { builtinTypes, type BuiltinReaders, type BuiltinType } from './builtins'
import { createFileSource, type FileSource, type RawRecord } from './fileSources'
import { parseModelFile, type TypeDecl } from './modelFile'
import { queryInMemory, recordTitle, stableStringify, type SourceRecord } from './query'
import { compileSchema, loadSchema, SchemaError, validateRecord, type Validator } from './schema'
import { ModelBusyError, SqliteSource, type SqliteOpener } from './sqliteSource'

/** How often a subscribed SQLite type checks `PRAGMA data_version` (§7.4). */
export const SQLITE_POLL_MS = 2000

export interface ProjectModelDeps {
  openSqlite: SqliteOpener
  /** Push a change batch; the registry tags it with the spaces and broadcasts it. */
  emit(event: { changes: ModelChange[]; typesChanged: boolean }): void
  /** Whether `absPath` is gitignored, so fs:changed never reports it (§7.5). */
  isIgnored?(absPath: string): boolean
  /**
   * Watch one folder for a gitignored source while it has a subscriber (§7.5).
   * Returns the stop function.
   */
  watchDir?(absDir: string, recursive: boolean, onChange: () => void): () => void
  /** Logs a problem the user can't act on from here (a failing poll). */
  warn?(msg: string, data?: Record<string, unknown>): void
  /** Reads the root's cards and docs for the built-in types (§7.6 Q4). Without it, none load. */
  builtins?: BuiltinReaders
}

interface CachedRecord extends SourceRecord {
  file: string
}

interface TypeEntry {
  /** The `model.json` declaration; unset for a built-in type. */
  decl?: TypeDecl
  type: ModelType
  /** The declaration's and the load's diagnostics; a scan adds its own on top. */
  baseDiagnostics: string[]
  validator: Validator | null
  file?: FileSource
  sqlite?: SqliteSource
  builtin?: BuiltinType
  /** File sources only: gitignored, so fs:changed never covers it. */
  gitignored: boolean
  /** The last scan, kept while fs events can keep it fresh. */
  cache: Map<string, CachedRecord> | null
  stopWatch?: () => void
  pollFailing?: boolean
}

interface Loaded {
  declared: boolean
  modelText: string | null
  diagnostics: string[]
  types: Map<string, TypeEntry>
  /** Absolute schema files → their text when loaded, to tell a real edit from a touch. */
  schemaTexts: Map<string, string>
}

/** A record as its schema sees it: the front-matter body sits outside the schema (§7.1). */
function withoutBody(data: Record<string, unknown>): Record<string, unknown> {
  if (!(BODY_FIELD in data)) return data
  const rest = { ...data }
  delete rest[BODY_FIELD]
  return rest
}

/** `current` → `next`, as upserts, deletes and signature-paired renames (§7.2). */
export function diffRecords(
  typeId: string,
  prev: Map<string, SourceRecord>,
  next: Map<string, SourceRecord>,
  knownRenames: { from: string; to: string }[] = []
): ModelChange[] {
  const deleted = [...prev.keys()].filter((id) => !next.has(id))
  const added = [...next.keys()].filter((id) => !prev.has(id))
  const changed = [...next.keys()].filter(
    (id) => prev.has(id) && prev.get(id)!.signature !== next.get(id)!.signature
  )
  const renames = knownRenames.filter((r) => deleted.includes(r.from) && added.includes(r.to))
  const pairedFrom = new Set(renames.map((r) => r.from))
  const pairedTo = new Set(renames.map((r) => r.to))
  for (const from of deleted) {
    if (pairedFrom.has(from)) continue
    const sig = prev.get(from)!.signature
    const to = added.find((id) => !pairedTo.has(id) && next.get(id)!.signature === sig)
    if (to) {
      renames.push({ from, to })
      pairedFrom.add(from)
      pairedTo.add(to)
    }
  }
  const upserts = [...added.filter((id) => !pairedTo.has(id)), ...changed]
  const deletes = deleted.filter((id) => !pairedFrom.has(id))
  const changes: ModelChange[] = []
  if (upserts.length > 0 || renames.length > 0) {
    changes.push({
      typeId,
      recordIds: upserts,
      kind: 'upsert',
      ...(renames.length > 0 ? { renames } : {})
    })
  }
  if (deletes.length > 0) changes.push({ typeId, recordIds: deletes, kind: 'delete' })
  return changes
}

export class ProjectModelService {
  private loaded: Loaded | null = null
  private loading: Promise<Loaded> | null = null
  private readonly subscriptions = new Map<string, number>()
  private pollTimer: ReturnType<typeof setInterval> | null = null
  /** Serializes writes and change handling so a read-modify-write never interleaves. */
  private chain: Promise<unknown> = Promise.resolve()
  private disposed = false

  constructor(
    readonly root: string,
    private readonly deps: ProjectModelDeps
  ) {}

  private get modelPath(): string {
    return path.join(this.root, KLERON_DIR, MODEL_FILE)
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn)
    this.chain = run.catch(() => {
      // the caller gets this failure from `run`; the chain only orders work
    })
    return run
  }

  // ── Loading ───────────────────────────────────────────────────────────────

  private async ensureLoaded(): Promise<Loaded> {
    if (this.loaded) return this.loaded
    this.loading ??= this.build().then((l) => {
      this.loaded = l
      this.loading = null
      this.restartSubscriptions()
      return l
    })
    return this.loading
  }

  /** The declared types, then the built-in ones every project has. */
  private async build(): Promise<Loaded> {
    const loaded = await this.buildDeclared()
    const readers = this.deps.builtins
    if (readers) {
      for (const builtin of builtinTypes()) {
        loaded.types.set(builtin.type.id, {
          type: builtin.type,
          baseDiagnostics: [],
          validator: null,
          builtin,
          gitignored: false,
          cache: null
        })
      }
    }
    return loaded
  }

  private async buildDeclared(): Promise<Loaded> {
    const empty = (modelText: string | null, diagnostics: string[]): Loaded => ({
      declared: modelText !== null,
      modelText,
      diagnostics,
      types: new Map(),
      schemaTexts: new Map()
    })
    let modelText: string
    try {
      modelText = await fs.readFile(this.modelPath, 'utf8')
    } catch (err) {
      // No model.json means no model (§4.1): Kleron never guesses at types.
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return empty(null, [])
      return empty('', [`model.json unreadable: ${(err as Error).message}`])
    }
    const parsed = parseModelFile(modelText)
    const loaded = empty(modelText, parsed.diagnostics)
    for (const decl of parsed.types) {
      try {
        loaded.types.set(decl.id, await this.buildType(decl, loaded.schemaTexts))
      } catch (err) {
        if (!(err instanceof SchemaError)) throw err
        loaded.diagnostics.push(`type "${decl.id}": ${err.message}`)
      }
    }
    return loaded
  }

  private async buildType(decl: TypeDecl, schemaTexts: Map<string, string>): Promise<TypeEntry> {
    const base: ModelType = {
      id: decl.id,
      label: decl.label,
      ...(decl.titleField ? { titleField: decl.titleField } : {}),
      schema: { type: 'object' },
      source: decl.source,
      writable: false,
      ...(decl.idField ? { idField: decl.idField } : {}),
      idStable: true,
      relations: decl.relations,
      diagnostics: [...decl.diagnostics]
    }
    if (decl.source.kind === 'sqlite') {
      const sqlite = new SqliteSource(
        this.root,
        decl.source.path,
        decl.source.table,
        this.deps.openSqlite
      )
      // SQLite writes wait for a migration story (§6 Q3).
      base.readOnlyReason = 'SQLite types are read-only in v1'
      return {
        decl,
        type: base,
        baseDiagnostics: [...base.diagnostics],
        validator: null,
        sqlite,
        gitignored: false,
        cache: null
      }
    }

    const { schema, files } = await loadSchema(this.root, decl.schemaPath!)
    for (const f of files) schemaTexts.set(f, await fs.readFile(f, 'utf8'))
    base.schema = schema
    const compiled = compileSchema(schema)
    if (compiled.validator) {
      base.writable = true
    } else {
      // Loaded read-only, never unvalidated (§7.3).
      base.readOnlyReason = `the schema uses a construct Kleron can't validate yet: ${compiled.error}`
      base.diagnostics.push(base.readOnlyReason)
    }
    const file = createFileSource(this.root, decl.source, decl.idField)
    const watchAbs =
      decl.source.kind === 'json-file'
        ? path.join(this.root, decl.source.path)
        : path.join(this.root, file.watch.dir)
    const gitignored = this.deps.isIgnored?.(watchAbs) ?? false
    if (gitignored) {
      base.diagnostics.push(
        `${path.relative(this.root, watchAbs).split(path.sep).join('/')} is gitignored, so changes are only picked up while the type is open`
      )
    }
    return {
      decl,
      type: base,
      baseDiagnostics: [...base.diagnostics],
      validator: compiled.validator,
      file,
      gitignored,
      cache: null
    }
  }

  /** The SQLite schema is read on first use, which is when the connection opens (§7.4). */
  private describeSqlite(entry: TypeEntry): void {
    if (!entry.sqlite) return
    try {
      const shape = entry.sqlite.describe()
      entry.type.schema = shape.schema
      entry.type.idStable = entry.sqlite.idStable()
      entry.type.diagnostics = [...entry.baseDiagnostics]
    } catch (err) {
      if (err instanceof ModelBusyError) throw err
      entry.type.diagnostics = [...entry.baseDiagnostics, (err as Error).message]
    }
  }

  private async entryFor(typeId: string): Promise<TypeEntry> {
    const loaded = await this.ensureLoaded()
    const entry = loaded.types.get(typeId)
    if (!entry) {
      throw new Error(
        loaded.declared
          ? `No model type "${typeId}" in .kleron/model.json`
          : 'This project has no .kleron/model.json, so it declares no model types'
      )
    }
    return entry
  }

  // ── Reads ─────────────────────────────────────────────────────────────────

  async state(): Promise<ModelState> {
    const loaded = await this.ensureLoaded()
    const types: ModelType[] = []
    for (const entry of loaded.types.values()) {
      this.describeSqlite(entry)
      types.push(entry.type)
    }
    return { declared: loaded.declared, types, diagnostics: loaded.diagnostics }
  }

  /** Scan a file source or built-in into records with signatures and schema issues. */
  private async scan(entry: TypeEntry): Promise<Map<string, CachedRecord>> {
    const { records, diagnostics } = entry.builtin
      ? { records: await entry.builtin.read(this.deps.builtins!), diagnostics: [] }
      : await entry.file!.read()
    entry.type.diagnostics = [...entry.baseDiagnostics, ...diagnostics]
    const map = new Map<string, CachedRecord>()
    for (const raw of records) map.set(raw.id, this.toCached(entry, raw))
    return map
  }

  private toCached(entry: TypeEntry, raw: RawRecord): CachedRecord {
    const issues = entry.validator ? validateRecord(entry.validator, withoutBody(raw.data)) : []
    return {
      id: raw.id,
      data: raw.data,
      signature: stableStringify(raw.data),
      file: raw.file,
      ...(issues.length > 0 ? { issues } : {})
    }
  }

  /** A file type's records: the cache when events keep it fresh, else a scan. */
  private async records(entry: TypeEntry): Promise<Map<string, CachedRecord>> {
    if (entry.cache) return entry.cache
    const map = await this.scan(entry)
    if (this.cacheable(entry)) entry.cache = map
    return map
  }

  private cacheable(entry: TypeEntry): boolean {
    return !entry.gitignored || (this.subscriptions.get(entry.type.id) ?? 0) > 0
  }

  private toModelRecord(entry: TypeEntry, r: SourceRecord, spaceId: SpaceId): ModelRecord {
    return {
      ref: { typeId: entry.type.id, recordId: r.id, spaceId },
      title: recordTitle(r.data, r.id, entry.type.titleField),
      data: r.data,
      ...(r.issues && r.issues.length > 0 ? { issues: r.issues } : {})
    }
  }

  async query(q: ModelQuery, spaceId: SpaceId): Promise<ModelPage> {
    const entry = await this.entryFor(q.typeId)
    if (entry.sqlite) {
      this.describeSqlite(entry)
      const page = entry.sqlite.query(q)
      return { ...page, records: page.records.map((r) => this.toModelRecord(entry, r, spaceId)) }
    }
    const page = queryInMemory([...(await this.records(entry)).values()], q)
    return { ...page, records: page.records.map((r) => this.toModelRecord(entry, r, spaceId)) }
  }

  async get(ref: RecordRef): Promise<ModelRecord | null> {
    const entry = await this.entryFor(ref.typeId)
    const record = entry.sqlite
      ? entry.sqlite.get(ref.recordId)
      : ((await this.records(entry)).get(ref.recordId) ?? null)
    return record ? this.toModelRecord(entry, record, ref.spaceId) : null
  }

  // ── Writes ────────────────────────────────────────────────────────────────

  write(req: ModelWriteRequest): Promise<ModelWriteResult> {
    return this.serial(() => this.writeNow(req))
  }

  private async writeNow(req: ModelWriteRequest): Promise<ModelWriteResult> {
    const { ref } = req
    let entry: TypeEntry
    try {
      entry = await this.entryFor(ref.typeId)
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
    if (!entry.file || !entry.decl || !entry.type.writable) {
      return {
        ok: false,
        error: `"${entry.type.label}" is read-only: ${entry.type.readOnlyReason ?? 'no writable source'}`
      }
    }
    const isFrontmatter = entry.decl.source.kind === 'frontmatter'
    if (!isFrontmatter && BODY_FIELD in req.patch) {
      return { ok: false, error: `${BODY_FIELD} is only for front-matter types` }
    }
    if (isFrontmatter && BODY_FIELD in req.patch && typeof req.patch[BODY_FIELD] !== 'string') {
      return { ok: false, error: `${BODY_FIELD} must be a string` }
    }

    try {
      // A fresh scan, not the cache: the write must see what is on disk now.
      const before = await this.scan(entry)
      const current = before.get(ref.recordId) ?? null
      if (req.create && current) {
        return { ok: false, error: `"${ref.recordId}" already exists in ${entry.type.label}` }
      }
      if (!req.create && !current) {
        return { ok: false, error: `No ${entry.type.label} record "${ref.recordId}"` }
      }

      const next: Record<string, unknown> = { ...(current?.data ?? {}), ...req.patch }
      for (const key of req.unset ?? []) delete next[key]
      const idField = entry.decl.idField
      if (idField && req.create && next[idField] === undefined) next[idField] = ref.recordId

      // Validate the merged record, then write it as given: zod's output would
      // add schema defaults to the file (§7.1).
      const issues = validateRecord(entry.validator!, withoutBody(next))
      if (issues.length > 0) {
        return {
          ok: false,
          error: `The record doesn't match the ${entry.type.label} schema`,
          issues
        }
      }

      // Idempotent: an unchanged record is not rewritten (content signature).
      if (current && stableStringify(next) === current.signature) {
        return {
          ok: true,
          written: false,
          record: this.toModelRecord(entry, current, ref.spaceId)
        }
      }

      const newId = await entry.file.write(ref.recordId, next, current)
      const after = await this.scan(entry)
      if (this.cacheable(entry)) entry.cache = after
      const renames = newId !== ref.recordId ? [{ from: ref.recordId, to: newId }] : []
      const changes = diffRecords(entry.type.id, before, after, renames)
      if (changes.length > 0) this.deps.emit({ changes, typesChanged: false })
      const written = after.get(newId)
      if (!written) {
        return { ok: false, error: `Wrote "${newId}", but it doesn't read back as a record` }
      }
      return { ok: true, written: true, record: this.toModelRecord(entry, written, ref.spaceId) }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  }

  // ── Change events ─────────────────────────────────────────────────────────

  /**
   * Map an `fs:changed` batch (directories, not files, §7.5) to model changes.
   * `.kleron/` or a schema folder reloads the declaration; a source folder
   * rescans the types under it and diffs their signatures.
   */
  handleFsChanged(absDirs: string[]): Promise<void> {
    return this.serial(() => this.applyFsChanged(absDirs))
  }

  private async applyFsChanged(absDirs: string[]): Promise<void> {
    if (this.disposed || !this.loaded) return // nothing read yet, so nothing is stale
    const dirs = new Set(absDirs.map((d) => path.resolve(d)))
    const kleronDir = path.join(this.root, KLERON_DIR)
    const schemaDirs = new Set([...this.loaded.schemaTexts.keys()].map((f) => path.dirname(f)))
    if (dirs.has(kleronDir) || [...schemaDirs].some((d) => dirs.has(d))) {
      if (await this.declarationChanged()) {
        await this.reload()
        return
      }
    }
    const changes: ModelChange[] = []
    for (const entry of this.loaded.types.values()) {
      if (!entry.file || !entry.cache || entry.gitignored) continue
      const watchAbs = path.join(this.root, entry.file.watch.dir)
      const hit = [...dirs].some(
        (d) => d === watchAbs || (entry.file!.watch.recursive && d.startsWith(watchAbs + path.sep))
      )
      if (hit) changes.push(...(await this.rescan(entry)))
    }
    if (changes.length > 0) this.deps.emit({ changes, typesChanged: false })
  }

  /**
   * The root's board or wiki changed (its `kanban:changed` / `wiki:changed`).
   * Like a file source, a built-in type is re-read only once something read it.
   */
  handleBuiltinChanged(of: BuiltinModelSource): Promise<void> {
    return this.serial(async () => {
      if (this.disposed || !this.loaded) return
      const changes: ModelChange[] = []
      for (const entry of this.loaded.types.values()) {
        const source = entry.type.source
        if (!entry.builtin || !entry.cache || source.kind !== 'builtin' || source.of !== of) {
          continue
        }
        changes.push(...(await this.rescan(entry)))
      }
      if (changes.length > 0) this.deps.emit({ changes, typesChanged: false })
    })
  }

  private async rescan(entry: TypeEntry): Promise<ModelChange[]> {
    const prev = entry.cache ?? new Map()
    const next = await this.scan(entry)
    entry.cache = next
    return diffRecords(entry.type.id, prev, next)
  }

  private async declarationChanged(): Promise<boolean> {
    const loaded = this.loaded!
    const readOrNull = (p: string): Promise<string | null> =>
      fs.readFile(p, 'utf8').catch(() => null)
    if ((await readOrNull(this.modelPath)) !== loaded.modelText) return true
    for (const [file, text] of loaded.schemaTexts) {
      if ((await readOrNull(file)) !== text) return true
    }
    return false
  }

  /** Rebuild every type; carry caches over so subscribers still get record diffs. */
  private async reload(): Promise<void> {
    const old = this.loaded!
    this.stopAll(old)
    const next = await this.build()
    this.loaded = next
    const changes: ModelChange[] = []
    for (const [id, entry] of next.types) {
      const prev = old.types.get(id)
      if (!(entry.file || entry.builtin) || !prev?.cache || !this.cacheable(entry)) continue
      entry.cache = prev.cache
      changes.push(...(await this.rescan(entry)))
    }
    this.restartSubscriptions()
    this.deps.emit({ changes, typesChanged: true })
  }

  // ── Subscriptions ─────────────────────────────────────────────────────────

  /**
   * An open inspector or widget wants change events for `typeId`. Seeds the
   * cache so fs events can be diffed, polls SQLite (§7.4) and watches a
   * gitignored source directly (§7.5) until the last unsubscribe.
   */
  async subscribe(typeId: string): Promise<void> {
    const count = this.subscriptions.get(typeId) ?? 0
    this.subscriptions.set(typeId, count + 1)
    if (count > 0) return
    const entry = (await this.ensureLoaded()).types.get(typeId)
    if (entry) await this.startSubscription(entry)
  }

  unsubscribe(typeId: string): void {
    const count = this.subscriptions.get(typeId) ?? 0
    if (count > 1) {
      this.subscriptions.set(typeId, count - 1)
      return
    }
    this.subscriptions.delete(typeId)
    const entry = this.loaded?.types.get(typeId)
    if (entry) this.stopSubscription(entry)
    this.syncPollTimer()
  }

  private async startSubscription(entry: TypeEntry): Promise<void> {
    if (entry.sqlite) {
      this.describeSqlite(entry)
      this.pollEntry(entry) // baseline
      this.syncPollTimer()
      return
    }
    if (!entry.cache) entry.cache = await this.scan(entry)
    if (entry.gitignored && this.deps.watchDir && !entry.stopWatch) {
      const dir = path.join(this.root, entry.file!.watch.dir)
      entry.stopWatch = this.deps.watchDir(dir, entry.file!.watch.recursive, () => {
        void this.serial(async () => {
          if (this.disposed || !entry.cache) return
          const changes = await this.rescan(entry)
          if (changes.length > 0) this.deps.emit({ changes, typesChanged: false })
        }).catch((err) =>
          this.deps.warn?.('rescan of a watched source failed', { err: String(err) })
        )
      })
    }
  }

  private stopSubscription(entry: TypeEntry): void {
    entry.stopWatch?.()
    entry.stopWatch = undefined
    if (entry.gitignored) entry.cache = null
  }

  private restartSubscriptions(): void {
    if (!this.loaded) return
    for (const typeId of this.subscriptions.keys()) {
      const entry = this.loaded.types.get(typeId)
      if (entry) {
        void this.startSubscription(entry).catch((err) =>
          this.deps.warn?.('model subscription failed to start', { typeId, err: String(err) })
        )
      }
    }
    this.syncPollTimer()
  }

  private subscribedSqlite(): TypeEntry[] {
    if (!this.loaded) return []
    return [...this.subscriptions.keys()]
      .map((id) => this.loaded!.types.get(id))
      .filter((e): e is TypeEntry => !!e?.sqlite)
  }

  private syncPollTimer(): void {
    const want = !this.disposed && this.subscribedSqlite().length > 0
    if (want && !this.pollTimer) {
      this.pollTimer = setInterval(() => this.pollSqlite(), SQLITE_POLL_MS)
      this.pollTimer.unref?.()
    } else if (!want && this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
  }

  private pollEntry(entry: TypeEntry): { data: boolean; schema: boolean } {
    try {
      const result = entry.sqlite!.poll()
      entry.pollFailing = false
      return result
    } catch (err) {
      // Busy is transient: the next tick tries again (§7.4).
      if (!(err instanceof ModelBusyError) && !entry.pollFailing) {
        entry.pollFailing = true
        this.deps.warn?.('SQLite poll failed', { typeId: entry.type.id, err: String(err) })
      }
      return { data: false, schema: false }
    }
  }

  /** One poll tick over every subscribed SQLite type. Public for tests. */
  pollSqlite(): void {
    const changes: ModelChange[] = []
    let typesChanged = false
    for (const entry of this.subscribedSqlite()) {
      const { data, schema } = this.pollEntry(entry)
      if (schema) {
        typesChanged = true
        this.describeSqlite(entry)
      }
      // No row diffing in v1: an empty upsert means "re-read the visible page".
      if (data || schema) changes.push({ typeId: entry.type.id, recordIds: [], kind: 'upsert' })
    }
    if (changes.length > 0 || typesChanged) this.deps.emit({ changes, typesChanged })
  }

  // ── Teardown ──────────────────────────────────────────────────────────────

  private stopAll(loaded: Loaded): void {
    for (const entry of loaded.types.values()) {
      entry.stopWatch?.()
      entry.stopWatch = undefined
      entry.sqlite?.close()
    }
  }

  /** The space closed: stop polling and watching, close SQLite connections. */
  dispose(): void {
    this.disposed = true
    if (this.loaded) this.stopAll(this.loaded)
    this.loaded = null
    this.subscriptions.clear()
    this.syncPollTimer()
  }
}
