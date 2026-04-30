import { app } from 'electron'
import { createRequire } from 'module'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import type Database from 'better-sqlite3'
import { runMigrations } from './migrations/MigrationRunner'

const nodeRequire = createRequire(__filename)

function hashProjectPath(projectPath: string): string {
  return crypto.createHash('sha256').update(projectPath).digest('hex').slice(0, 16)
}

function dbPathForProject(projectPath: string): string {
  const hash = hashProjectPath(projectPath)
  return path.join(app.getPath('userData'), 'chat', hash, 'chat.db')
}

const openDatabases = new Map<string, Database.Database>()

export function getChatDatabase(projectPath: string): Database.Database {
  const dbPath = dbPathForProject(projectPath)

  const existing = openDatabases.get(dbPath)
  if (existing) return existing

  fs.mkdirSync(path.dirname(dbPath), { recursive: true })

  const BetterSqlite3 = nodeRequire('better-sqlite3') as typeof import('better-sqlite3')
  const db = new BetterSqlite3(dbPath)

  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')

  runMigrations(db)
  openDatabases.set(dbPath, db)

  return db
}

export function closeChatDatabase(projectPath: string): void {
  const dbPath = dbPathForProject(projectPath)
  const db = openDatabases.get(dbPath)
  if (db) {
    db.close()
    openDatabases.delete(dbPath)
  }
}

export function closeAllChatDatabases(): void {
  for (const [dbPath, db] of openDatabases) {
    db.close()
    openDatabases.delete(dbPath)
  }
}
