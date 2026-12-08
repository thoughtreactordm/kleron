/**
 * Query helpers for the model service: the in-memory filter, sort and paging,
 * the cursor codec, and the title rule.
 */
import {
  MODEL_PAGE_DEFAULT,
  MODEL_PAGE_MAX,
  type ModelQuery,
  type ModelSort
} from '../../../shared/projectModel'

/** One record as a source reads it, before it is stamped with a space. */
export interface SourceRecord {
  id: string
  data: Record<string, unknown>
  /** Stable serialization of `data`: equal signatures mean equal content. */
  signature: string
}

export function pageSize(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return MODEL_PAGE_DEFAULT
  return Math.max(1, Math.min(MODEL_PAGE_MAX, Math.floor(limit)))
}

/** Cursors are `o:<offset>`: the next page starts at that match. */
export function encodeCursor(offset: number): string {
  return `o:${offset}`
}

export function decodeCursor(raw: string | undefined): number {
  if (!raw) return 0
  const offset = raw.startsWith('o:') ? Number(raw.slice(2)) : NaN
  if (Number.isInteger(offset) && offset >= 0) return offset
  throw new Error(`Invalid model cursor "${raw}". Start again without a cursor.`)
}

/** Key-sorted JSON, so two objects with the same content serialize the same. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    return `{${Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

/** A record's title: the type's title field, else `title`, then `name`, then the id. */
export function recordTitle(
  data: Record<string, unknown>,
  id: string,
  titleField: string | undefined
): string {
  const fields = titleField ? [titleField] : ['title', 'name']
  for (const field of fields) {
    const v = data[field]
    if (typeof v === 'string' && v.trim() !== '') return v
    if (typeof v === 'number') return String(v)
  }
  return id
}

function matchesValue(actual: unknown, wanted: unknown): boolean {
  if (Array.isArray(wanted)) return wanted.some((w) => matchesValue(actual, w))
  if (Array.isArray(actual))
    return actual.some((a) => stableStringify(a) === stableStringify(wanted))
  return stableStringify(actual) === stableStringify(wanted)
}

function matchesSearch(data: Record<string, unknown>, id: string, needle: string): boolean {
  if (id.toLowerCase().includes(needle)) return true
  return Object.values(data).some(
    (v) =>
      (typeof v === 'string' && v.toLowerCase().includes(needle)) ||
      (Array.isArray(v) && v.some((s) => typeof s === 'string' && s.toLowerCase().includes(needle)))
  )
}

/** Nulls and missing values sort last in either direction. */
function compareValues(a: unknown, b: unknown): number {
  const aNil = a === undefined || a === null
  const bNil = b === undefined || b === null
  if (aNil || bNil) return aNil === bNil ? 0 : aNil ? 1 : -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b)
  const as = typeof a === 'string' ? a : stableStringify(a)
  const bs = typeof b === 'string' ? b : stableStringify(b)
  return as < bs ? -1 : as > bs ? 1 : 0
}

function sortRecords(records: SourceRecord[], sort: ModelSort[]): SourceRecord[] {
  return [...records].sort((x, y) => {
    for (const { field, dir } of sort) {
      const xv = field === '$id' ? x.id : x.data[field]
      const yv = field === '$id' ? y.id : y.data[field]
      const nil = (v: unknown): boolean => v === undefined || v === null
      // Nulls stay last even when descending.
      if (nil(xv) !== nil(yv)) return nil(xv) ? 1 : -1
      const c = compareValues(xv, yv)
      if (c !== 0) return dir === 'desc' ? -c : c
    }
    return x.id < y.id ? -1 : x.id > y.id ? 1 : 0
  })
}

/** Filter, sort and page a type's records in memory. `$id` sorts and filters by record id. */
export function queryInMemory(
  records: SourceRecord[],
  query: ModelQuery
): { records: SourceRecord[]; nextCursor: string | null; total: number } {
  const needle = query.search?.trim().toLowerCase()
  const filter = Object.entries(query.filter ?? {})
  const matched = records.filter(
    (r) =>
      filter.every(([field, wanted]) =>
        matchesValue(field === '$id' ? r.id : r.data[field], wanted)
      ) &&
      (!needle || matchesSearch(r.data, r.id, needle))
  )
  const sorted = sortRecords(matched, query.sort ?? [])
  const offset = decodeCursor(query.cursor)
  const size = pageSize(query.limit)
  const page = sorted.slice(offset, offset + size)
  const next = offset + size
  return {
    records: page,
    nextCursor: next < sorted.length ? encodeCursor(next) : null,
    total: sorted.length
  }
}
