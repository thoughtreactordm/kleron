import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

// Agents read and write the spec spine fields (card specRef / plannedFrom / planned, workstream
// spec).

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))

vi.mock('../../services/windowBroadcast', () => ({
  broadcast: () => {},
  onBroadcast: () => () => {}
}))

vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) => (key === 'archive.kanban' ? false : undefined),
    getMode: () => 'advanced'
  }
}))

// better-sqlite3 is built for Electron's ABI, so chat.db runs on node:sqlite
// here — one in-memory db per project path, with the bindings table.
vi.mock('../../services/ChatDatabase', async () => {
  const { DatabaseSync } = await import('node:sqlite')
  const dbs = new Map<string, InstanceType<typeof DatabaseSync>>()
  return {
    getChatDatabase: (projectPath: string) => {
      let db = dbs.get(projectPath)
      if (!db) {
        db = new DatabaseSync(':memory:')
        db.exec(
          `CREATE TABLE task_worktrees (
             task_id TEXT PRIMARY KEY, worktree_id TEXT,
             conversation_id TEXT, created_at TEXT NOT NULL)`
        )
        dbs.set(projectPath, db)
      }
      return db
    },
    searchMessages: () => [],
    hashProjectPath: (projectPath: string) => projectPath
  }
})

vi.mock('../../services/delegate', () => ({
  delegateJobService: {
    start: () => 'job-1',
    sessionEnded: () => {},
    clearConversation: () => {},
    takeEarlierJobs: () => [],
    takeCheckReport: () => null
  },
  resolveDelegateModel: async () => ({ id: 'ollama:test', source: 'explicit' }),
  previewDelegateRoute: async () => ({})
}))

vi.mock('../../git/WorktreeService', () => ({
  listWorktrees: async () => [],
  isGitWorkTree: async () => false
}))
vi.mock('../../git/gitService', () => ({ createGit: () => ({}) }))
vi.mock('../../preview/PreviewSessionManager', () => ({
  getPreviewSessionManager: () => ({ list: () => [], getActive: () => null })
}))
vi.mock('../../services/artifacts/artifactScreenshot', () => ({
  captureArtifactScreenshot: async () => {
    throw new Error('not in tests')
  }
}))

import { KanbanService } from '../../services/KanbanService'
import { WorkstreamService } from '../../services/WorkstreamService'
import type { KleronTool, KleronToolContext } from '../core'
import {
  kanbanCreateCard,
  kanbanGetCard,
  kanbanListCards,
  kanbanUpdateCard,
  workstreamCreate,
  workstreamList,
  workstreamUpdate
} from '../kanban'

let root: string
let seq = 0

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'kleron-spine-'))
  await new KanbanService(() => root).init()
})

afterAll(() => rmSync(root, { recursive: true, force: true }))

function ctx(): KleronToolContext {
  return {
    conversationId: `conv-${++seq}`,
    brand: 'claude',
    projectRoot: root,
    emit: () => {},
    requestDecision: async () => ({ requestId: 'test', behavior: 'allow' })
  }
}

async function call(
  tool: KleronTool,
  args: Record<string, unknown>
): Promise<ReturnType<typeof JSON.parse>> {
  const result = await tool.handler(args, ctx())
  expect(result.isError, result.content).toBe(false)
  return JSON.parse(result.content)
}

/** Parse `args` against a tool's input schema, the way the MCP server does. */
const parses = (tool: KleronTool, args: Record<string, unknown>): boolean =>
  z.object(tool.inputSchema).safeParse(args).success

