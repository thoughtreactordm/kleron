// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { StreamEvent } from '../../../shared/streamEvents'

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  settings: {} as Record<string, unknown>,
  events: [] as unknown[],
  args: [] as string[][],
  alive: [] as boolean[],
  chat: null as unknown
}))

vi.mock('electron', () => ({
  app: { getVersion: () => '9.9.9', getPath: () => '/tmp' },
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => h.handlers.set(channel, fn)
  }
}))
vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) => h.settings[key],
    set: (key: string, value: unknown) => void (h.settings[key] = value)
  }
}))
vi.mock('../../services/windowBroadcast', () => ({
  broadcast: () => {},
  queueBroadcast: (_channel: string, event: unknown) => h.events.push(event)
}))
vi.mock('../../services/sessionMcp', () => ({
  releaseSessionMcp: () => {},
  bindAcpSessionMcp: async () => ({
    server: { type: 'http', name: 'kleron', url: 'http://127.0.0.1:1/mcp', headers: [] },
    release: () => {}
  })
}))
vi.mock('../../services/CapabilityService', async (original) => ({
  ...(await original<typeof import('../../services/CapabilityService')>()),
  cachedCapabilities: () => ({ 'cli.muse': { version: '1.5.4' } })
}))
vi.mock('../../services/KleronMcpService', () => ({
  kleronMcpService: { sessionRequestCount: () => 0 }
}))
vi.mock('../../services/requestKleronDecision', () => ({ requestKleronDecision: vi.fn() }))
vi.mock('../../kleron-tools/modeSteer', () => ({ sessionSteer: () => null }))
vi.mock('../../services/projectState', async (original) => ({
  ...(await original<typeof import('../../services/projectState')>()),
  getAdditionalWorkspaceDirs: () => []
}))
vi.mock('../../services/chatDbRouting', () => ({ chatDbRouter: { projectFor: () => '/pm' } }))
vi.mock('../../services/ChatDatabase', () => ({ getConversation: () => h.chat }))
// The fake agent is imported on the first spawn: it imports the session, which imports this module.
vi.mock('../../adapters/acp/acpProcess', () => ({
  spawnAcpProcess: async ({ args }: { args: string[] }) => {
    const at = h.args.push(args) - 1
    h.alive.push(true)
    const { createFakeAcpAgent } = await import('../../adapters/kiro/__tests__/fakeAcpAgent')
    const muse = await import('../../adapters/muse/__tests__/sessionHarness')
    const answer = muse.update(muse.SESSION_ID, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'hi' }
    })
    const agent = createFakeAcpAgent({
      fixture: [
        ...muse.initializeEntries(),
        ...muse.openExchange(at === 0 ? 'session/new' : 'session/load'),
        ...muse.promptExchange(3, [answer])
      ]
    })
    return {
      stream: agent.clientStream,
      exited: new Promise(() => {}),
      stderrTail: () => [],
      terminate: async () => {
        h.alive[at] = false
        agent.connection.close()
        return { code: 0, signal: null }
      }
    }
  }
}))

import { until } from '../../adapters/muse/__tests__/sessionHarness'
import { museAcpSession } from '../../adapters/muse/session'
import { registerMuseHandlers } from '../museHandlers'

let home: string
let folder: string

const warnings = (): StreamEvent[] =>
  (h.events as StreamEvent[]).filter((e) => e.type === 'agent:warning')
const ends = (): number => (h.events as StreamEvent[]).filter((e) => e.type === 'turn:end').length
const trust = (conversationId: string, shownFolder = folder): unknown =>
  h.handlers.get('muse:trustFolder')!({}, { conversationId, shownFolder })

function decideInMuse(decision: string): void {
  mkdirSync(join(home, 'muse'), { recursive: true })
  const projects = { [folder]: { decision } }
  writeFileSync(join(home, 'muse', 'trust.json'), JSON.stringify({ projects }))
}

