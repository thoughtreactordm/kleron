// @vitest-environment node
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'

// WS35-24: a chat a Hub chat dispatched records where it came from (spec-hub
// H35), on its row and in its summary. Every other chat has none.

const dir = mkdtempSync(join(tmpdir(), 'kleron-conv-origin-'))
vi.mock('electron', () => ({ app: { getPath: () => dir } }))

// better-sqlite3 is built for Electron's ABI, so ChatDatabase's own require of
// it gets node:sqlite behind the few better-sqlite3 methods it calls.
vi.mock('module', async (importOriginal) => {
  const actual = await importOriginal<typeof import('module')>()
  class BetterSqliteShim {
    private db: DatabaseSync
    constructor(file: string) {
      this.db = new DatabaseSync(file)
    }
    pragma(sql: string): void {
      this.db.exec(`PRAGMA ${sql}`)
    }
    exec(sql: string): void {
      this.db.exec(sql)
    }
    prepare(sql: string): ReturnType<DatabaseSync['prepare']> {
      return this.db.prepare(sql)
    }
    transaction(fn: () => void): () => void {
      return () => {
        this.db.exec('BEGIN')
        try {
          fn()
          this.db.exec('COMMIT')
        } catch (err) {
          this.db.exec('ROLLBACK')
          throw err
        }
      }
    }
    close(): void {
      this.db.close()
    }
  }
  const createRequire = (from: string): NodeJS.Require => {
    const real = actual.createRequire(from)
    return Object.assign(
      (id: string) => (id === 'better-sqlite3' ? BetterSqliteShim : real(id)),
      real
    ) as NodeJS.Require
  }
  return { ...actual, default: { ...actual, createRequire }, createRequire }
})

import {
  closeAllChatDatabases,
  createConversation,
  getConversation,
  getConversationSummaries
} from '../ChatDatabase'

const PROJECT = '/projects/origin'

describe('conversation origin', () => {
  afterEach(() => {
    closeAllChatDatabases()
    rmSync(join(dir, 'chat'), { recursive: true, force: true })
  })

  it('keeps a Hub origin on the row and the summary', () => {
    const origin = { kind: 'hub' as const, conversationId: 'hub-conv' }
    expect(createConversation(PROJECT, { id: 'c1', title: 'Fix it', origin }).origin).toEqual(
      origin
    )
    expect(getConversation(PROJECT, 'c1')?.origin).toEqual(origin)
    expect(getConversationSummaries(PROJECT)[0].origin).toEqual(origin)
  })

  it('is null for a chat started in its space', () => {
    createConversation(PROJECT, { id: 'c2', title: 'Local' })
    expect(getConversation(PROJECT, 'c2')?.origin).toBeNull()
    expect(getConversationSummaries(PROJECT)[0].origin).toBeNull()
  })

  it('persists bug-report and bug-diagnosis origins on rows and summaries', () => {
    const reportOrigin = {
      kind: 'bug-report' as const,
      repo: 'thoughtreactordm/kleron',
      bundleId: 'bundle-1'
    }
    expect(
      createConversation(PROJECT, { id: 'c3', title: 'Bug: crash', origin: reportOrigin }).origin
    ).toEqual(reportOrigin)
    expect(getConversation(PROJECT, 'c3')?.origin).toEqual(reportOrigin)

    const diagOrigin = {
      kind: 'bug-diagnosis' as const,
      repo: 'thoughtreactordm/kleron',
      issueNumber: 42,
      workspacePath: '/tmp/diagnosis-workspaces/issue-42',
      branch: 'fix/issue-42',
      source: 'fork-clone' as const,
      pushRemote: 'origin',
      forkOwner: 'octocat'
    }
    expect(
      createConversation(PROJECT, { id: 'c4', title: 'Fix #42', origin: diagOrigin }).origin
    ).toEqual(diagOrigin)
    expect(getConversation(PROJECT, 'c4')?.origin).toEqual(diagOrigin)
    expect(getConversationSummaries(PROJECT).find((s) => s.id === 'c4')?.origin).toEqual(diagOrigin)
  })
})
