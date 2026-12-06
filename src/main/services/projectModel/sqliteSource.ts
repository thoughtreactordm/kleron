/**
 * The read-only SQLite source (spec-widget-sdk-inspectors §7.4). The schema is
 * derived from `table_xinfo`, queries are pushed down to SQL with a hard row
 * cap, and changes are polled with `PRAGMA data_version` while a subscriber
 * exists. Writes are rejected in v1 (§6 Q3).
 *
 * The connection comes from an injected opener: production opens
 * better-sqlite3 (built for Electron's ABI), tests open `node:sqlite`. Both
 * expose the `prepare().all/get` subset below.
 */
import path from 'path'
import type { JSONSchema, ModelQuery } from '../../../shared/projectModel'
import { decodeCursor, encodeCursor, pageSize, type SourceRecord } from './query'

export interface SqliteStatement {
  all(...params: unknown[]): unknown[]
  get(...params: unknown[]): unknown
}

export interface SqliteConnection {
  prepare(sql: string): SqliteStatement
  close(): void
}

/** Opens `absPath` read-only, failing when the file doesn't exist. */
export type SqliteOpener = (absPath: string) => SqliteConnection

/** Another process holds the write lock: transient, worth a retry (§7.4). */
export class ModelBusyError extends Error {
  constructor() {
    super('The database is busy: another process is writing to it. Try again in a moment.')
  }
}

interface Column {
  name: string
  type: string
  notnull: boolean
  /** 1-based position in the primary key; 0 when not part of it. */
  pk: number
}

interface TableShape {
  columns: Column[]
  /** The id columns in key order; `[]` means the implicit rowid. */
  keyColumns: string[]
  schema: JSONSchema
}

const ROWID = '__kleron_rowid'

const quoteId = (name: string): string => `"${name.replace(/"/g, '""')}"`

/** SQLite's column-affinity rules, mapped to JSON Schema types (§7.4). */
function jsonType(declared: string): 'integer' | 'number' | 'string' | null {
  const t = declared.toUpperCase()
  if (t.includes('INT')) return 'integer'
  if (t.includes('CHAR') || t.includes('CLOB') || t.includes('TEXT')) return 'string'
  if (t.includes('BLOB') || t === '') return null
  return 'number'
}

