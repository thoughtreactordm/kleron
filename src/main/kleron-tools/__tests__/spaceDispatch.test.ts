import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// A Hub chat dispatches work into a space with kleron_space_dispatch (returns the chat id at once)
// and reads how it went with kleron_space_result. The window side is a fake backend here; the
// status logic is real.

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
import { KanbanService } from '../../services/KanbanService'
import type { SpaceEntry, SpaceStatusReport } from '../../../shared/spaces'
import type { Conversation } from '../../../shared/chatDb'
import type { KleronToolContext } from '../core'
import { gateHub, gateHubDispatch } from '../gate'
import { setSpaceEntriesSource, setSpaceStatusReports } from '../spaces'
import {
  DISPATCH_START_GRACE_MS,
  dispatchReport,
  dispatchStatusSnapshot,
  setHubChatsBackend,
  spaceDispatch,
  spaceResult,
  type DispatchedChat,
  type HubDispatchInput
} from '../hub'
import { KLERON_TOOLS } from '../index'

let root: string
let A: string
let C: string
let alphaId: string
let entries: SpaceEntry[]
let dispatched: HubDispatchInput[]
let chats: Map<string, DispatchedChat>

const hubCtx: KleronToolContext = {
  conversationId: 'hub-conv',
  brand: 'claude',
  hub: true,
  emit: () => {},
  requestDecision: async () => ({ requestId: 'test', behavior: 'allow' })
}

const entry = (id: string, name: string, path: string): SpaceEntry => ({
  id,
  kind: 'project',
  name,
  location: { type: 'local', path },
  pinned: false,
  lastOpened: '2026-11-15T00:00:00.000Z'
})

function conversation(id: string, extra: Partial<Conversation> = {}): Conversation {
  return {
    id,
    title: 'Fix the flaky test',
    pinned: false,
    agentIcon: '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    sessionIds: null,
    titleManuallySet: false,
    composerSelection: null,
    cwd: '/tmp',
    origin: { kind: 'hub', conversationId: 'hub-conv' },
    ...extra
  }
}

function chat(
  id: string,
  messages: DispatchedChat['messages'],
  extra: Partial<Conversation> = {},
  spaceId: string | null = 'space-alpha'
): DispatchedChat {
  return { conversation: conversation(id, extra), spaceId, spaceName: 'Alpha', messages }
}

const report = (extra: Partial<SpaceStatusReport>): SpaceStatusReport => ({
  id: 'space-alpha',
  status: 'idle',
  attention: [],
  agents: [],
  devServers: [],
  ...extra
})

async function result(chatId: string): Promise<Record<string, unknown>> {
  const out = await spaceResult.handler({ chatId }, hubCtx)
  expect(out.isError, out.content).toBe(false)
  return JSON.parse(out.content) as Record<string, unknown>
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'kleron-space-dispatch-'))
  A = join(root, 'alpha')
  C = join(root, 'gamma')
  for (const p of [A, C]) await new KanbanService(() => p).init()
})

afterAll(() => rmSync(root, { recursive: true, force: true }))

beforeEach(() => {
  alphaId = showOnlyFolder(A)!
  entries = [entry(alphaId, 'Alpha', A), entry('space-gamma', 'Gamma', C)]
  setSpaceEntriesSource(() => entries)
  setSpaceStatusReports([])
  dispatched = []
  chats = new Map()
  setHubChatsBackend({
    async dispatch(input) {
      dispatched.push(input)
      return {
        ok: true,
        chatId: 'chat-1',
        agent: 'Claude Sonnet',
        worktree: input.worktree !== false,
        woke: input.entry.id === 'space-gamma'
      }
    },
    read: (id) => chats.get(id) ?? null
  })
})

describe('kleron_space_dispatch (WS35-24)', () => {
  it("is registered and Hub-only, and dispatch isn't in a Familiar's thread", () => {
    expect(KLERON_TOOLS).toContain(spaceDispatch)
    expect(KLERON_TOOLS).toContain(spaceResult)
    expect(spaceDispatch.gate).toBe(gateHubDispatch)
    expect(spaceResult.gate).toBe(gateHub)
    const hub = { hub: true } as Parameters<typeof gateHub>[0]
    expect(gateHubDispatch(hub)).toBe(true)
    expect(gateHubDispatch({ ...hub, squadThread: true })).toBe(false)
  })

  it('returns the chat id at once, with no worktree unless asked', async () => {
    const out = await spaceDispatch.handler({ space: 'Alpha', prompt: 'Fix the test' }, hubCtx)
    expect(out.isError, out.content).toBe(false)
    expect(JSON.parse(out.content)).toMatchObject({
      chatId: 'chat-1',
      space: 'Alpha',
      spaceId: alphaId,
      agent: 'Claude Sonnet',
      worktree: false
    })
    expect(dispatched[0]).toMatchObject({
      origin: { kind: 'hub', conversationId: 'hub-conv' },
      prompt: 'Fix the test',
      worktree: false
    })
    expect(dispatched[0].entry.id).toBe(alphaId)
  })

  it('passes a named brand, model and worktree through', async () => {
    await spaceDispatch.handler(
      { space: alphaId, prompt: 'p', agent: 'openai', model: 'gpt-5.3-codex', worktree: true },
      hubCtx
    )
    expect(dispatched[0]).toMatchObject({ agent: 'openai', model: 'gpt-5.3-codex', worktree: true })
  })

  it('dispatches into an inactive space, which the backend wakes', async () => {
    const out = await spaceDispatch.handler({ space: 'Gamma', prompt: 'p' }, hubCtx)
    expect(JSON.parse(out.content)).toMatchObject({ space: 'Gamma', woke: true })
  })

  it('fails with the spaces listed for an unknown space', async () => {
    const out = await spaceDispatch.handler({ space: 'Nope', prompt: 'p' }, hubCtx)
    expect(out.isError).toBe(true)
    expect(out.content).toContain('No space is called "Nope"')
    expect(out.content).toContain('Alpha')
    expect(dispatched).toHaveLength(0)
  })

  it("reports the backend's refusal", async () => {
    setHubChatsBackend({
      dispatch: async () => ({ ok: false, error: 'Alpha is open in another Kleron window.' }),
      read: () => null
    })
    const out = await spaceDispatch.handler({ space: 'Alpha', prompt: 'p' }, hubCtx)
    expect(out.isError).toBe(true)
    expect(out.content).toBe('Alpha is open in another Kleron window.')
  })

  it('forces an isolated mission worktree and tags origin when missionId is provided, even if worktree is false', async () => {
    const out = await spaceDispatch.handler(
      {
        space: 'Alpha',
        prompt: 'Implement persistence',
        worktree: false,
        missionId: 'Ship Hub 2',
        milestoneId: 'SQLite & Dispatch',
        cardId: 'WS73-5'
      },
      hubCtx
    )
    expect(out.isError, out.content).toBe(false)
    expect(dispatched[0]).toMatchObject({
      origin: {
        kind: 'hub',
        conversationId: 'hub-conv',
        missionId: 'Ship Hub 2',
        milestoneId: 'SQLite & Dispatch'
      },
      missionId: 'Ship Hub 2',
      milestoneId: 'SQLite & Dispatch',
      cardId: 'WS73-5',
      worktree: { branch: 'mission/ship-hub-2/sqlite-dispatch' }
    })
    expect(JSON.parse(out.content)).toMatchObject({ worktree: true })
  })
})