async function firstTurn(id: string, cwd = folder): Promise<void> {
  await museAcpSession.start({ conversationId: id, cwd })
  museAcpSession.sendUser(id, 'ping')
  await until(() => ends() === 1)
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'muse-home-'))
  folder = mkdtempSync(join(tmpdir(), 'muse-folder-'))
  vi.stubEnv('XDG_CONFIG_HOME', home)
  h.settings = {
    'muse.trustedFolders': [],
    'muse.turnTimeoutMs': 60_000,
    'muse.idleTimeoutMinutes': 30
  }
  h.events = []
  h.args = []
  h.alive = []
  h.chat = null
  registerMuseHandlers()
})

afterEach(() => {
  museAcpSession.stopAll()
  vi.unstubAllEnvs()
  rmSync(home, { recursive: true, force: true })
  rmSync(folder, { recursive: true, force: true })
})

describe('muse:trustFolder', () => {
  it("saves the running chat's folder, and its next message starts Muse trusting it", async () => {
    await firstTurn('c1')
    expect(h.args).toEqual([['acp']])
    expect(warnings()).toMatchObject([{ warningAction: { kind: 'trust-muse-folder', folder } }])

    expect(await trust('c1')).toEqual({ ok: true, folder })
    expect(h.settings['muse.trustedFolders']).toEqual([folder])
    expect(h.alive).toEqual([false])
    expect(museAcpSession.isAlive('c1')).toBe(true)

    museAcpSession.sendUser('c1', 'again')
    await until(() => h.args.length === 2)
    expect(h.args[1]).toEqual(['acp', '--trust-workspace'])
  })

  it('trusts the whole project from a chat in a worktree, so a second worktree never asks', async () => {
    const project = realpathSync.native(folder)
    const git = (...args: string[]): Buffer => execFileSync('git', ['-C', project, ...args])
    git('init', '-q')
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'one')
    const [one, two] = ['one', 'two'].map((name) => join(project, '.claude', name))
    git('worktree', 'add', '-q', '--detach', one)
    git('worktree', 'add', '-q', '--detach', two)

    await firstTurn('w1', one)
    expect(warnings()).toMatchObject([{ warningAction: { folder: project } }])
    expect(await h.handlers.get('muse:folderToTrust')!({}, { conversationId: 'w1' })).toEqual({
      ok: true,
      folder: project
    })
    expect(await trust('w1', project)).toEqual({ ok: true, folder: project })
    expect(h.settings['muse.trustedFolders']).toEqual([project])

    // The fake agent only answers `session/new` on its first spawn.
    h.args = []
    await museAcpSession.start({ conversationId: 'w2', cwd: two })
    expect(h.args).toEqual([['acp', '--trust-workspace']])
  })

  it('offers no button for a folder refused in Muse, and refuses to trust it', async () => {
    decideInMuse('untrusted')
    await firstTurn('c2')
    expect(warnings()).toHaveLength(1)
    expect(warnings()[0].message).toContain('you told Muse not to trust this folder')
    expect(warnings()[0].warningAction).toBeUndefined()
    expect(await trust('c2')).toMatchObject({
      ok: false,
      error: expect.stringContaining('run `muse`')
    })
    expect(h.settings['muse.trustedFolders']).toEqual([])
    expect(h.alive).toEqual([true])
  })

  it('reads the folder of a chat that is not running from its saved record', async () => {
    h.chat = { cwd: '/elsewhere', placement: { cwd: folder } }
    expect(await trust('c3', '/elsewhere')).toMatchObject({ ok: false })
    expect(await trust('c3')).toEqual({ ok: true, folder })
  })

  it('answers with the reason when the setting cannot be saved', async () => {
    h.chat = { cwd: folder, placement: null }
    Object.freeze(h.settings)
    expect(await trust('c4')).toMatchObject({ ok: false, error: expect.any(String) })
  })
})

describe('muse:untrustFolder', () => {
  it('forgets the folder and ends the idle process that trusted it', async () => {
    h.settings['muse.trustedFolders'] = [folder]
    await firstTurn('c5')
    expect(h.args).toEqual([['acp', '--trust-workspace']])
    expect(await h.handlers.get('muse:untrustFolder')!({}, { folder })).toEqual({
      ok: true,
      folder
    })
    expect(h.settings['muse.trustedFolders']).toEqual([])
    expect(h.alive).toEqual([false])
  })
})