describe('tool schemas', () => {
  it('card create and update accept the blocked fields', () => {
    for (const tool of [kanbanCreateCard, kanbanUpdateCard]) {
      expect(Object.keys(tool.inputSchema)).toEqual(
        expect.arrayContaining(['blocked', 'blockedReason'])
      )
    }
    const fields = { blocked: true, blockedReason: 'Waiting on API' }
    expect(parses(kanbanCreateCard, { title: 'T', ...fields })).toBe(true)
    expect(parses(kanbanUpdateCard, { taskId: 'X', ...fields })).toBe(true)
  })

  it('workstream create and update accept spec', () => {
    expect(parses(workstreamCreate, { name: 'W', spec: 'spec-x' })).toBe(true)
    expect(parses(workstreamUpdate, { tag: 'W1', spec: '' })).toBe(true)
    expect(parses(workstreamCreate, { name: 'W', spec: 3 })).toBe(false)
  })

  it('card create and update accept phase 1 metadata fields', () => {
    const keys = ['wave', 'repo', 'branch', 'prUrl', 'ticketKey']
    for (const tool of [kanbanCreateCard, kanbanUpdateCard]) {
      expect(Object.keys(tool.inputSchema)).toEqual(expect.arrayContaining(keys))
    }
    const fields = {
      wave: 'Wave 1',
      repo: 'backend',
      branch: 'feat/PROJ-124-paging',
      prUrl: 'https://github.com/acme/backend/pull/42',
      ticketKey: 'PROJ-124'
    }
    expect(parses(kanbanCreateCard, { title: 'T', ...fields })).toBe(true)
    expect(parses(kanbanUpdateCard, { taskId: 'X', ...fields })).toBe(true)
    expect(parses(kanbanCreateCard, { title: 'T', wave: 1 })).toBe(false)
    expect(parses(kanbanUpdateCard, { taskId: 'X', prUrl: true })).toBe(false)
  })

  it('workstream create and update accept ticketKey', () => {
    expect(parses(workstreamCreate, { name: 'W', ticketKey: 'PROJ-123' })).toBe(true)
    expect(parses(workstreamUpdate, { tag: 'W1', ticketKey: '' })).toBe(true)
    expect(parses(workstreamCreate, { name: 'W', ticketKey: 123 })).toBe(false)
  })
})

describe('card phase 1 metadata through the tools', () => {
  it('create echoes metadata in summary, get_card and list_cards read them back, update replaces and clears them', async () => {
    const created = await call(kanbanCreateCard, {
      title: 'Metadata card',
      wave: 'Wave 1',
      repo: 'api',
      branch: 'feat/PROJ-124-api',
      prUrl: 'https://github.com/acme/api/pull/7',
      ticketKey: 'PROJ-124'
    })
    const expected = {
      wave: 'Wave 1',
      repo: 'api',
      branch: 'feat/PROJ-124-api',
      prUrl: 'https://github.com/acme/api/pull/7',
      ticketKey: 'PROJ-124'
    }
    expect(created).toMatchObject(expected)
    expect(await call(kanbanGetCard, { taskId: created.taskId })).toMatchObject(expected)

    const listed = (await call(kanbanListCards, {})) as Array<{ taskId: string }>
    expect(listed.find((c) => c.taskId === created.taskId)).toMatchObject(expected)

    const updated = await call(kanbanUpdateCard, {
      taskId: created.taskId,
      wave: 'Wave 2',
      prUrl: 'https://github.com/acme/api/pull/8'
    })
    expect(updated).toMatchObject({
      ...expected,
      wave: 'Wave 2',
      prUrl: 'https://github.com/acme/api/pull/8'
    })

    const cleared = await call(kanbanUpdateCard, {
      taskId: created.taskId,
      wave: '',
      repo: '',
      branch: '',
      prUrl: '',
      ticketKey: ''
    })
    for (const key of ['wave', 'repo', 'branch', 'prUrl', 'ticketKey']) {
      expect(cleared).not.toHaveProperty(key)
    }
    const reread = await call(kanbanGetCard, { taskId: created.taskId })
    for (const key of ['wave', 'repo', 'branch', 'prUrl', 'ticketKey']) {
      expect(reread[key]).toBeUndefined()
    }
    const relisted = (await call(kanbanListCards, {})) as Array<Record<string, unknown>>
    const listedCard = relisted.find((c) => c.taskId === created.taskId)
    for (const key of ['wave', 'repo', 'branch', 'prUrl', 'ticketKey']) {
      expect(listedCard).not.toHaveProperty(key)
    }
  })
})

