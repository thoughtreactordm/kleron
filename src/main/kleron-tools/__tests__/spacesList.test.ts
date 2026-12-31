import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// `kleron_spaces_list` answers "what's live?" and "what's blocking X?" alone, from the registry,
// main's live set, the window's status reports, the boards and the branches.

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
vi.mock('../../services/ChatDatabase', () => ({
  getChatDatabase: () => {
    throw new Error('not in tests')
  },
  searchMessages: () => [],
  hashProjectPath: (projectPath: string) => projectPath
}))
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
// Each folder's branch; a folder missing here isn't a repo.
const branches = new Map<string, string>()
vi.mock('../../git/gitService', () => ({
  createGit: (dir: string) => ({
    revparse: async () => {
      const branch = branches.get(dir)
      if (!branch) throw new Error('fatal: not a git repository')
      return `${branch}\n`
    }
  })
}))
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
import { KanbanService } from '../../services/KanbanService'
import type { SpaceEntry, SpaceStatusReport } from '../../../shared/spaces'
import type { KleronToolContext } from '../core'
import { setSpaceEntriesSource, setSpaceStatusReports } from '../spaces'
import { spacesList } from '../hub'
import { KLERON_TOOLS } from '../index'

let root: string
let A: string // visible, needs you
let B: string // live, hidden, running
let C: string // inactive
let S: string // suspended
let entries: SpaceEntry[]
let alphaId: string

const entry = (
  id: string,
  name: string,
  path: string,
  extra: Partial<SpaceEntry> = {}
): SpaceEntry => ({
  id,
  kind: 'project',
  name,
  location: { type: 'local', path },
  pinned: false,
  lastOpened: '2026-11-15T00:00:00.000Z',
  ...extra
})

const hubCtx: KleronToolContext = {
  conversationId: 'hub-conv',
  brand: 'claude',
  hub: true,
  emit: () => {},
  requestDecision: async () => ({ requestId: 'test', behavior: 'allow' })
}

type Listed = Record<string, unknown> & { id: string; name: string }

async function list(): Promise<Listed[]> {
  const result = await spacesList.handler({}, hubCtx)
  expect(result.isError, result.content).toBe(false)
  return (JSON.parse(result.content) as { spaces: Listed[] }).spaces
}
const byName = (spaces: Listed[], name: string): Listed => spaces.find((s) => s.name === name)!

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'kleron-spaces-list-'))
  A = join(root, 'alpha')
  B = join(root, 'beta')
  C = join(root, 'gamma')
  S = join(root, 'sigma')
  for (const p of [A, B, C, S]) await new KanbanService(() => p).init()
  const a = new KanbanService(() => A)
  await a.createCard({ title: 'One', status: 'todo' })
  await a.createCard({ title: 'Two', status: 'todo' })
  await a.createCard({ title: 'Three', status: 'in-review' })
  await new KanbanService(() => C).createCard({ title: 'Gamma', status: 'in-progress' })
  branches.set(A, 'ws35/spaces-list')
  branches.set(C, 'main')
})

afterAll(() => rmSync(root, { recursive: true, force: true }))

beforeEach(() => {
  alphaId = showOnlyFolder(A)!
  openSpace('space-beta', 'project', buildSingleFolderWorkspace(B)!)
  entries = [
    entry(alphaId, 'Alpha', A, { pinned: true, pinOrder: 0 }),
    entry('space-beta', 'Beta', B),
    entry('space-gamma', 'Gamma', C),
    entry('space-sigma', 'Sigma', S, { suspended: true }),
    entry('space-remote', 'Remote', '/srv/remote', {
      location: { type: 'ssh', host: 'homelab.local', path: '/srv/remote' }
    })
  ]
  setSpaceEntriesSource(() => entries)
  const now = Date.now()
  const reports: SpaceStatusReport[] = [
    {
      id: alphaId,
      status: 'needs-you',
      attention: [
        {
          kind: 'permission',
          label: 'Claude wants to run Bash',
          createdAt: now - 4 * 60_000,
          context: 'Fix the tests',
          conversationId: 'conv-a1'
        },
        {
          kind: 'approval',
          label: 'Push ws35/x',
          createdAt: now - 2 * 3600_000,
          context: 'Pip'
        }
      ],
      agents: [],
      devServers: []
    },
    {
      id: 'space-beta',
      status: 'running',
      attention: [],
      agents: [{ name: 'Refactor store', step: 'Editing chat.ts' }],
      devServers: ['vite :5173']
    },
    // A space that is no longer live in main: its stale report is ignored.
    {
      id: 'space-gamma',
      status: 'running',
      attention: [],
      agents: [{ name: 'x', step: 'y' }],
      devServers: []
    }
  ]
  setSpaceStatusReports(reports)
})

describe('kleron_spaces_list (WS35-23)', () => {
  it('is in the registry, Hub-only', () => {
    expect(KLERON_TOOLS).toContain(spacesList)
    expect(spacesList.inputSchema).toEqual({})
  })

  it("answers what's live", async () => {
    const spaces = await list()
    expect(spaces.map((s) => [s.name, s.state])).toEqual([
      ['Alpha', 'live'],
      ['Beta', 'live'],
      ['Gamma', 'inactive'],
      ['Sigma', 'suspended'],
      ['Remote', 'inactive']
    ])
    expect(byName(spaces, 'Alpha')).toMatchObject({
      kind: 'project',
      pinned: true,
      status: 'needs-you'
    })
    expect(byName(spaces, 'Beta')).toMatchObject({
      status: 'running',
      agents: [{ chat: 'Refactor store', step: 'Editing chat.ts' }],
      devServers: ['vite :5173']
    })
    expect(byName(spaces, 'Beta').pinned).toBeUndefined()
  })

  it("answers what's blocking a space: kind, what, from which chat, age", async () => {
    expect(byName(await list(), 'Alpha').needsYou).toEqual([
      {
        kind: 'permission',
        what: 'Claude wants to run Bash',
        from: 'Fix the tests',
        chatId: 'conv-a1',
        age: '4m'
      },
      { kind: 'approval', what: 'Push ws35/x', from: 'Pip', age: '2h' }
    ])
  })

  it('gives board counts and branches for live and inactive spaces alike', async () => {
    const spaces = await list()
    expect(byName(spaces, 'Alpha')).toMatchObject({
      branch: 'ws35/spaces-list',
      board: { todo: 2, doing: 0, review: 1 }
    })
    expect(byName(spaces, 'Gamma')).toMatchObject({
      branch: 'main',
      board: { todo: 0, doing: 1, review: 0 }
    })
    // Not a repo: no branch field at all.
    expect(byName(spaces, 'Beta').branch).toBeUndefined()
  })

  it('keeps runtime fields to live spaces, and drops stale reports', async () => {
    const gamma = byName(await list(), 'Gamma')
    expect(gamma.status).toBeUndefined()
    expect(gamma.agents).toBeUndefined()
    expect(gamma.needsYou).toBeUndefined()
  })

  it('reads a live space with no report yet as idle', async () => {
    setSpaceStatusReports([])
    const alpha = byName(await list(), 'Alpha')
    expect(alpha.status).toBe('idle')
    expect(alpha.needsYou).toBeUndefined()
  })

  it('marks a space it cannot reach', async () => {
    const remote = byName(await list(), 'Remote')
    expect(remote).toMatchObject({ unreachable: true })
    expect(remote.board).toBeUndefined()
  })

  it('says so when there are no spaces', async () => {
    entries = []
    const result = await spacesList.handler({}, hubCtx)
    expect(JSON.parse(result.content)).toMatchObject({ spaces: [] })
  })
})
