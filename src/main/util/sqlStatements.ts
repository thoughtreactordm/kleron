// Prepared statements cached per connection, keyed by SQL (WS48-5).
//
// better-sqlite3 compiles a statement on every `prepare`, and the stores run a
// small fixed set of statements over and over. Compiling each once per
// connection is enough; a closed connection takes its cache with it (WeakMap).
// Only pass SQL drawn from a bounded set: text built from user input would
// grow the cache without limit and belongs in a plain `prepare`.

const caches = new WeakMap<object, Map<string, unknown>>()

/** `db.prepare(sql)`, compiled once per connection. */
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
