// Caches prepared statements per connection, since better-sqlite3 recompiles on every `prepare`. A
// closed connection takes its cache with it (WeakMap). Only pass SQL from a bounded set:
// user-built text would grow the cache without limit and belongs in a plain `prepare`.

const caches = new WeakMap<object, Map<string, unknown>>()

export function cachedStatement<S>(db: { prepare(sql: string): S }, sql: string): S {
  let cache = caches.get(db)
  if (!cache) {
    cache = new Map()
    caches.set(db, cache)
  }
  let statement = cache.get(sql) as S | undefined
  if (!statement) {
    statement = db.prepare(sql)
    cache.set(sql, statement)
  }
  return statement
}
