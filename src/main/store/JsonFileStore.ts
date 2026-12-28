// Synchronous single-file JSON store with zod-validated keys and temp-file-plus-rename writes.
import fs from 'fs'
import path from 'path'
import type { z } from 'zod'
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'

const invalidKeyDrops = createRepeatCollapser(60_000)

export type FieldSchemas<T> = { [K in keyof T]: z.ZodType<T[K]> }

/**
 * Written whole through a temp file and rename, so a crash never leaves a truncated file.
 * Synchronous on purpose: `store:setSync` relies on the value being on disk before the
 * renderer's beforeunload returns.
 * Unknown keys pass through, because callers persist free-form prefixed keys.
 */
export class JsonFileStore<T extends object> {
  private data: Record<string, unknown>

  constructor(
    readonly filePath: string,
    private readonly defaults: T,
    private readonly fields: FieldSchemas<T>
  ) {
    this.data = this.load()
  }

  get<K extends keyof T>(key: K): T[K]
  get(key: string): unknown
  get(key: string): unknown {
    // Callers spread and mutate what they get back; never hand out live state.
    return clone(this.data[key])
  }

  has(key: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.data, key)
  }

  set<K extends keyof T>(key: K, value: T[K]): void
  set(key: string, value: unknown): void
  set(key: string, value: unknown): void {
    if (value === undefined) return this.delete(key)
    const schema = this.schemaFor(key)
    if (schema) {
      const result = schema.safeParse(value)
      if (!result.success) {
        throw new Error(`Invalid value for store key "${key}": ${result.error.message}`)
      }
    }
    this.data[key] = clone(value)
    this.write()
  }

  delete(key: string): void {
    if (!this.has(key)) return
    delete this.data[key]
    this.write()
  }

  private schemaFor(key: string): z.ZodType | undefined {
    return Object.prototype.hasOwnProperty.call(this.fields, key)
      ? (this.fields as Record<string, z.ZodType>)[key]
      : undefined
  }

  private load(): Record<string, unknown> {
    const data = clone(this.defaults) as Record<string, unknown>
    let raw: string
    try {
      raw = fs.readFileSync(this.filePath, 'utf-8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        recordDiagnostic({
          level: 'warn',
          tag: 'store:recover',
          msg: 'could not read the store file; using defaults',
          data: { path: this.filePath, error: serializeError(err) }
        })
      }
      return data
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      parsed = undefined
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      // Keep the unreadable file for inspection rather than overwriting it.
      const aside = `${this.filePath}.corrupt-${Date.now()}`
      try {
        fs.renameSync(this.filePath, aside)
        recordDiagnostic({
          level: 'warn',
          tag: 'store:recover',
          msg: 'store file is not a JSON object; moved aside and using defaults',
          data: { path: this.filePath, aside }
        })
      } catch (err) {
        recordDiagnostic({
          level: 'warn',
          tag: 'store:recover',
          msg: 'store file is not a JSON object and could not be moved aside; using defaults',
          data: { path: this.filePath, error: serializeError(err) }
        })
      }
      return data
    }

    for (const [key, value] of Object.entries(parsed)) {
      const schema = this.schemaFor(key)
      if (schema && !schema.safeParse(value).success) {
        const { report, repeats } = invalidKeyDrops(`${this.filePath}\u0000${key}`, Date.now())
        if (report) {
          recordDiagnostic({
            level: 'warn',
            tag: 'store:recover',
            msg: 'dropped an invalid store value; using its default',
            data: { path: this.filePath, key, ...(repeats ? { repeats } : {}) }
          })
        }
        continue
      }
      data[key] = value
    }
    return data
  }

  private write(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.${process.pid}.tmp`
    const fd = fs.openSync(tmp, 'w', 0o600)
    try {
      fs.writeSync(fd, JSON.stringify(this.data, null, '\t'))
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    fs.renameSync(tmp, this.filePath)
  }
}

function clone<V>(value: V): V {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as V)
}
