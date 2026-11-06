import { EventEmitter } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

// Cursor's per-turn session as a Familiar run drives it (WS31-82): a steer that
// lands while the turn's process is still exiting waits for it, and a resume of
// a chat Cursor no longer has starts fresh and says so.

interface FakeProc extends EventEmitter {
  args: string[]
  stdout: EventEmitter
  stderr: EventEmitter
  stdin: { write: () => boolean; end: () => void }
  kill: () => boolean
  exit(): void
}
const procs: FakeProc[] = []

vi.mock('child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('child_process')>()),
  spawn: (_command: string, args: string[]) => {
    const proc = new EventEmitter() as FakeProc
    Object.assign(proc, {
      args: [...args],
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      stdin: { write: () => true, end: () => {} },
      kill: () => true,
      exit: () => proc.emit('close', 0, null)
    })
    procs.push(proc)
    return proc
  }
}))
// Spawn `agent` as named: on a host with Cursor installed, Windows resolves its
// `.cmd` shim to `node <index.js> ...`, which would prefix the argv under test.
vi.mock('../../../platform/executable', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/executable')>()),
  resolveSpawnTarget: (command: string, args: string[]) => ({ command, args })
}))
vi.mock('../../../services/windowBroadcast', () => ({
  broadcast: () => {},
  onBroadcast: () => () => {}
}))
vi.mock('../../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) => (key === 'chat.claudeSessionIdleTimeoutMinutes' ? 30 : false)
  }
}))
vi.mock('../../../services/KleronMcpService', () => ({
  kleronMcpService: { revokeByConversation: () => {} }
}))
vi.mock('../../../services/KleronMcpInteractionBroker', () => ({
  kleronMcpInteractionBroker: { hasPendingFor: () => false }
}))
vi.mock('../../../services/StreamParserService', () => ({
  streamParserService: {
    attach: () => {},
    detach: () => {},
    feed: () => {},
    feedStderr: () => {},
    completeStaleTurn: () => {}
  }
}))
vi.mock('../../../kleron-tools/modeSteer', () => ({ currentExperienceModeSteer: () => null }))
vi.mock('../../../services/gateHook', () => ({ openGateHook: async () => null }))

const { CursorExecSession } = await import('../session')

const sessions: InstanceType<typeof CursorExecSession>[] = []
afterEach(() => {
  for (const s of sessions) s.stopAll()
  sessions.length = 0
  procs.length = 0
  vi.unstubAllEnvs()
})

function newSession(): InstanceType<typeof CursorExecSession> {
  const s = new CursorExecSession()
  sessions.push(s)
  return s
}

describe('CursorExecSession (WS31-82)', () => {
  it("holds a prompt sent while the turn's process is still running, then resumes with it", async () => {
    const session = newSession()
    const cwd = mkdtempSync(join(tmpdir(), 'cursor-wt-'))
    await session.start({ conversationId: 'c1', cwd })
    expect(session.sendUser('c1', 'do the card')).toBe(true)
    procs[0].stdout.emit(
      'data',
      Buffer.from(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'chat-1' }) + '\n')
    )
    // The turn's result came, so the run steers; the process hasn't exited yet.
    expect(session.sendUser('c1', 'Also run the tests.')).toBe(true)
    expect(procs).toHaveLength(1)
    procs[0].exit()
    expect(procs).toHaveLength(2)
    expect(procs[1].args.slice(0, 2)).toEqual(['--resume', 'chat-1'])
    expect(procs[1].args.at(-1)).toBe('Also run the tests.')
  })

  it("starts fresh when Cursor's chat store has no chat for the resume id", async () => {
    const config = mkdtempSync(join(tmpdir(), 'cursor-config-'))
    vi.stubEnv('CURSOR_CONFIG_DIR', config)
    const cwd = mkdtempSync(join(tmpdir(), 'cursor-wt-'))
    const project = createHash('md5').update(cwd).digest('hex')
    mkdirSync(join(config, 'chats', project, 'chat-kept'), { recursive: true })
    const session = newSession()

    await session.start({ conversationId: 'kept', cwd, resumeSessionId: 'chat-kept' })
    expect(session.lostResume('kept')).toBe(false)
    expect(session.getSessionId('kept')).toBe('chat-kept')

    await session.start({ conversationId: 'gone', cwd, resumeSessionId: 'chat-gone' })
    expect(session.lostResume('gone')).toBe(true)
    session.sendUser('gone', 'the whole thread')
    expect(procs[0].args).not.toContain('--resume')
  })

  it("resumes as asked when it can't find Cursor's chat store at all", async () => {
    vi.stubEnv('CURSOR_CONFIG_DIR', join(tmpdir(), 'no-such-cursor-config'))
    const session = newSession()
    const cwd = mkdtempSync(join(tmpdir(), 'cursor-wt-'))
    await session.start({ conversationId: 'c', cwd, resumeSessionId: 'chat-1' })
    expect(session.lostResume('c')).toBe(false)
    session.sendUser('c', 'go on')
    expect(procs[0].args.slice(0, 2)).toEqual(['--resume', 'chat-1'])
  })

  it('finds the chat store where the CLI keeps it without CURSOR_CONFIG_DIR', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'cursor-wt-'))
    const project = createHash('md5').update(cwd).digest('hex')
    const session = newSession()
    vi.stubEnv('CURSOR_CONFIG_DIR', ' ')

    // $XDG_CONFIG_HOME/cursor when that is set.
    const xdg = mkdtempSync(join(tmpdir(), 'cursor-xdg-'))
    vi.stubEnv('XDG_CONFIG_HOME', xdg)
    mkdirSync(join(xdg, 'cursor', 'chats', project), { recursive: true })
    await session.start({ conversationId: 'xdg', cwd, resumeSessionId: 'chat-gone' })
    expect(session.lostResume('xdg')).toBe(true)

    // Otherwise ~/.cursor, on every platform (homedir reads HOME, or USERPROFILE on Windows).
    const home = mkdtempSync(join(tmpdir(), 'cursor-home-'))
    vi.stubEnv('XDG_CONFIG_HOME', '')
    vi.stubEnv('HOME', home)
    vi.stubEnv('USERPROFILE', home)
    mkdirSync(join(home, '.cursor', 'chats', project), { recursive: true })
    await session.start({ conversationId: 'home', cwd, resumeSessionId: 'chat-gone' })
    expect(session.lostResume('home')).toBe(true)
  })
})