/** `CHECK (col IN ('a', 'b'))` → `{ col: ['a', 'b'] }`. Anything fancier is ignored. */
function checkEnums(createSql: string): Map<string, unknown[]> {
  const enums = new Map<string, unknown[]>()
  const re = /CHECK\s*\(\s*["`[]?(\w+)["`\]]?\s+IN\s*\(([^)]*)\)\s*\)/gi
  for (const m of createSql.matchAll(re)) {
    const values = m[2].split(',').map((raw) => {
      const v = raw.trim()
      const quoted = v.match(/^'(.*)'$/s)
      return quoted ? quoted[1].replace(/''/g, "'") : Number(v)
    })
    if (values.every((v) => typeof v === 'string' || Number.isFinite(v))) enums.set(m[1], values)
  }
  return enums
}

function isBusy(err: unknown): boolean {
  const e = err as { code?: string; errcode?: number; message?: string }
  return (
    e?.code === 'SQLITE_BUSY' ||
    e?.errcode === 5 ||
    /database is locked|SQLITE_BUSY/i.test(String(e?.message ?? ''))
  )
}

export class SqliteSource {
  private conn: SqliteConnection | null = null
  private shape: TableShape | null = null
  private lastDataVersion: unknown = undefined
  private lastSchemaVersion: unknown = undefined

  constructor(
    private readonly root: string,
    private readonly dbPath: string,
    private readonly table: string,
    private readonly opener: SqliteOpener
  ) {}

  private db(): SqliteConnection {
    if (!this.conn) {
      const abs = path.join(this.root, this.dbPath)
      try {
        this.conn = this.opener(abs)
      } catch (err) {
        throw new Error(`Can't open ${this.dbPath} read-only: ${(err as Error).message}`)
      }
    }
    return this.conn
  }

  private run<T>(fn: (db: SqliteConnection) => T): T {
    try {
      return fn(this.db())
    } catch (err) {
      if (isBusy(err)) throw new ModelBusyError()
      throw err
    }
  }

  /** The table's columns, key and derived JSON Schema; cached until {@link reset}. */
  describe(): TableShape {
    if (this.shape) return this.shape
    return this.run((db) => {
      const info = db.prepare(`PRAGMA table_xinfo(${quoteId(this.table)})`).all() as {
        name: string
        type: string
        notnull: number
        pk: number
        hidden: number
      }[]
      // hidden = 1 is a virtual table's hidden column; generated columns are real.
      const columns: Column[] = info
        .filter((c) => c.hidden !== 1)
        .map((c) => ({ name: c.name, type: c.type, notnull: c.notnull === 1, pk: c.pk }))
      if (columns.length === 0) throw new Error(`table "${this.table}" not found in ${this.dbPath}`)
      const row = db
        .prepare(`SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?`)
        .get(this.table) as { sql?: string } | undefined
      const enums = checkEnums(row?.sql ?? '')

      const properties: Record<string, JSONSchema> = {}
      const required: string[] = []
      for (const col of columns) {
        const t = jsonType(col.type)
        const prop: JSONSchema = t === null ? { readOnly: true } : { type: t }
        if (t !== null && !col.notnull && col.pk === 0) prop.type = [t, 'null']
        const values = enums.get(col.name)
        if (values) prop.enum = col.notnull ? values : [...values, null]
        if (col.type) prop.description = col.type
        properties[col.name] = prop
        if (col.notnull || col.pk > 0) required.push(col.name)
      }
      const keyColumns = columns
        .filter((c) => c.pk > 0)
        .sort((a, b) => a.pk - b.pk)
        .map((c) => c.name)
      this.shape = {
        columns,
        keyColumns,
        schema: { type: 'object', properties, required, additionalProperties: false }
      }
      return this.shape
    })
  }

  /** Whether ids are primary keys, not rowids a `VACUUM` can renumber (§7.2). */
  idStable(): boolean {
    return this.describe().keyColumns.length > 0
  }

  private keyExpr(shape: TableShape): string[] {
    return shape.keyColumns.length > 0 ? shape.keyColumns.map(quoteId) : ['rowid']
  }

  private selectList(shape: TableShape): string {
    return shape.keyColumns.length > 0 ? '*' : `rowid AS ${ROWID}, *`
  }

  private toRecord(row: Record<string, unknown>, shape: TableShape): SourceRecord {
    const data: Record<string, unknown> = {}
    for (const col of shape.columns) {
      const v = row[col.name]
      data[col.name] =
        v instanceof Uint8Array ? `<${v.byteLength} bytes>` : typeof v === 'bigint' ? String(v) : v
    }
    const id =
      shape.keyColumns.length === 0
        ? String(row[ROWID])
        : shape.keyColumns.length === 1
          ? String(row[shape.keyColumns[0]])
          : JSON.stringify(shape.keyColumns.map((k) => row[k]))
    return { id, data, signature: '' }
  }

  /** The key values for record id `id`, in key order. */
  private keyValues(id: string, shape: TableShape): unknown[] {
    if (shape.keyColumns.length > 1) {
      let parsed: unknown
      try {
        parsed = JSON.parse(id)
      } catch {
        // falls through: not a composite id
      }
      if (!Array.isArray(parsed) || parsed.length !== shape.keyColumns.length) {
        throw new Error(`"${id}" is not an id of ${this.table} (expected a JSON array)`)
      }
      return parsed
    }
    const col = shape.columns.find((c) => c.name === shape.keyColumns[0])
    const numeric = shape.keyColumns.length === 0 || (col && jsonType(col.type) !== 'string')
    return [numeric && /^-?\d+(\.\d+)?$/.test(id) ? Number(id) : id]
  }

  private column(shape: TableShape, field: string): string {
    if (field === '$id') {
      if (shape.keyColumns.length > 1) throw new Error('Composite ids can only be matched by get')
      return this.keyExpr(shape)[0]
    }
    if (!shape.columns.some((c) => c.name === field)) {
      throw new Error(`"${field}" is not a column of ${this.table}`)
    }
    return quoteId(field)
  }

  private static param(v: unknown): unknown {
    if (typeof v === 'boolean') return v ? 1 : 0
    if (v === null || typeof v === 'string' || typeof v === 'number') return v
    throw new Error('SQLite filters take strings, numbers, booleans or null')
  }

  get(id: string): SourceRecord | null {
    const shape = this.describe()
    const values = this.keyValues(id, shape)
    const where = this.keyExpr(shape)
      .map((k) => `${k} = ?`)
      .join(' AND ')
    const row = this.run((db) =>
      db
        .prepare(`SELECT ${this.selectList(shape)} FROM ${quoteId(this.table)} WHERE ${where}`)
        .get(...values)
    ) as Record<string, unknown> | undefined
    return row ? this.toRecord(row, shape) : null
  }

  query(q: ModelQuery): { records: SourceRecord[]; nextCursor: string | null; total?: number } {
    const shape = this.describe()
    const where: string[] = []
    const params: unknown[] = []
    for (const [field, wanted] of Object.entries(q.filter ?? {})) {
      const col = this.column(shape, field)
      const list = Array.isArray(wanted) ? wanted : [wanted]
      const nonNull = list.filter((v) => v !== null)
      const parts: string[] = []
      if (nonNull.length > 0) {
        parts.push(`${col} IN (${nonNull.map(() => '?').join(', ')})`)
        params.push(...nonNull.map(SqliteSource.param))
      }
      if (nonNull.length < list.length) parts.push(`${col} IS NULL`)
      if (parts.length === 0) parts.push('0')
      where.push(`(${parts.join(' OR ')})`)
    }
    const needle = q.search?.trim()
    if (needle) {
      const textCols = shape.columns.filter((c) => jsonType(c.type) === 'string')
      if (textCols.length === 0) where.push('0')
      else {
        const like = `%${needle.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
        where.push(`(${textCols.map((c) => `${quoteId(c.name)} LIKE ? ESCAPE '\\'`).join(' OR ')})`)
        params.push(...textCols.map(() => like))
      }
    }

    const keys = this.keyExpr(shape)
    const sort = q.sort ?? []
    const singleKey = keys.length === 1
    const keyField = shape.keyColumns[0]
    const keyset =
      singleKey &&
      (sort.length === 0 ||
        (sort.length === 1 && (sort[0].field === '$id' || sort[0].field === keyField)))
    const desc = keyset && sort[0]?.dir === 'desc'

    const cursor = decodeCursor(q.cursor)
    const pageWhere = [...where]
    const pageParams = [...params]
    let offset = 0
    if (cursor.kind === 'key') {
      if (!keyset) throw new Error('This sort pages by offset; drop the cursor.')
      pageWhere.push(`${keys[0]} ${desc ? '<' : '>'} ?`)
      pageParams.push(SqliteSource.param(cursor.key))
    } else {
      offset = cursor.offset
    }

    const order = keyset
      ? `${keys[0]} ${desc ? 'DESC' : 'ASC'}`
      : [
          ...sort.map(({ field, dir }) => {
            const col = this.column(shape, field)
            // Nulls last in either direction, as the file sources sort.
            return `${col} IS NULL, ${col} ${dir === 'desc' ? 'DESC' : 'ASC'}`
          }),
          ...keys.map((k) => `${k} ASC`)
        ].join(', ')
    const size = pageSize(q.limit)
    const whereSql = (w: string[]): string => (w.length ? ` WHERE ${w.join(' AND ')}` : '')
    const sql =
      `SELECT ${this.selectList(shape)} FROM ${quoteId(this.table)}${whereSql(pageWhere)}` +
      ` ORDER BY ${order} LIMIT ? OFFSET ?`
    const rows = this.run((db) => db.prepare(sql).all(...pageParams, size + 1, offset)) as Record<
      string,
      unknown
    >[]
    const more = rows.length > size
    const records = rows.slice(0, size).map((r) => this.toRecord(r, shape))

    let nextCursor: string | null = null
    if (more) {
      const last = rows[size - 1]
      nextCursor = keyset
        ? encodeCursor({ kind: 'key', key: last[shape.keyColumns[0] ?? ROWID] })
        : encodeCursor({ kind: 'offset', offset: offset + size })
    }
    // count(*) is cheap without a LIKE scan; skip the total when searching (§7.4).
    let total: number | undefined
    if (!needle) {
      const row = this.run((db) =>
        db
          .prepare(`SELECT count(*) AS n FROM ${quoteId(this.table)}${whereSql(where)}`)
          .get(...params)
      ) as { n: number }
      total = Number(row.n)
    }
    return { records, nextCursor, ...(total !== undefined ? { total } : {}) }
  }

  /**
   * One poll tick (§7.4): whether another connection committed since the last
   * tick, and whether the table shape may have moved. The first tick only
   * records the baseline.
   */
  poll(): { data: boolean; schema: boolean } {
    return this.run((db) => {
      const dv = (db.prepare('PRAGMA data_version').get() as { data_version: unknown }).data_version
      const sv = (db.prepare('PRAGMA schema_version').get() as { schema_version: unknown })
        .schema_version
      const first = this.lastDataVersion === undefined
      const data = !first && dv !== this.lastDataVersion
      const schema = !first && sv !== this.lastSchemaVersion
      this.lastDataVersion = dv
      this.lastSchemaVersion = sv
      if (schema) this.shape = null
      return { data, schema }
    })
  }

  /** Close the connection; the next call reopens it. */
  close(): void {
    this.conn?.close()
    this.conn = null
    this.shape = null
    this.lastDataVersion = undefined
    this.lastSchemaVersion = undefined
  }
}
