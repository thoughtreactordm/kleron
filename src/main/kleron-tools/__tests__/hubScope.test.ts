import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// A Hub chat names the space every board, wiki and workstream call acts on, never falls back to
// the visible space, can't delete, and reads inactive spaces straight from their files.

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
    get: (key: string) => (key === 'archive.kanban' ? false : undefined)
  }
}))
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

import { showOnlyFolder } from '../../services/__tests__/spaceFixtures'
import { buildSingleFolderWorkspace, openSpace } from '../../services/projectState'
import { chatDbRouter, SCRATCH_PROJECT_KEY } from '../../services/chatDbRouting'
import { KanbanService, kanbanService } from '../../services/KanbanService'
import { WikiService } from '../../services/WikiService'
import type { SpaceEntry } from '../../../shared/spaces'
import {
  chatToolScope,
  kanbanFor,
  toolRoot,
  type KleronTool,
  type KleronToolContext
} from '../core'
import { gateHub, type KleronToolGateInput } from '../gate'
import { setSpaceEntriesSource } from '../spaces'
import type { ToolResult } from '../toolResult'
import {
  kanbanCreateCard,
  kanbanDeleteCard,
  kanbanListCards,
  kanbanMoveCard,
  openCard
} from '../kanban'
import { wikiCreate, wikiList, wikiRead } from '../wiki'
import { createArtifact } from '../artifacts'
import { hubVaultService } from '../../services/HubVaultService'

let root: string
let A: string // visible
let B: string // live, hidden
let C: string // inactive project
let W: string // inactive workspace's PM root
let wsFile: string
let entries: SpaceEntry[]
let seq = 0

const entry = (
  id: string,
  name: string,
  path: string,
  kind: SpaceEntry['kind'] = 'project'
): SpaceEntry =>
  ({
    id,
    kind,
    name,
    location: { type: 'local', path },
    pinned: false,
    lastOpened: '2026-11-15T00:00:00.000Z'
  }) as const satisfies SpaceEntry

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'kleron-hub-'))
  hubVaultService.setRoot(join(root, 'hub-vault'))
  A = join(root, 'alpha')
  B = join(root, 'beta')
  C = join(root, 'gamma')
  W = join(root, 'ws', 'pm')
  for (const p of [A, B, C, W]) {
    await new KanbanService(() => p).init()
    await new WikiService(() => p).init()
  }
  mkdirSync(join(root, 'ws', 'app'), { recursive: true })
  wsFile = join(root, 'ws', 'team.kleron-workspace.json')
  writeFileSync(
    wsFile,
    JSON.stringify({ version: 1, folders: [{ path: 'app' }, { path: 'pm' }], pmRoot: 'pm' })
  )
  await new KanbanService(() => C).createCard({ title: 'Gamma card', status: 'todo' })
  await new WikiService(() => C).create({ title: 'Gamma Notes', body: 'inactive notes' })
  await new KanbanService(() => W).createCard({ title: 'Workspace card', status: 'todo' })
})

afterAll(() => {
  hubVaultService.setRoot()
  rmSync(root, { recursive: true, force: true })
})

beforeEach(() => {
  const alpha = showOnlyFolder(A)!
  openSpace('space-beta', 'project', buildSingleFolderWorkspace(B)!)
  entries = [
    entry(alpha, 'Alpha', A),
    entry('space-beta', 'Beta', B),
    entry('space-gamma', 'Gamma', C),
    entry('space-ws', 'Team', wsFile, 'workspace'),
    entry('space-dup-1', 'Twin', join(root, 'twin-1')),
    entry('space-dup-2', 'twin', join(root, 'twin-2'))
  ]
  setSpaceEntriesSource(() => entries)
})

function ctx(binding: Partial<KleronToolContext> = {}): KleronToolContext {
  return {
    conversationId: `conv-${++seq}`,
    brand: 'claude',
    ...binding,
    emit: () => {},
    requestDecision: async () => ({ requestId: 'test', behavior: 'allow' })
  }
}
const hub = (): KleronToolContext => ctx({ hub: true })

