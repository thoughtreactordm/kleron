// @vitest-environment node
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnswerVersions, KeptAnswer, ShownAnswer } from '../../../shared/chatDb'
import { STOP_MARKER_TOKEN } from '../../../shared/chatStopMarker'
import untieSql from '../migrations/sql/030_message_order_ties.sql?raw'

// A stop marker row is never counted in a conversation's messageCount, so
// deleting one (Retry over a stopped reply) must not take a real message off.

const dir = mkdtempSync(join(tmpdir(), 'kleron-delete-msg-'))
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
    // Nested calls become savepoints, as in better-sqlite3.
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
  closeAllChatDatabases,
  compactConversationMessages,
  createMessage,
  deleteConversation,
  deleteMessage,
  deleteMessages,
  getChatDatabase,
  getConversation,
  getMessagesByConversation,
  savedDelegateInput,
  saveUnfinishedMessage,
  searchMessages,
  setRewindPoint,
  showAnswer
} from '../ChatDatabase'

const PROJECT = 'C:/projects/delete-message'
const CONV = 'conv-1'

function add(
  id: string,
  role: 'user' | 'agent' | 'system',
  content: string,
  before?: string[]
): void {
  createMessage(PROJECT, CONV, { id, role, content, timestamp: 't', before })
}

function summary(): { messageCount: number; lastMessagePreview: string | null } {
  return getChatDatabase(PROJECT)
    .prepare('SELECT messageCount, lastMessagePreview FROM conversations WHERE id = ?')
    .get(CONV) as { messageCount: number; lastMessagePreview: string | null }
}

describe('deleteMessage summary maintenance', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    getChatDatabase(PROJECT)
      .prepare(
        `INSERT INTO conversations (id, title, createdAt, updatedAt, messageCount)
         VALUES (?, 'chat', 1, 1, 0)`
      )
      .run(CONV)
    add('u1', 'user', 'question')
    add('a1', 'agent', 'half an answ')
    add('m1', 'system', STOP_MARKER_TOKEN.stopped)
  })

  afterEach(() => {
    closeAllChatDatabases()
    rmSync(join(dir, 'chat'), { recursive: true, force: true })
  })

  describe('a reply saved while it runs', () => {
    const part = (text: string): { type: 'text'; text: string } => ({ type: 'text', text })
    const save = (from: number, ...texts: string[]): boolean =>
      saveUnfinishedMessage(
        PROJECT,
        CONV,
        { id: 'r1', role: 'agent', content: '', timestamp: 't', parts: texts.map(part) },
        from
      )
    const rows = (): Array<{ id: string; unfinished?: true; parts: unknown[] }> =>
      getMessagesByConversation(PROJECT, CONV, { unfinished: true }).messages
    const partRows = (): number =>
      (
        getChatDatabase(PROJECT)
          .prepare("SELECT COUNT(*) AS n FROM message_parts WHERE messageId = 'r1'")
          .get() as { n: number }
      ).n

    it('rewrites only from the first changed part', () => {
      expect(save(0, 'a', 'b')).toBe(true)
      expect(save(1, 'b2', 'c')).toBe(true)
      expect(rows().at(-1)).toMatchObject({
        id: 'r1',
        unfinished: true,
        parts: [part('a'), part('b2'), part('c')]
      })
    })

    it('stays out of the count, the preview and normal reads until it is finished', () => {
      const before = summary()
      save(0, 'a')
      expect(summary()).toEqual(before)
      const plain = getMessagesByConversation(PROJECT, CONV)
      const page = getMessagesByConversation(PROJECT, CONV, {}).messages
      expect(plain.map((m) => m.id)).toEqual(['u1', 'a1', 'm1'])
      expect(page.map((m) => m.id)).toEqual(['u1', 'a1', 'm1'])
      deleteMessage(PROJECT, 'r1')
      expect(summary()).toEqual(before)
    })

    it('is replaced in its place by the finished reply, with no rows left over', () => {
      save(0, 'a', 'b', 'c')
      add('late', 'user', 'next')
      createMessage(PROJECT, CONV, {
        id: 'r1',
        role: 'agent',
        content: 'done',
        timestamp: 't',
        parts: [part('done')]
      })
      expect(rows().map((m) => m.id)).toEqual(['u1', 'a1', 'm1', 'r1', 'late'])
      expect(rows()[3].unfinished).toBeUndefined()
      expect(partRows()).toBe(1)
      expect(summary()).toEqual({ messageCount: 4, lastMessagePreview: 'next' })
    })

    it('never reopens a finished reply or one whose start is gone', () => {
      expect(save(2, 'c')).toBe(false)
      expect(rows()).toHaveLength(3)
      add('r1', 'agent', 'done')
      expect(save(0, 'stale')).toBe(true)
      expect(rows().at(-1)).toMatchObject({ id: 'r1', parts: [] })
      expect(rows().at(-1)?.unfinished).toBeUndefined()
    })
  })

  it('counts the two messages and not the marker', () => {
    expect(summary().messageCount).toBe(2)
  })

  it('deleting a stop marker leaves messageCount alone', () => {
    deleteMessage(PROJECT, 'm1')

    expect(summary()).toEqual({ messageCount: 2, lastMessagePreview: 'half an answ' })
  })

  it('deleting a real message still takes one off', () => {
    deleteMessage(PROJECT, 'a1')

    expect(summary()).toEqual({ messageCount: 1, lastMessagePreview: 'question' })
  })

  it('removing a whole stopped turn leaves nothing counted', () => {
    deleteMessage(PROJECT, 'm1')
    deleteMessage(PROJECT, 'a1')
    deleteMessage(PROJECT, 'u1')

    expect(summary()).toEqual({ messageCount: 0, lastMessagePreview: null })
  })
})

