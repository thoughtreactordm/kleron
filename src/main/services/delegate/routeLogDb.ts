// routeLogDb.ts — electron-bound: the global route-log DB (WS23-9) at
// userData/delegate/routes.db, with its own migrations. Global, not per-project
// chat.db, because the daily budget spans projects. The store itself
// (`./routeLog`) is electron-free.

import { app } from 'electron'
import { createRequire } from 'module'
import fs from 'fs'
import path from 'path'
import type Database from 'better-sqlite3'
import { applyMigrations } from '../migrations/MigrationRunner'
import { RouteLogStore } from './routeLog'
import { historyCutoff } from '../historyRetention'

const nodeRequire = createRequire(__filename)

const routeLogSqlModules = import.meta.glob('./sql/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

let db: Database.Database | null = null
let store: RouteLogStore | null = null

/** The route log, opened (and migrated) on first use. */
export function routeLogStore(): RouteLogStore {
  if (store) return store
  const file = path.join(app.getPath('userData'), 'delegate', 'routes.db')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const BetterSqlite3 = nodeRequire('better-sqlite3') as typeof import('better-sqlite3')
  db = new BetterSqlite3(file)
  db.pragma('journal_mode = WAL')
  applyMigrations(db, routeLogSqlModules)
  store = new RouteLogStore(db)
  return store
}

/** Drop rows past the retention window (call on startup). Best-effort. */
export function pruneRouteLog(now = Date.now()): void {
  try {
    const removed = routeLogStore().prune(historyCutoff(now))
    if (removed) console.log(`[delegate] pruned ${removed} route log row(s)`)
  } catch (err) {
    console.warn('[delegate] route log prune failed:', err)
  }
}

/** Close the route log DB (call on app quit). */
export function closeRouteLogDatabase(): void {
  if (db) {
    db.close()
    db = null
    store = null
  }
}