async function run(
  tool: KleronTool,
  args: Record<string, unknown>,
  c: KleronToolContext
): Promise<ToolResult> {
  return tool.handler(args, c)
}
async function ok(
  tool: KleronTool,
  args: Record<string, unknown>,
  c: KleronToolContext
): Promise<ReturnType<typeof JSON.parse>> {
  const result = await run(tool, args, c)
  expect(result.isError, result.content).toBe(false)
  return JSON.parse(result.content)
}
const titles = async (p: string): Promise<string[]> =>
  (await new KanbanService(() => p).listCards()).map((c) => c.title)

describe('a Hub chat names its space (H30)', () => {
  it('refuses a space-scoped call without one, listing the spaces', async () => {
    const before = [await titles(A), await titles(B)]
    const result = await run(kanbanCreateCard, { title: 'Nowhere', status: 'todo' }, hub())
    expect(result.isError).toBe(true)
    expect(result.content).toContain('Pass "space"')
    expect(result.content).toContain('Alpha (id')
    expect(result.content).toContain('Gamma (id space-gamma, inactive)')
    expect([await titles(A), await titles(B)]).toEqual(before)
  })

  it('never falls back to the visible space', () => {
    expect(toolRoot(hub())).toBeNull()
    expect(() => kanbanFor(hub())).toThrow(/Hub chat/)
  })

  it('writes the space it names, by name or by id', async () => {
    const byName = await ok(kanbanCreateCard, { title: 'By name', space: 'beta' }, hub())
    const byId = await ok(kanbanCreateCard, { title: 'By id', space: 'space-beta' }, hub())
    const board = new KanbanService(() => B)
    expect((await board.getCard(byName.taskId))?.title).toBe('By name')
    expect((await board.getCard(byId.taskId))?.title).toBe('By id')
    expect(await kanbanService.getCard(byName.taskId)).toBeNull()
  })

  it('writes the visible space only when named, as a bound call', async () => {
    const card = await ok(kanbanCreateCard, { title: 'Alpha from Hub', space: 'Alpha' }, hub())
    await ok(kanbanMoveCard, { taskId: card.taskId, status: 'in-progress', space: 'Alpha' }, hub())
    expect((await kanbanService.getCard(card.taskId))?.status).toBe('in-progress')
  })

  it('fails an ambiguous name with the matches', async () => {
    const result = await run(kanbanListCards, { space: 'TWIN' }, hub())
    expect(result.isError).toBe(true)
    expect(result.content).toContain('More than one space is called "TWIN"')
    expect(result.content).toContain('space-dup-1')
    expect(result.content).toContain('space-dup-2')
  })

  it('fails an unknown name with the list', async () => {
    const result = await run(kanbanListCards, { space: 'Delta' }, hub())
    expect(result.isError).toBe(true)
    expect(result.content).toContain('No space is called "Delta"')
    expect(result.content).toContain('Beta (id space-beta, live)')
  })
})

describe('inactive spaces (H33)', () => {
  it("reads an inactive project's board and wiki from its files", async () => {
    const cards = await ok(kanbanListCards, { space: 'Gamma' }, hub())
    expect(cards.map((c: { title: string }) => c.title)).toEqual(['Gamma card'])
    const doc = await ok(wikiRead, { name: 'gamma-notes', space: 'Gamma' }, hub())
    expect(doc.body).toContain('inactive notes')
  })

  it("reads an inactive workspace through its file's PM root", async () => {
    const cards = await ok(kanbanListCards, { space: 'Team' }, hub())
    expect(cards.map((c: { title: string }) => c.title)).toEqual(['Workspace card'])
  })

  it("won't write an inactive space", async () => {
    const before = await titles(C)
    const card = await run(kanbanCreateCard, { title: 'No', space: 'Gamma' }, hub())
    const doc = await run(wikiCreate, { title: 'No', space: 'Gamma' }, hub())
    expect(card.isError && doc.isError).toBe(true)
    expect(card.content).toContain("Gamma isn't open")
    expect(await titles(C)).toEqual(before)
  })
})