describe('where a new message goes', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    getChatDatabase(PROJECT)
      .prepare(
        `INSERT INTO conversations (id, title, createdAt, updatedAt, messageCount)
         VALUES (?, 'chat', 1, 1, 0)`
      )
      .run(CONV)
  })

  afterEach(() => {
    closeAllChatDatabases()
    rmSync(join(dir, 'chat'), { recursive: true, force: true })
  })

  const order = (): [string, number][] =>
    getMessagesByConversation(PROJECT, CONV).map((m) => [m.id, m.sortOrder])

  it('moves saved rows down for one that goes in front of them', () => {
    add('u1', 'user', 'question')
    add('c1', 'system', 'Context compacted')
    add('a1', 'agent', 'answer', ['c1'])
    add('m1', 'system', STOP_MARKER_TOKEN.stopped, ['c1'])

    expect(order()).toEqual([
      ['u1', 0],
      ['a1', 1],
      ['m1', 2],
      ['c1', 3]
    ])
  })

  it('goes at the end when the rows after it are not saved yet', () => {
    add('u1', 'user', 'question')
    add('l1', 'system', 'This chat moved', ['unsaved'])

    expect(order()).toEqual([
      ['u1', 0],
      ['l1', 1]
    ])
  })

  it('goes at the end after a deleted row left a gap', () => {
    add('u1', 'user', 'question')
    add('a1', 'agent', 'answer')
    add('c1', 'system', 'Context compacted')
    deleteMessage(PROJECT, 'a1')
    add('u2', 'user', 'next')

    expect(order().map(([id]) => id)).toEqual(['u1', 'c1', 'u2'])
  })

  it('the migration separates rows saved with one position and leaves other chats alone', () => {
    const db = getChatDatabase(PROJECT)
    db.prepare(
      `INSERT INTO conversations (id, title, createdAt, updatedAt, messageCount)
       VALUES ('conv-2', 'chat', 1, 1, 0)`
    ).run()
    const row = db.prepare(
      `INSERT INTO messages (id, conversationId, role, content, timestamp, sortOrder)
       VALUES (?, ?, 'user', 'text', 't', ?)`
    )
    row.run('a', CONV, 3)
    row.run('b', CONV, 4)
    row.run('c', CONV, 4)
    row.run('d', CONV, 6)
    row.run('e', 'conv-2', 5)
    row.run('f', 'conv-2', 9)

    db.exec(untieSql)

    expect(order()).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 2],
      ['d', 3]
    ])
    expect(getMessagesByConversation(PROJECT, 'conv-2').map((m) => m.sortOrder)).toEqual([5, 9])
  })

  // Rows are listed in the order they were saved.
  it.each([
    {
      name: 'messages saved after several were deleted go last',
      rows: [
        ['m0', 'user', 0],
        ['m1', 'agent', 1],
        ['m4', 'user', 4],
        ['m5', 'agent', 5],
        ['m6', 'user', 6],
        ['m7', 'agent', 7],
        ['new0', 'user', 6],
        ['new1', 'agent', 7]
      ],
      expected: ['m0', 'm1', 'm4', 'm5', 'm6', 'm7', 'new0', 'new1']
    },
    {
      name: 'a reply saved after the divider below it stays above it',
      rows: [
        ['u1', 'user', 0],
        ['divider', 'system', 2],
        ['a1', 'agent', 1],
        ['u2', 'user', 2],
        ['a2', 'agent', 3]
      ],
      expected: ['u1', 'a1', 'divider', 'u2', 'a2']
    }
  ])('the migration repairs a chat where $name', ({ rows, expected }) => {
    const db = getChatDatabase(PROJECT)
    const insert = db.prepare(
      `INSERT INTO messages (id, conversationId, role, content, timestamp, sortOrder)
       VALUES (?, ?, ?, ?, 't', ?)`
    )
    for (const [id, role, place] of rows) insert.run(id, CONV, role, `text ${id}`, place)
    insert.run('stopped', CONV, 'system', STOP_MARKER_TOKEN.stopped, 99)
    db.prepare("UPDATE conversations SET lastMessagePreview = 'stale' WHERE id = ?").run(CONV)

    db.exec(untieSql)

    expect(order()).toEqual([...expected, 'stopped'].map((id, i) => [id, i]))
    expect(
      db.prepare('SELECT lastMessagePreview AS p FROM conversations WHERE id = ?').get(CONV)
    ).toEqual({ p: `text ${expected.at(-1)}` })
  })

  it('does not touch rows above the place it takes', () => {
    for (const id of ['r0', 'r1', 'r2', 'r3']) add(id, 'user', id)
    add('new', 'system', 'line', ['r3'])

    const page = getMessagesByConversation(PROJECT, CONV, { limit: 2, beforeSortOrder: 2 })
    expect(page.messages.map((m) => [m.id, m.sortOrder])).toEqual([
      ['r0', 0],
      ['r1', 1]
    ])
  })

  it('keeps a compaction line and a stop marker of one turn apart after a reload', () => {
    add('u1', 'user', 'question')
    add('c1', 'system', 'Context compacted')
    add('m1', 'system', STOP_MARKER_TOKEN.stopped, ['c1'])
    closeAllChatDatabases()

    expect(order()).toEqual([
      ['u1', 0],
      ['m1', 1],
      ['c1', 2]
    ])
  })

  describe('two saved rows that share a position', () => {
    const addTied = (rows: [id: string, sortOrder: number][]): void => {
      const insert = getChatDatabase(PROJECT).prepare(
        `INSERT INTO messages (id, conversationId, role, content, timestamp, sortOrder)
         VALUES (?, ?, 'system', ?, '', ?)`
      )
      for (const [id, place] of rows) insert.run(id, CONV, id, place)
    }
    const pageBack = (limit: number): string[] => {
      const pages: string[][] = []
      let cursor: { beforeSortOrder?: number; beforeRowId?: number } = {}
      for (;;) {
        const page = getMessagesByConversation(PROJECT, CONV, { limit, ...cursor })
        pages.unshift(page.messages.map((m) => m.id))
        if (!page.hasMore) return pages.flat()
        cursor = {
          beforeSortOrder: page.nextBeforeSortOrder ?? undefined,
          beforeRowId: page.nextBeforeRowId ?? undefined
        }
      }
    }

    it.each([1, 2, 3])(
      'all come back once, in the order they were added, %i at a time',
      (limit) => {
        addTied([
          ['r0', 0],
          ['t1', 1],
          ['t2', 1],
          ['t3', 1],
          ['r2', 2]
        ])

        expect(order().map(([id]) => id)).toEqual(['r0', 't1', 't2', 't3', 'r2'])
        expect(pageBack(limit)).toEqual(['r0', 't1', 't2', 't3', 'r2'])
      }
    )

    it('a cursor without a row id still leaves out the whole position', () => {
      addTied([
        ['r0', 0],
        ['t1', 1],
        ['t2', 1]
      ])

      const page = getMessagesByConversation(PROJECT, CONV, { limit: 5, beforeSortOrder: 1 })
      expect(page.messages.map((m) => m.id)).toEqual(['r0'])
    })

    it('a row added in front of the second leaves the first where it was', () => {
      addTied([
        ['t1', 1],
        ['t2', 1]
      ])
      add('new', 'system', 'line', ['t2'])

      expect(order()).toEqual([
        ['t1', 1],
        ['new', 1],
        ['t2', 2]
      ])
    })
  })
})