describe('kleron_space_result (WS35-24)', () => {
  it('is done with the final reply', async () => {
    chats.set(
      'chat-1',
      chat('chat-1', [
        { role: 'user', content: 'Fix the test' },
        { role: 'agent', content: 'Looking.' },
        { role: 'agent', content: 'Fixed: the timer was not mocked.' }
      ])
    )
    expect(await result('chat-1')).toMatchObject({
      chatId: 'chat-1',
      space: 'Alpha',
      status: 'done',
      reply: 'Fixed: the timer was not mocked.'
    })
  })

  it('is running while the window reports its turn, with the step', async () => {
    chats.set('chat-1', chat('chat-1', [{ role: 'user', content: 'p' }]))
    setSpaceStatusReports([
      report({ agents: [{ name: 'Fix', step: 'Editing a.ts', conversationId: 'chat-1' }] })
    ])
    expect(await result('chat-1')).toMatchObject({ status: 'running', detail: 'Editing a.ts' })
  })

  it('needs you while a prompt of its waits in the inbox', async () => {
    chats.set('chat-1', chat('chat-1', [{ role: 'user', content: 'p' }]))
    setSpaceStatusReports([
      report({
        agents: [{ name: 'Fix', step: 'Bash', conversationId: 'chat-1' }],
        attention: [
          {
            kind: 'permission',
            label: 'Claude wants to run Bash',
            createdAt: Date.now(),
            context: 'Fix',
            conversationId: 'chat-1'
          }
        ]
      })
    ])
    expect(await result('chat-1')).toMatchObject({
      status: 'needs-you',
      detail: 'Claude wants to run Bash'
    })
  })

  it('is failed when the reply ends on an error', async () => {
    chats.set(
      'chat-1',
      chat('chat-1', [
        { role: 'user', content: 'p' },
        {
          role: 'agent',
          content: 'Partial',
          parts: [
            { type: 'text', text: 'Partial' },
            { type: 'error', text: 'Rate limited' }
          ]
        }
      ])
    )
    expect(await result('chat-1')).toMatchObject({ status: 'failed', error: 'Rate limited' })
  })

  it('reads the reply to the latest prompt, not an older one', () => {
    const c = chat('chat-1', [
      { role: 'user', content: 'first' },
      { role: 'agent', content: 'old answer' },
      { role: 'user', content: 'follow-up' }
    ])
    expect(dispatchReport(c, null).status).toBe('running')
  })

  it('counts a silent chat as starting, then failed', () => {
    const now = Date.now()
    const c = chat('chat-1', [{ role: 'user', content: 'p' }], { updatedAt: now })
    expect(dispatchReport(c, null, now + 1000)).toEqual({ status: 'running', detail: 'starting' })
    expect(dispatchReport(c, null, now + DISPATCH_START_GRACE_MS + 1).status).toBe('failed')
  })

  it('refuses a chat that was not dispatched from the Hub, and an unknown one', async () => {
    chats.set('chat-2', chat('chat-2', [], { origin: null }))
    const own = await spaceResult.handler({ chatId: 'chat-2' }, hubCtx)
    expect(own.isError).toBe(true)
    expect(own.content).toContain("wasn't dispatched from the Hub")
    const missing = await spaceResult.handler({ chatId: 'nope' }, hubCtx)
    expect(missing.isError).toBe(true)
  })

  it("gives the dispatch card main's read of a chat (WS35-25)", () => {
    chats.set(
      'chat-1',
      chat('chat-1', [
        { role: 'user', content: 'p' },
        { role: 'agent', content: 'x', parts: [{ type: 'error', text: 'Boom' }] }
      ])
    )
    expect(dispatchStatusSnapshot('chat-1')).toEqual({
      status: 'failed',
      spaceId: 'space-alpha',
      error: 'Boom'
    })
    chats.set('chat-2', chat('chat-2', [], { origin: null }))
    expect(dispatchStatusSnapshot('chat-2')).toBeNull()
    expect(dispatchStatusSnapshot('nope')).toBeNull()
  })
})
