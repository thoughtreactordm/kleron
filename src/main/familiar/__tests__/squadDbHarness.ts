// Test harness for squad.db: better-sqlite3 is built for Electron's ABI, so
// tests run the real squad SQL on node:sqlite. applyMigrations also needs
// better-sqlite3's `transaction`; the shim gives it a pass-through one.

import { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { applyMigrations } from '../../services/migrations/MigrationRunner'
import { SquadStore, type FamiliarDb } from '../squad/SquadStore'

const squadSql = import.meta.glob('../squad/sql/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

/** A migrated in-memory squad.db and its store. Close `db` when the test is done. */
export function openSquadStore(): { db: DatabaseSync; store: SquadStore } {
  const db = new DatabaseSync(':memory:')
  const shim = {
    exec: (sql: string) => db.exec(sql),
    prepare: (sql: string) => db.prepare(sql),
    transaction: (fn: () => void) => () => fn()
  }
  applyMigrations(shim as unknown as Database.Database, squadSql)
  return { db, store: new SquadStore(db as unknown as FamiliarDb) }
}