// A Familiar's thread folds its older talk into a summary.
describe('savedDelegateInput', () => {
  beforeEach(() => {
    getChatDatabase(PROJECT)
      .prepare('INSERT INTO conversations (id, title, createdAt, updatedAt) VALUES (?, ?, 1, 1)')
      .run(CONV, 'Test')
  })
  afterEach(() => {
    closeAllChatDatabases()
    rmSync(join(dir, 'chat'), { recursive: true, force: true })
  })

  it('finds what a job was asked by its id, also in a reply that never finished', () => {
    const call = (
      callId: string,
      toolName: string,
      toolInput: object,
      content: string
    ): object[] => [
      { type: 'tool-use', callId, toolName, toolInput },
      { type: 'tool-result', callId, content }
    ]
    const started = (jobId: string): string => JSON.stringify({ jobId, status: 'started' })
    const input = {
      id: 'reply',
      role: 'agent',
      content: '',
      timestamp: 't',
      parts: [
        ...call('c1', 'mcp__kleron__kleron_delegate', { prompt: 'one' }, started('dlg-ab-1')),
        ...call('c2', 'mcp__kleron__kleron_delegate', { prompt: 'two' }, started('dlg-ab-12')),
        ...call(
          'c3',
          'mcp__kleron__kleron_delegate_await',
          { jobId: 'dlg-ab-3' },
          started('dlg-ab-3')
        )
      ]
    } as Parameters<typeof saveUnfinishedMessage>[2]
    saveUnfinishedMessage(PROJECT, CONV, input, 0)

    expect(savedDelegateInput(PROJECT, CONV, 'dlg-ab-1')).toEqual({ prompt: 'one' })
    expect(savedDelegateInput(PROJECT, CONV, 'dlg-ab-12')).toEqual({ prompt: 'two' })
    expect(savedDelegateInput(PROJECT, CONV, 'dlg-ab-3')).toBeNull()
    expect(savedDelegateInput(PROJECT, 'other', 'dlg-ab-1')).toBeNull()
  })
})

