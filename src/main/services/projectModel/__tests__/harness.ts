// Fixture harness for the project-model tests: copies a P0 fixture project
// (spec-widget-sdk-inspectors §7) to a temp dir so writes can't touch the repo,
// builds web-app's dev.db from dev.sql on node:sqlite (better-sqlite3 is built
// for Electron's ABI), and collects emitted change batches.

import fs from 'fs'
import os from 'os'
import path from 'path'
import { DatabaseSync } from 'node:sqlite'
import type { ModelChange } from '../../../../shared/projectModel'
import { ProjectModelService, type ProjectModelDeps } from '../ProjectModelService'
import type { SqliteConnection } from '../sqliteSource'

const FIXTURES = path.resolve(__dirname, '../__fixtures__')

export type Emitted = { changes: ModelChange[]; typesChanged: boolean }

export interface Fixture {
  root: string
  service: ProjectModelService
  emitted: Emitted[]
  read(rel: string): string
  write(rel: string, text: string): void
  /** Absolute dir, as fs:changed reports it. */
  dir(rel: string): string
  cleanup(): void
}

export function nodeSqliteOpener(absPath: string): SqliteConnection {
  if (!fs.existsSync(absPath)) throw new Error(`no such file: ${absPath}`)
  return new DatabaseSync(absPath, { readOnly: true }) as unknown as SqliteConnection
}

export function openFixture(
  name: 'web-app' | 'story-vault',
  deps: Partial<ProjectModelDeps> = {}
): Fixture {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `kleron-model-${name}-`))
  fs.cpSync(path.join(FIXTURES, name), root, { recursive: true })
  const sql = path.join(root, 'dev.sql')
  if (fs.existsSync(sql)) {
    const db = new DatabaseSync(path.join(root, 'dev.db'))
    db.exec(fs.readFileSync(sql, 'utf8'))
    db.close()
  }
  const emitted: Emitted[] = []
  const service = new ProjectModelService(root, {
    openSqlite: nodeSqliteOpener,
    emit: (e) => emitted.push(e),
    ...deps
  })
  return {
    root,
    service,
    emitted,
    read: (rel) => fs.readFileSync(path.join(root, rel), 'utf8'),
    write: (rel, text) => {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
      fs.writeFileSync(path.join(root, rel), text)
    },
    dir: (rel) => path.join(root, rel),
    cleanup: () => {
      service.dispose()
      fs.rmSync(root, { recursive: true, force: true })
    }
  }
}

/** Open a second, writable connection to a fixture's dev.db. */
export function openWritable(root: string): DatabaseSync {
  return new DatabaseSync(path.join(root, 'dev.db'))
}
