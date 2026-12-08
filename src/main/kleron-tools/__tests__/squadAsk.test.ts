import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'os'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// WS37-4 end to end: a job that tries `gh pr comment` is handed back, files a
// `post` ask with its draft through `kleron_squad_ask`, keeps running, and a
// click on Send posts the comment.

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../../services/windowBroadcast', () => ({
  broadcast: () => {},
  onBroadcast: () => () => {}
}))
vi.mock('../../services/SettingsService', () => ({
  settingsService: { get: () => undefined, getMode: () => 'advanced' }
}))
vi.mock('../../services/ChatDatabase', () => ({
  getChatDatabase: () => {
    throw new Error('not in tests')
  },
  searchMessages: () => [],
  hashProjectPath: (projectPath: string) => projectPath
}))

import type { Familiar } from '../../../shared/familiar/squad'
import type { SpaceEntry } from '../../../shared/spaces'
import type { KleronToolContext } from '../core'
import { exposesKleronTool, kleronToolGateInput } from '../gate'
import { setSquadAsksBackend, squadAsk, squadFileCard } from '../squad'
import { applyMigrations } from '../../services/migrations/MigrationRunner'
import type { FamiliarDb } from '../../familiar/squad/SquadStore'
import { SquadHost } from '../../familiar/squad/SquadHost'
import { SquadStore } from '../../familiar/squad/SquadStore'
import { hardLineVerdict } from '../../familiar/squad/hardLines'
import { postCommand, type PostTarget } from '../../familiar/squad/squadAsks'