describe('deleteMessages', () => {
  const sessionIds = (): unknown =>
    JSON.parse(
      (
        getChatDatabase(PROJECT)
          .prepare('SELECT sessionIds FROM conversations WHERE id = ?')
          .get(CONV) as { sessionIds: string }
      ).sessionIds
    )

  beforeEach(() => {
    getChatDatabase(PROJECT)
      .prepare(
        `INSERT INTO conversations (id, title, createdAt, updatedAt, messageCount, sessionIds)
         VALUES (?, 'thread', 1, 1, 0, '{"claude":"old"}')`
      )
      .run(CONV)
    add('u1', 'user', 'ask')
    add('a1', 'agent', 'answer')
    add('m1', 'system', STOP_MARKER_TOKEN.stopped)
  })

  afterEach(() => {
    closeAllChatDatabases()
    rmSync(join(dir, 'chat'), { recursive: true, force: true })
  })

  it('takes the answer out and moves the chat to its new session together', () => {
    deleteMessages(PROJECT, CONV, ['a1', 'm1'], { claude: 'new' })

    expect(getMessagesByConversation(PROJECT, CONV).map((m) => m.id)).toEqual(['u1'])
    expect(sessionIds()).toEqual({ claude: 'new' })
    expect(summary()).toEqual({ messageCount: 1, lastMessagePreview: 'ask' })
  })

  it('leaves the answer and the old session when saving the new one fails', () => {
    const circular = {} as Record<string, string>
    Object.assign(circular, { self: circular })
    expect(() => deleteMessages(PROJECT, CONV, ['a1', 'm1'], circular)).toThrow()

    expect(getMessagesByConversation(PROJECT, CONV).map((m) => m.id)).toEqual(['u1', 'a1', 'm1'])
    expect(sessionIds()).toEqual({ claude: 'old' })
    expect(summary()).toEqual({ messageCount: 2, lastMessagePreview: 'answer' })
  })
})

