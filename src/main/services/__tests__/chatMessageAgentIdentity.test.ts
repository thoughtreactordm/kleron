// @vitest-environment node
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'

const dir = mkdtempSync(join(tmpdir(), 'kleron-chat-agent-identity-'))
vi.mock('electron', () => ({ app: { getPath: () => dir } }))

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
    private depth = 0
    transaction(fn: () => void): () => void {
      return () => {
        const name = `sp${this.depth}`
        this.db.exec(this.depth ? `SAVEPOINT ${name}` : 'BEGIN')
        this.depth++
        try {
          fn()
          this.depth--
          this.db.exec(this.depth ? `RELEASE ${name}` : 'COMMIT')
        } catch (err) {
          this.depth--
          this.db.exec(this.depth ? `ROLLBACK TO ${name}; RELEASE ${name}` : 'ROLLBACK')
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
  chatDbDir,
  closeAllChatDatabases,
  createConversation,
  createMessage,
  getChatDatabase,
  getMessagesByConversation,
  hashProjectPath,
  saveUnfinishedMessage
} from '../ChatDatabase'

const PROJECT = '/projects/ws73-message-agent-identity'
const SQL_DIR = join(__dirname, '..', 'migrations', 'sql')

afterEach(() => {
  closeAllChatDatabases()
  rmSync(join(dir, 'chat'), { recursive: true, force: true })
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

/** Seed a chat.db upgraded through 031_unfinished_messages.sql with one legacy agent message. */
function seedPre032(): void {
  const folder = chatDbDir(hashProjectPath(PROJECT))
  mkdirSync(folder, { recursive: true })
  const db = new DatabaseSync(join(folder, 'chat.db'))
  db.exec(
    'CREATE TABLE _migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, appliedAt INTEGER NOT NULL)'
  )
  for (const name of readdirSync(SQL_DIR).sort()) {
    if (name >= '032') continue
    db.exec(readFileSync(join(SQL_DIR, name), 'utf8'))
    db.prepare('INSERT INTO _migrations (name, appliedAt) VALUES (?, 1)').run(name)
  }
  db.prepare(
    `INSERT INTO conversations (id, title, createdAt, updatedAt) VALUES ('conv-legacy', 'Legacy chat', 1, 1)`
  ).run()
  db.prepare(
    `INSERT INTO messages (id, conversationId, role, content, timestamp, agentLabel, agentIcon, sortOrder, unfinished)
     VALUES ('msg-legacy', 'conv-legacy', 'agent', 'Hello from before 032', '2026-01-01T00:00:00.000Z', 'Claude Sonnet', 'simple-icons:claude', 0, 0)`
  ).run()
  db.close()
}

describe('migration 032: message agent identity', () => {
  it('upgrades a 031 database and loads legacy rows with null agentBrand and agentModel', () => {
    seedPre032()

    const db = getChatDatabase(PROJECT)
    const columns = (
      db.prepare('PRAGMA table_info(messages)').all() as Array<{ name: string }>
    ).map((c) => c.name)
    expect(columns).toContain('agent_brand')
    expect(columns).toContain('agent_model')

    const all = getMessagesByConversation(PROJECT, 'conv-legacy')
    expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({
      id: 'msg-legacy',
      agentLabel: 'Claude Sonnet',
      agentBrand: null,
      agentModel: null
    })

    const page = getMessagesByConversation(PROJECT, 'conv-legacy', { limit: 10 })
    expect(page.messages).toHaveLength(1)
    expect(page.messages[0]).toMatchObject({
      id: 'msg-legacy',
      agentBrand: null,
      agentModel: null
    })
  })

  it('round-trips agentBrand, agentModel, and HandoffDividerPart on a fresh database', () => {
    createConversation(PROJECT, { id: 'conv-1', title: 'Handoff chat' })

    const userMsg = createMessage(PROJECT, 'conv-1', {
      id: 'm1',
      role: 'user',
      content: 'Start with Claude',
      timestamp: '2026-01-01T00:00:01.000Z'
    })
    expect(userMsg.agentBrand).toBeNull()
    expect(userMsg.agentModel).toBeNull()

    const claudeMsg = createMessage(PROJECT, 'conv-1', {
      id: 'm2',
      role: 'agent',
      content: 'Working on it.',
      timestamp: '2026-01-01T00:00:02.000Z',
      agentLabel: 'Claude Sonnet 4.6',
      agentIcon: 'simple-icons:claude',
      agentBrand: 'claude',
      agentModel: 'claude-sonnet-4-6',
      parts: [{ type: 'text', text: 'Working on it.' }]
    })
    expect(claudeMsg.agentBrand).toBe('claude')
    expect(claudeMsg.agentModel).toBe('claude-sonnet-4-6')

    createMessage(PROJECT, 'conv-1', {
      id: 'm3',
      role: 'system',
      content: '',
      timestamp: '2026-01-01T00:00:03.000Z',
      parts: [
        {
          type: 'handoff-divider',
          fromAgentLabel: 'Claude Sonnet 4.6',
          fromBrand: 'claude',
          toAgentLabel: 'GPT-5.4',
          toBrand: 'openai',
          mode: 'verbatim',
          turnsIncluded: 2,
          estimatedTokens: 320,
          usedCheckpoint: false,
          payloadPreview: '[Context handoff]'
        }
      ]
    })

    const saved = saveUnfinishedMessage(
      PROJECT,
      'conv-1',
      {
        id: 'm4',
        role: 'agent',
        content: '',
        timestamp: '2026-01-01T00:00:04.000Z',
        agentLabel: 'GPT-5.4',
        agentIcon: 'simple-icons:openai',
        agentBrand: 'openai',
        agentModel: 'gpt-5.4',
        parts: [{ type: 'text', text: 'Continuing...' }]
      },
      0
    )
    expect(saved).toBe(true)

    const unfinishedPage = getMessagesByConversation(PROJECT, 'conv-1', {
      limit: 10,
      unfinished: true
    })
    expect(unfinishedPage.messages.map((m) => [m.id, m.agentBrand, m.agentModel])).toEqual([
      ['m1', null, null],
      ['m2', 'claude', 'claude-sonnet-4-6'],
      ['m3', null, null],
      ['m4', 'openai', 'gpt-5.4']
    ])

    const all = getMessagesByConversation(PROJECT, 'conv-1')
    expect(all).toHaveLength(3)
    expect(all[1]).toMatchObject({
      id: 'm2',
      agentBrand: 'claude',
      agentModel: 'claude-sonnet-4-6'
    })
    expect(all[2].parts).toEqual([
      {
        type: 'handoff-divider',
        fromAgentLabel: 'Claude Sonnet 4.6',
        fromBrand: 'claude',
        toAgentLabel: 'GPT-5.4',
        toBrand: 'openai',
        mode: 'verbatim',
        turnsIncluded: 2,
        estimatedTokens: 320,
        usedCheckpoint: false,
        payloadPreview: '[Context handoff]'
      }
    ])
  })
})