describe('card blocked fields through the tools', () => {
  it('create returns them, get_card reads them back, update replaces and clears them', async () => {
    const card = await call(kanbanCreateCard, {
      title: 'Blocked card',
      blocked: true,
      blockedReason: 'Waiting on backend'
    })
    expect(card).toMatchObject({ blocked: true, blockedReason: 'Waiting on backend' })
    expect(await call(kanbanGetCard, { taskId: card.taskId })).toMatchObject({
      blocked: true,
      blockedReason: 'Waiting on backend'
    })

    const cleared = await call(kanbanUpdateCard, {
      taskId: card.taskId,
      blocked: false
    })
    expect(cleared).not.toHaveProperty('blocked')
    expect(cleared).not.toHaveProperty('blockedReason')
    const read = await call(kanbanGetCard, { taskId: card.taskId })
    expect(read.blocked).toBeUndefined()
    expect(read.blockedReason).toBeUndefined()
  })
})

describe('workstream spec through the tools', () => {
  it('create, list and update carry spec, and "" clears it', async () => {
    const ws = await call(workstreamCreate, { name: 'Spine', spec: 'spec-spec-to-ship' })
    expect(ws.spec).toBe('spec-spec-to-ship')
    const listed = await call(workstreamList, {})
    expect(listed.workstreams.find((w: { tag: string }) => w.tag === ws.tag)?.spec).toBe(
      'spec-spec-to-ship'
    )
    expect(
      JSON.parse(readFileSync(join(root, '.kleron', 'workstreams.json'), 'utf8'))
    ).toMatchObject({
      workstreams: [{ tag: ws.tag, spec: 'spec-spec-to-ship' }]
    })
    const updated = await call(workstreamUpdate, { tag: ws.tag, spec: '' })
    expect(updated).not.toHaveProperty('spec')
    expect(new WorkstreamService(() => root).getWorkstream(ws.tag)).not.toHaveProperty('spec')
  })
})

describe('workstream ticketKey through the tools', () => {
  it('create, list and update carry ticketKey, and "" clears it', async () => {
    const ws = await call(workstreamCreate, { name: 'Checkout', ticketKey: 'PROJ-123' })
    expect(ws.ticketKey).toBe('PROJ-123')
    const listed = await call(workstreamList, {})
    expect(listed.workstreams.find((w: { tag: string }) => w.tag === ws.tag)?.ticketKey).toBe(
      'PROJ-123'
    )
    expect(
      JSON.parse(readFileSync(join(root, '.kleron', 'workstreams.json'), 'utf8')).workstreams
    ).toEqual(
      expect.arrayContaining([expect.objectContaining({ tag: ws.tag, ticketKey: 'PROJ-123' })])
    )

    const renamed = await call(workstreamUpdate, { tag: ws.tag, ticketKey: 'PROJ-456' })
    expect(renamed.ticketKey).toBe('PROJ-456')

    const cleared = await call(workstreamUpdate, { tag: ws.tag, ticketKey: '' })
    expect(cleared).not.toHaveProperty('ticketKey')
    expect(new WorkstreamService(() => root).getWorkstream(ws.tag)).not.toHaveProperty('ticketKey')
  })

  it('kleron_workstream_list surfaces bound external ticket summaries', async () => {
    const svc = new WorkstreamService(() => root)
    const ws = svc.createWorkstream({
      name: 'Auth Story',
      ticket: {
        provider: 'jira',
        key: 'PROJ-789',
        url: 'https://acme.atlassian.net/browse/PROJ-789',
        lastFetchedAt: '2026-12-05T14:00:00.000Z',
        hasDrift: true
      }
    })
    const listed = await call(workstreamList, {})
    const entry = listed.workstreams.find((w: { tag: string }) => w.tag === ws.tag)
    expect(entry?.ticketKey).toBe('PROJ-789')
    expect(entry?.ticket).toEqual({
      provider: 'jira',
      key: 'PROJ-789',
      url: 'https://acme.atlassian.net/browse/PROJ-789',
      lastFetchedAt: '2026-12-05T14:00:00.000Z',
      hasDrift: true
    })
  })
})