describe('compactConversationMessages', () => {
  beforeEach(() => {
    getChatDatabase(PROJECT)
      .prepare(
        `INSERT INTO conversations (id, title, createdAt, updatedAt, messageCount)
         VALUES (?, 'thread', 1, 1, 0)`
      )
      .run(CONV)
    add('u1', 'user', 'first ask')
    add('a1', 'agent', 'first answer')
    add('j1', 'system', 'Pip started: X')
    add('u2', 'user', 'second ask')
    add('a2', 'agent', 'second answer')
  })

  afterEach(() => {
    closeAllChatDatabases()
    rmSync(join(dir, 'chat'), { recursive: true, force: true })
  })

  it('puts the summary where the folded talk began', () => {
    compactConversationMessages(PROJECT, CONV, ['u1', 'a1'], {
      id: 's1',
      role: 'agent',
      content: 'summary',
      timestamp: 't'
    })

    const rows = getMessagesByConversation(PROJECT, CONV)
    expect(rows.map((m) => m.id)).toEqual(['s1', 'j1', 'u2', 'a2'])
    expect(summary()).toEqual({ messageCount: 4, lastMessagePreview: 'second answer' })
  })

  it('leaves the thread as it was when a step fails part-way', () => {
    // The summary reuses a live message's id, so its insert fails after the folds.
    expect(() =>
      compactConversationMessages(PROJECT, CONV, ['u1', 'a1'], {
        id: 'u2',
        role: 'agent',
        content: 'summary',
        timestamp: 't'
      })
    ).toThrow()

    const rows = getMessagesByConversation(PROJECT, CONV)
    expect(rows.map((m) => [m.id, m.sortOrder])).toEqual([
      ['u1', 0],
      ['a1', 1],
      ['j1', 2],
      ['u2', 3],
      ['a2', 4]
    ])
    expect(summary()).toEqual({ messageCount: 5, lastMessagePreview: 'second answer' })
  })

  it('does nothing when none of the ids are in the conversation', () => {
    compactConversationMessages(PROJECT, CONV, ['nope'], {
      id: 's1',
      role: 'agent',
      content: 'summary',
      timestamp: 't'
    })

    expect(getMessagesByConversation(PROJECT, CONV).map((m) => m.id)).toEqual([
      'u1',
      'a1',
      'j1',
      'u2',
      'a2'
    ])
  })
})

