// Test harness for the Familiar store: better-sqlite3 is built for Electron's
// ABI, so tests run the real SQL on node:sqlite. applyMigrations also needs
// better-sqlite3's `transaction`; the shim gives it one over BEGIN/COMMIT.

import { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import type {
  Directive,
  DirectiveSchedule,
  ProjectAccess,
  RunScope
} from '../../../shared/familiar/types'
import { applyMigrations } from '../../services/migrations/MigrationRunner'
import { FamiliarStore, defaultDirectiveId, type FamiliarDb } from '../store'

const familiarSql = import.meta.glob('../sql/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

export function open(file = ':memory:'): DatabaseSync {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA foreign_keys = ON')
  return db
}

/** Apply the migrations, or only those up to and including the file `through`. */
export function migrate(db: DatabaseSync, through?: string): void {
  const modules = through
    ? Object.fromEntries(
        Object.entries(familiarSql).filter(([key]) => (key.split('/').pop() ?? key) <= through)
      )
    : familiarSql
  const shim = {
    exec: (sql: string) => db.exec(sql),
    prepare: (sql: string) => db.prepare(sql),
    transaction: (fn: () => void) => () => {
      db.exec('BEGIN')
      try {
        fn()
        db.exec('COMMIT')
      } catch (err) {
        db.exec('ROLLBACK')
        throw err
      }
    }
  }
  applyMigrations(shim as unknown as Database.Database, modules)
}

export function openStore(file?: string): { db: DatabaseSync; store: FamiliarStore } {
  const db = open(file)
  migrate(db)
  return { db, store: new FamiliarStore(db as unknown as FamiliarDb) }
}

/**
 * A project access as most tests seed one: the access, plus the brief and
 * schedule of its default directive, which takes the access's name.
 */
export interface AccessFixture extends ProjectAccess {
  body?: string
  schedule?: DirectiveSchedule | null
}

/** The fixture as a run scope: the access, and a live default directive (`dir_<id>`) named as it. */
export function toScope(fixture: AccessFixture): RunScope {
  const { body = '', schedule = null, ...access } = fixture
  return {
    access,
    directive: {
      id: defaultDirectiveId(access.id),
      accessId: access.id,
      name: access.name,
      purpose: '',
      body,
      status: 'live',
      isDefault: true,
      schedule,
      approvedAt: access.approvedAt,
      createdAt: access.createdAt,
      updatedAt: access.updatedAt
    }
  }
}

/**
 * Save the access and its default directive, keeping any fields the stored
 * directive already has besides its name, brief and schedule.
 */
export function seedAccess(store: FamiliarStore, fixture: AccessFixture): RunScope {
  const { access, directive } = toScope(fixture)
  store.saveAccess(access)
  const prior = store.defaultDirective(access.id)
  const saved: Directive = prior
    ? {
        ...prior,
        name: directive.name,
        body: directive.body,
        schedule: directive.schedule,
        updatedAt: directive.updatedAt
      }
    : directive
  store.saveDirective(saved)
  return { access, directive: saved }
}
