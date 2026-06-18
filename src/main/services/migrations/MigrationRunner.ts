import type Database from 'better-sqlite3'

const sqlModules = import.meta.glob('./sql/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

/** Raw SQL modules as returned by `import.meta.glob('…/*.sql', { query: '?raw', eager: true })`. */
export type MigrationModules = Record<string, string>

function getSortedMigrations(modules: MigrationModules): Array<{ name: string; sql: string }> {
  return Object.entries(modules)
    .map(([key, sql]) => ({ name: key.split('/').pop() ?? key, sql }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Apply a set of `.sql` migration modules to a database, once each, tracked in a
 * `_migrations` table. Migrations are ordered by filename and run in a transaction.
 * Shared by every SQLite store (chat DB, professor DB) — each passes its own glob.
 */
export function applyMigrations(db: Database.Database, modules: MigrationModules): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      appliedAt INTEGER NOT NULL
    )
  `)

  const applied = new Set(
    db
      .prepare('SELECT name FROM _migrations')
      .all()
      .map((row) => (row as { name: string }).name)
  )

  for (const { name, sql } of getSortedMigrations(modules)) {
    if (applied.has(name)) continue

    db.transaction(() => {
      db.exec(sql)
      db.prepare('INSERT INTO _migrations (name, appliedAt) VALUES (?, ?)').run(name, Date.now())
    })()

    console.log(`[migrations] Applied ${name}`)
  }
}

/** Run the chat-database migrations bundled under `./sql/`. */
export function runMigrations(db: Database.Database): void {
  applyMigrations(db, sqlModules)
}