const squadSql = import.meta.glob('../../familiar/squad/sql/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

function openStore(): SquadStore {
  const db = new DatabaseSync(':memory:')
  const shim = {
    exec: (sql: string) => db.exec(sql),
    prepare: (sql: string) => db.prepare(sql),
    transaction: (fn: () => void) => () => fn()
  }
  applyMigrations(shim as unknown as Database.Database, squadSql)
  return new SquadStore(db as unknown as FamiliarDb)
}

const PIP: Familiar = {
  id: 'pip',
  name: 'Pip',
  avatar: { species: 'frog', color: 'orange' },
  outcome: 'Pip keeps the build green.',
  on: true,
  triggers: ['agent-todo'],
  agent: null,
  playbook: ''
}
const SPACE = {
  id: 'space-1',
  name: 'Kleron',
  kind: 'project',
  location: { type: 'local', path: '/projects/kleron' }
} as SpaceEntry
const WORKTREE = '/projects/kleron/.claude/worktrees/pip-fix-the-flaky-test'

let host: SquadHost
let posted: { target: PostTarget; draft: string }[]
let filedCards: { title: string; body: string; workstream?: string }[]

beforeEach(() => {
  posted = []
  filedCards = []
  host = new SquadHost({
    store: openStore(),
    squad: () => ({ familiars: [PIP], broken: [], removedBuiltIns: [] }),
    caps: () => ({
      maxDomains: 10,
      maxConcurrent: 2,
      allowanceUsdPerWeek: 5,
      quotaReserve: 0.8,
      maxTries: 3
    }),
    space: (id) => (id === SPACE.id ? SPACE : null),
    card: async () => null,
    fileCard: async (_space, input) => {
      filedCards.push(input)
      return { id: `card-${filedCards.length}`, title: input.title, body: input.body }
    },
    dispatch: async () => ({
      ok: true,
      chatId: 'chat-1',
      agent: 'Claude',
      brand: 'claude',
      worktree: true,
      prepared: { id: 'pip-fix', branch: 'pip/fix-the-flaky-test', path: WORKTREE },
      woke: false
    }),
    readChat: () => ({ report: { status: 'running' }, costUsd: 0, lastReply: null }),
    stopChat: () => {},
    act: {
      post: async (_job, target, draft) => {
        posted.push({ target, draft })
      },
      remove: async () => {}
    }
  })
  setSquadAsksBackend(host)
})

afterEach(() => {
  setSquadAsksBackend(null)
  host.dispose('off')
})

const ctx = (conversationId: string): KleronToolContext => ({
  conversationId,
  brand: 'claude',
  emit: () => {},
  requestDecision: async () => ({ behavior: 'deny' }) as never
})

describe('kleron_squad_ask', () => {
  it('is exposed to squad jobs only', async () => {
    const input = kleronToolGateInput({
      nativeInteractionTools: true,
      transport: 'stream-session',
      planFlow: 'native',
      taskSource: 'native-task-tools'
    })
    expect(input.squadJob).toBe(false)
    expect(exposesKleronTool(squadAsk, input)).toBe(false)
    expect(exposesKleronTool(squadAsk, { ...input, squadJob: true })).toBe(true)
  })

  it('hands back gh pr comment, files the draft, keeps the job running, and Send posts it', async () => {
    const queued = await host.startJob({
      familiar: 'pip',
      spaceId: SPACE.id,
      message: 'Fix the flaky test'
    })
    await host.pump()
    expect(host.jobFor({ chatId: 'chat-1' })?.state).toBe('running')

    // The job's gate refuses the comment and says how to hand it back.
    const refused = hardLineVerdict(
      {
        tool: 'Bash',
        input: { command: 'gh pr comment 42 --body "The flake was a race in the fixture."' },
        cwd: WORKTREE
      },
      { familiar: 'pip', worktree: WORKTREE, protectedPaths: [] }
    )
    expect(refused.allow).toBe(false)
    expect(refused.reason).toMatch(/kleron_squad_ask with kind "post" and target "pr 42"/)

    // The agent files it, and carries on.
    const draft = 'The flake was a race in the fixture.'
    const filed = await squadAsk.handler({ kind: 'post', target: 'pr 42', draft }, ctx('chat-1'))
    expect(filed.isError).toBe(false)
    expect(filed.content).toMatch(/Carry on with the rest of the job/)
    await host.pump()
    expect(host.jobFor({ chatId: 'chat-1' })).toMatchObject({ id: queued.id, state: 'running' })

    const [ask] = host.asks()
    expect(ask).toMatchObject({
      familiar: 'pip',
      ask: { kind: 'post', jobId: queued.id, target: 'pr 42', draft }
    })

    // Send, from the test seam: the host posts the draft with gh.
    await host.actOnAsk(ask.id, 'do')
    expect(posted).toHaveLength(1)
    expect(postCommand(posted[0].target, posted[0].draft)).toEqual({
      argv: ['pr', 'comment', '42', '--body-file', '-'],
      stdin: draft
    })
    expect(host.asks()).toEqual([])
  })

  it("tells a chat that isn't a job, and a bad ask, what went wrong", async () => {
    const stray = await squadAsk.handler({ kind: 'stuck', note: 'help' }, ctx('not-a-job'))
    expect(stray).toMatchObject({
      isError: true,
      content: expect.stringMatching(/not a squad job/)
    })

    await host.startJob({ familiar: 'pip', spaceId: SPACE.id, message: 'Tidy' })
    await host.pump()
    const bad = await squadAsk.handler(
      { kind: 'delete', what: 'Old files', target: 'build' },
      ctx('chat-1')
    )
    expect(bad).toMatchObject({ isError: true, content: expect.stringMatching(/was not filed/) })
  })

  it('files multiple delete targets in one call with deduplication and atomic validation', async () => {
    await host.startJob({ familiar: 'pip', spaceId: SPACE.id, message: 'Monday hygiene' })
    await host.pump()

    const wrongKind = await squadAsk.handler(
      { kind: 'post', draft: 'Hi', targets: ['pr 1', 'pr 2'] },
      ctx('chat-1')
    )
    expect(wrongKind.isError).toBe(true)

    const badBatch = await squadAsk.handler(
      { kind: 'delete', what: 'Stale branches', targets: ['branch pip/ok', 'invalid'] },
      ctx('chat-1')
    )
    expect(badBatch.isError).toBe(true)
    expect(host.asks()).toHaveLength(0)

    const res = await squadAsk.handler(
      {
        kind: 'delete',
        what: 'Merged stale branches',
        targets: ['branch origin/pip/old-1', 'branch pip/old-2', 'branch pip/old-1']
      },
      ctx('chat-1')
    )
    expect(res.isError).toBe(false)
    expect(res.content).toMatch(/Filed 3 delete asks/)
    expect(host.asks()).toHaveLength(2)
  })
})

describe('kleron_squad_file_card', () => {
  it('is exposed to squad jobs only', async () => {
    const input = kleronToolGateInput({
      nativeInteractionTools: true,
      transport: 'stream-session',
      planFlow: 'native',
      taskSource: 'native-task-tools'
    })
    expect(exposesKleronTool(squadFileCard, input)).toBe(false)
    expect(exposesKleronTool(squadFileCard, { ...input, squadJob: true })).toBe(true)
  })

  it("redirects a plain card write into Agent To Do, then files it with the job's provenance", async () => {
    const lines = { familiar: 'pip', worktree: WORKTREE, protectedPaths: [] }
    for (const [tool, input] of [
      ['kleron_kanban_create_card', { title: 'Criteria', status: 'agent-todo' }],
      ['kleron_kanban_move_card', { taskId: 'x', status: 'agent-todo' }]
    ] as const) {
      const refused = hardLineVerdict({ tool: `mcp__kleron__${tool}`, input, cwd: WORKTREE }, lines)
      expect(refused.allow).toBe(false)
      expect(refused.reason).toMatch(/file it with kleron_squad_file_card/)
    }
    // Other columns are the job's to use.
    expect(
      hardLineVerdict(
        {
          tool: 'mcp__kleron__kleron_kanban_create_card',
          input: { title: 'Note', status: 'todo' },
          cwd: WORKTREE
        },
        lines
      ).allow
    ).toBe(true)

    await host.startJob({ familiar: 'pip', spaceId: SPACE.id, message: 'Fix the flaky test' })
    await host.pump()
    const res = await squadFileCard.handler(
      { title: 'Criteria for the flake', body: 'What counts as fixed.' },
      ctx('chat-1')
    )
    expect(res.isError).toBe(false)
    expect(JSON.parse(res.content as string)).toMatchObject({
      taskId: 'card-1',
      title: 'Criteria for the flake',
      spaceId: SPACE.id,
      status: 'agent-todo'
    })
    expect(filedCards).toEqual([{ title: 'Criteria for the flake', body: 'What counts as fixed.' }])

    const stray = await squadFileCard.handler({ title: 'x', body: 'y' }, ctx('not-a-job'))
    expect(stray).toMatchObject({
      isError: true,
      content: expect.stringMatching(/not a squad job/)
    })
  })
})
