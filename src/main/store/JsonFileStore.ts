import fs from 'fs'
import path from 'path'
import type { z } from 'zod'

/** Per-key zod schemas for the keys a store knows about. */
export type FieldSchemas<T> = { [K in keyof T]: z.ZodType<T[K]> }

/**
 * A synchronous JSON file store: one flat object on disk, read once on
 * construct, written whole on every mutation (temp file + rename, so a crash
 * mid-write never leaves a truncated file). Replaces electron-store with the
 * same on-disk shape — tab-indented JSON, flat keys (no dot-notation paths).
 *
 * Known keys are validated with their zod schema: on load an invalid value
 * falls back to its default, on `set` it throws. Unknown keys pass through
 * untouched, because callers persist free-form prefixed keys (timeline_*, …).
 *
 * Writes stay synchronous on purpose: `store:setSync` relies on the value
 * being on disk before the renderer's beforeunload returns.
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
        console.warn(`[JsonFileStore] could not read ${this.filePath}:`, err)
      }
      return data
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      // invalid JSON: handled just below (file moved aside and warned, defaults used)
      parsed = undefined
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      // Keep the unreadable file for inspection rather than overwriting it.
      const aside = `${this.filePath}.corrupt-${Date.now()}`
      try {
        fs.renameSync(this.filePath, aside)
        console.warn(`[JsonFileStore] ${this.filePath} is not a JSON object; moved to ${aside}`)
      } catch (err) {
        console.warn(`[JsonFileStore] ${this.filePath} is not a JSON object:`, err)
      }
      return data
    }

    for (const [key, value] of Object.entries(parsed)) {
      const schema = this.schemaFor(key)
      if (schema && !schema.safeParse(value).success) {
        console.warn(
          `[JsonFileStore] dropping invalid "${key}" from ${this.filePath}; using default`
        )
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