describe('no deletes or window tools from the Hub (H32)', () => {
  it('refuses delete and open-card in Hub scope', async () => {
    const card = await new KanbanService(() => B).createCard({ title: 'Keep me', status: 'todo' })
    for (const tool of [kanbanDeleteCard, openCard]) {
      const result = await run(tool, { taskId: card.taskId, space: 'Beta' }, hub())
      expect(result.isError).toBe(true)
      expect(result.content).toContain("isn't available in a Hub chat")
    }
    expect(await new KanbanService(() => B).getCard(card.taskId)).not.toBeNull()
  })

  it('advertises "space" on space-scoped tools only', () => {
    expect(kanbanCreateCard.inputSchema).toHaveProperty('space')
    expect(wikiRead.inputSchema).toHaveProperty('space')
    expect(kanbanDeleteCard.inputSchema).not.toHaveProperty('space')
  })
})

describe('space chats ignore the argument', () => {
  it('keeps its pinned root', async () => {
    const card = await ok(
      kanbanCreateCard,
      { title: 'Pinned', space: 'Gamma' },
      ctx({ spaceRoot: B })
    )
    expect(await new KanbanService(() => B).getCard(card.taskId)).not.toBeNull()
    expect(await titles(C)).not.toContain('Pinned')
  })
})

describe('chatToolScope', () => {
  it('marks a conversation in the Hub db as Hub scope', () => {
    chatDbRouter.pin(SCRATCH_PROJECT_KEY, ['hub-conv'])
    expect(chatToolScope({ conversationId: 'hub-conv' })).toEqual({ hub: true })
  })

  it('pins a space chat to its space', () => {
    chatDbRouter.pin(B, ['beta-conv'])
    expect(chatToolScope({ conversationId: 'beta-conv' })).toEqual({ spaceRoot: B, hub: false })
  })

  it('never gives a bound run Hub scope', () => {
    chatDbRouter.pin(SCRATCH_PROJECT_KEY, ['run-conv'])
    expect(chatToolScope({ conversationId: 'run-conv', projectRoot: B })).toEqual({
      hub: false
    })
  })
})

describe('gateHub (H31)', () => {
  const g = (overrides: Partial<KleronToolGateInput>): KleronToolGateInput => ({
    nativeInteractionTools: false,
    transport: 'stream-session',
    planFlow: 'emulated',
    taskSource: 'mcp',
    planFlowEnabled: true,
    kanbanEnabled: true,
    workstreamsEnabled: false,
    wikiEnabled: true,
    delegatorEnabled: false,
    routerEnabled: false,
    routePreviewToolEnabled: false,
    artifactsEnabled: true,
    previewEnabled: true,
    previewControlEnabled: true,
    previewAllowEvaluate: false,
    previewAllowInput: false,
    ...overrides
  })

  it('is true only for a Hub-scope chat', () => {
    expect(gateHub(g({ hub: true }))).toBe(true)
    expect(gateHub(g({}))).toBe(false)
  })

  it('ignores the feature toggles, so it ships in every mode (H14)', () => {
    expect(
      gateHub(g({ hub: true, kanbanEnabled: false, wikiEnabled: false, workstreamsEnabled: false }))
    ).toBe(true)
  })
})

describe('Hub vault fallback for wiki and artifacts', () => {
  it('defaults wiki tools to the Hub vault when space is omitted in Hub chat', async () => {
    const slug = `hub-vault-test-${Date.now()}`
    try {
      const created = await ok(
        wikiCreate,
        { title: 'Hub Scratch', name: slug, body: 'global hub note' },
        hub()
      )
      expect(created.name).toBe(slug)
      const read = await ok(wikiRead, { name: slug }, hub())
      expect(read.body).toContain('global hub note')
      const list = await ok(wikiList, {}, hub())
      expect(list.some((d: { name: string }) => d.name === slug)).toBe(true)
      // Must never have leaked into the visible space (Alpha).
      expect(await new WikiService(() => A).read(slug)).toBeNull()
    } finally {
      await hubVaultService.deleteWiki(slug)
    }
  })

  it('defaults kleron_create_artifact to the Hub vault when space is omitted in Hub chat', async () => {
    const src = join(root, 'hub-art.html')
    writeFileSync(src, '<p>hub artifact</p>')
    let createdId: string | null = null
    try {
      const res = await ok(createArtifact, { type: 'html', title: 'Hub Widget', path: src }, hub())
      createdId = res.id
      expect(res.openRequested).toBe(false)
      expect(hubVaultService.readArtifact(res.id)?.content).toBe('<p>hub artifact</p>')
    } finally {
      if (createdId) hubVaultService.deleteArtifact(createdId)
    }
  })
})