describe('where a reply ends in the agent session', () => {
  const end = { sessionId: 's1', entryId: 'e1' }
  const point = (id: string): unknown =>
    getMessagesByConversation(PROJECT, CONV).find((m) => m.id === id)?.rewindPoint

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    getChatDatabase(PROJECT)
      .prepare(
        `INSERT INTO conversations (id, title, createdAt, updatedAt, messageCount)
         VALUES (?, 'chat', 1, 1, 0)`
      )
      .run(CONV)
  })
  afterEach(() => {
    closeAllChatDatabases()
    rmSync(dir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('is saved with the reply or after it, and is absent on older rows', () => {
    const row = { role: 'agent' as const, content: 'x', timestamp: 't' }
    createMessage(PROJECT, CONV, { ...row, id: 'a1', rewindPoint: { end } })
    createMessage(PROJECT, CONV, { ...row, id: 'a2' })
    expect(point('a1')).toEqual({ end })
    expect(point('a2')).toBeUndefined()
    setRewindPoint(PROJECT, 'a2', { end })
    expect(point('a2')).toEqual({ end })
  })

  it('does not stop an older Kleron, whose insert does not know the column', () => {
    getChatDatabase(PROJECT)
      .prepare(
        `INSERT INTO messages (id, conversationId, role, content, timestamp, sortOrder, unfinished)
         VALUES ('old', ?, 'agent', 'x', 't', 0, 0)`
      )
      .run(CONV)
    expect(point('old')).toBeUndefined()
  })
})

describe('the earlier answers to a question', () => {
  const PLACE = { cwd: '/repo', reason: 'fafo' as const, at: 1 }
  const kept = (session: string, ...changedFiles: string[]): KeptAnswer => ({
    questionId: 'u2',
    sessionIds: { claude: session },
    placement: PLACE,
    changedFiles
  })
  const shown = (): string[] => getMessagesByConversation(PROJECT, CONV).map((m) => m.id)
  const versions = (): AnswerVersions | undefined =>
    getMessagesByConversation(PROJECT, CONV).find((m) => m.id === 'u2')?.answers
  const answer = (id: string): void => {
    createMessage(PROJECT, CONV, {
      id,
      role: 'agent',
      content: `text ${id}`,
      timestamp: 't',
      agentBrand: 'claude',
      agentModel: 'opus',
      rewindPoint: { end: { sessionId: `s-${id}`, entryId: id } },
      parts: [
        { type: 'tool-use', toolName: 'Edit', summary: '', filePath: 'a.ts' },
        { type: 'text', text: `text ${id}` }
      ]
    })
  }
  const retry = (old: string, next: string): void => {
    deleteMessages(PROJECT, CONV, [old], { claude: `s-${next}` }, kept(`s-${old}`, `${old}.ts`))
    answer(next)
  }
  const show = (version: number, old: string): ShownAnswer | null =>
    showAnswer(PROJECT, CONV, 'u2', version, [old], kept(`s-${old}`, `${old}.ts`))

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    getChatDatabase(PROJECT)
      .prepare(
        `INSERT INTO conversations (id, title, createdAt, updatedAt, messageCount)
         VALUES (?, 'chat', 1, 1, 0)`
      )
      .run(CONV)
    add('u1', 'user', 'first')
    add('r1', 'agent', 'first answer')
    add('u2', 'user', 'second')
    answer('a')
    retry('a', 'b')
  })
  afterEach(() => {
    closeAllChatDatabases()
    rmSync(join(dir, 'chat'), { recursive: true, force: true })
  })

  it('keeps the answer that a retry replaces out of the chat, and counts it', () => {
    expect(shown()).toEqual(['u1', 'r1', 'u2', 'b'])
    expect(versions()).toEqual({ shown: 2, total: 2, otherFiles: ['a.ts'] })
    expect(summary()).toEqual({ messageCount: 4, lastMessagePreview: 'text b' })
    expect(searchMessages(PROJECT, 'text').map((r) => r.messageId)).toEqual(['b'])
  })

  it('shows it again as it was, with its session, and puts the other one away', () => {
    const before = getMessagesByConversation(PROJECT, CONV).at(-1)
    const back = show(1, 'b')

    expect(back).toMatchObject({
      sessionIds: { claude: 's-a' },
      placement: PLACE,
      answers: { shown: 1, total: 2, otherFiles: ['b.ts'] }
    })
    expect(shown()).toEqual(['u1', 'r1', 'u2', 'a'])
    expect(getMessagesByConversation(PROJECT, CONV).at(-1)).toEqual({
      ...back!.after[0],
      sortOrder: expect.any(Number)
    })
    expect(back!.after[0]).toMatchObject({
      agentModel: 'opus',
      rewindPoint: { end: { sessionId: 's-a', entryId: 'a' } }
    })
    expect(getConversation(PROJECT, CONV)?.sessionIds).toEqual({ claude: 's-a' })
    expect(summary()).toEqual({ messageCount: 4, lastMessagePreview: 'text a' })

    show(2, 'a')
    expect(getMessagesByConversation(PROJECT, CONV).at(-1)).toEqual({
      ...before,
      sortOrder: expect.any(Number)
    })
  })

  it('survives a restart', () => {
    show(1, 'b')
    closeAllChatDatabases()
    expect(shown()).toEqual(['u1', 'r1', 'u2', 'a'])
    expect(versions()).toMatchObject({ shown: 1, total: 2 })
    expect(show(2, 'a')?.after.map((m) => m.id)).toEqual(['b'])
  })

  it('a retry of an earlier answer goes last, and the order holds', () => {
    show(1, 'b')
    retry('a', 'c')
    expect(versions()).toMatchObject({ shown: 3, total: 3 })
    expect(show(2, 'c')?.after.map((m) => m.id)).toEqual(['b'])
    expect(show(1, 'b')?.after.map((m) => m.id)).toEqual(['a'])
    expect(show(3, 'a')?.after.map((m) => m.id)).toEqual(['c'])
  })

  it('closes the gap when the answer on screen has nothing to keep', () => {
    retry('b', 'c')
    show(2, 'c')
    showAnswer(PROJECT, CONV, 'u2', 3, ['b'])
    expect(shown().at(-1)).toBe('c')
    expect(versions()).toMatchObject({ shown: 2, total: 2 })
    expect(show(1, 'c')?.after.map((m) => m.id)).toEqual(['a'])
  })

  it('puts back what stood in front of the question there', () => {
    add('h1', 'system', 'handoff', ['u2'])
    deleteMessages(PROJECT, CONV, ['h1', 'b'], {}, kept('s-b'))
    answer('c')
    show(2, 'c')
    expect(shown()).toEqual(['u1', 'r1', 'h1', 'u2', 'b'])
  })

  it.each([2, 0, 7])('refuses version %i, and changes nothing', (version) => {
    expect(show(version, 'b')).toBeNull()
    expect(shown().at(-1)).toBe('b')
    expect(versions()).toMatchObject({ shown: 2, total: 2 })
  })

  it('goes with its question and with its chat', () => {
    const left = (): unknown =>
      getChatDatabase(PROJECT).prepare('SELECT COUNT(*) AS n FROM answer_versions').get()
    deleteMessages(PROJECT, CONV, ['u2', 'b'])
    expect(left()).toEqual({ n: 0 })
    add('u2', 'user', 'again')
    answer('a')
    retry('a', 'b')
    deleteConversation(PROJECT, CONV)
    expect(left()).toEqual({ n: 0 })
  })
})
