import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

// WS43-1 / spec-spec-to-ship K5, K34, K40, K47: agents read and write the spec
// spine fields (card specRef / plannedFrom / planned, workstream spec).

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
  delegateJobService: { start: () => 'job-1', clearConversation: () => {} },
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
  it('card create and update accept the spine fields', () => {
    for (const tool of [kanbanCreateCard, kanbanUpdateCard]) {
      expect(Object.keys(tool.inputSchema)).toEqual(
        expect.arrayContaining(['specRef', 'plannedFrom', 'planned'])
      )
    }
    const spine = { specRef: 'spec-hub#H21', plannedFrom: 'P1', planned: ['A', 'B'] }
    expect(parses(kanbanCreateCard, { title: 'T', ...spine })).toBe(true)
    expect(parses(kanbanUpdateCard, { taskId: 'X', ...spine })).toBe(true)
    expect(parses(kanbanCreateCard, { title: 'T', planned: 'A' })).toBe(false)
  })

  it('workstream create and update accept spec', () => {
    expect(parses(workstreamCreate, { name: 'W', spec: 'spec-x' })).toBe(true)
    expect(parses(workstreamUpdate, { tag: 'W1', spec: '' })).toBe(true)
    expect(parses(workstreamCreate, { name: 'W', spec: 3 })).toBe(false)
  })
})

describe('card spine fields through the tools', () => {
  it('create returns them, get_card reads them back, update replaces and clears them', async () => {
    const planner = await call(kanbanCreateCard, { title: 'Plan it' })
    const card = await call(kanbanCreateCard, {
      title: 'Cut card',
      specRef: ' spec-x#^csv-writer ',
      plannedFrom: planner.taskId
    })
    expect(card).toMatchObject({ specRef: 'spec-x#^csv-writer', plannedFrom: planner.taskId })

    await call(kanbanUpdateCard, { taskId: planner.taskId, planned: [card.taskId, card.taskId] })
    expect(await call(kanbanGetCard, { taskId: planner.taskId })).toMatchObject({
      planned: [card.taskId]
    })

    const cleared = await call(kanbanUpdateCard, {
      taskId: card.taskId,
      specRef: 'spec-hub#H21',
      plannedFrom: ''
    })
    expect(cleared.specRef).toBe('spec-hub#H21')
    expect(cleared).not.toHaveProperty('plannedFrom')
    const read = await call(kanbanGetCard, { taskId: card.taskId })
    expect(read.specRef).toBe('spec-hub#H21')
    expect(read.plannedFrom).toBeUndefined()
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
