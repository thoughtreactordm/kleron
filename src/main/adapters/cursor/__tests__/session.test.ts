import { EventEmitter } from 'node:events'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

// Cursor's per-turn session as a Familiar run drives it: a steer that lands while the turn's
// process is still exiting waits for it, and a resume of a chat Cursor no longer has starts fresh
// and says so.

interface FakeProc extends EventEmitter {
  args: string[]
  env: Record<string, string | undefined>
  stdout: EventEmitter
  stderr: EventEmitter
  stdin: EventEmitter & { write: (chunk: string) => boolean; end: () => void }
  stdinText: string
  kill: () => boolean
  exit(): void
}
const procs: FakeProc[] = []

vi.mock('child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('child_process')>()),
  spawn: (_command: string, args: string[], opts?: { env?: FakeProc['env'] }) => {
    const proc = new EventEmitter() as FakeProc
    const chunks: string[] = []
    Object.assign(proc, {
      args: [...args],
      env: opts?.env ?? {},
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      stdin: Object.assign(new EventEmitter(), {
        write: (chunk: string) => {
          chunks.push(chunk)
          return true
        },
        end: () => {}
      }),
      kill: () => true,
      exit: () => proc.emit('close', 0, null)
    })
    Object.defineProperty(proc, 'stdinText', {
      get: () => chunks.join('')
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
  queueBroadcast: () => {},
  queueBroadcastText: () => {},
  onBroadcast: () => () => {}
}))
const flags = vi.hoisted(() => ({ mcp: false, userData: '', sandbox: false }))
vi.mock('electron', () => ({ app: { getPath: () => flags.userData } }))
vi.mock('../../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) =>
      key === 'chat.claudeSessionIdleTimeoutMinutes'
        ? 30
        : key === 'agents.mcp.enabled'
          ? flags.mcp
          : key === 'chat.cursorSandbox'
            ? flags.sandbox
            : key === 'kanban.blockShellChecks'
              ? true
              : false
  }
}))
const TOKEN = '0f4e2b8a-6c1d-4e9f-a3b7-5d2c8e1f9a60'
vi.mock('../../../services/KleronMcpService', () => ({
  kleronMcpService: {
    revokeByConversation: () => {},
    issueSession: async () => ({
      url: `http://127.0.0.1:43210/mcp/${TOKEN}`,
      port: 43210,
      sessionToken: TOKEN,
      bearerToken: TOKEN
    })
  }
}))
vi.mock('../../../services/KleronMcpInteractionBroker', () => ({
  kleronMcpInteractionBroker: { hasPendingFor: () => false }
}))
vi.mock('../../../services/StreamParserService', () => ({
  streamParserService: {
    beginTurn: () => {},
    attach: () => {},
    detach: () => {},
    feed: () => {},
    feedStderr: () => {},
    completeStaleTurn: () => {}
  }
}))
vi.mock('../../../kleron-tools/modeSteer', () => ({
  currentExperienceModeSteer: () => null,
  sessionSteer: () => null
}))
const gateMock = vi.hoisted(() => ({
  openGateHook: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => null),
  binding: vi.fn<(root: string, id: string) => unknown>(() => null)
}))
vi.mock('../../../services/gateHook', () => ({
  openGateHook: (...args: unknown[]) => gateMock.openGateHook(...args)
}))
vi.mock('../../../services/TaskWorktreeService', () => ({
  getBindingForConversation: (root: string, id: string) => gateMock.binding(root, id)
}))
vi.mock('../../../services/checks/checksFile', () => ({
  readChecks: () => ({
    status: 'ok',
    checks: [{ name: 'lint', command: 'npm run lint' }]
  })
}))

const { CursorExecSession } = await import('../session')
const { streamParserService } = await import('../../../services/StreamParserService')
const { addFolder } = await import('../../../services/projectState')
const { closeAllSpaces, showOnlyFolder } = await import('../../../services/__tests__/spaceFixtures')

const sessions: InstanceType<typeof CursorExecSession>[] = []
afterEach(() => {
  for (const s of sessions) s.stopAll()
  sessions.length = 0
  procs.length = 0
  vi.unstubAllEnvs()
  flags.mcp = false
  flags.sandbox = false
  gateMock.openGateHook.mockReset().mockResolvedValue(null)
  gateMock.binding.mockReset().mockReturnValue(null)
})

function newSession(): InstanceType<typeof CursorExecSession> {
  const s = new CursorExecSession()
  sessions.push(s)
  return s
}

describe('Cursor chat sandbox (chat.cursorSandbox, retired in WS11-10)', () => {
  it('never passes --sandbox, which --force would void, even with the old setting on', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'cursor-wt-'))
    flags.sandbox = true
    const session = newSession()
    await session.start({ conversationId: 's1', cwd })
    session.sendUser('s1', 'hi')
    expect(procs[0].args).toEqual(expect.arrayContaining(['--force', '--trust']))
    expect(procs[0].args).not.toContain('--sandbox')
  })
})

describe('Cursor chat in a multi-root workspace', () => {
  afterEach(closeAllSpaces)

  it('adds the sibling folders to a chat, but not to a bound or headless run', async () => {
    const site = mkdtempSync(join(tmpdir(), 'cursor-site-'))
    const app = mkdtempSync(join(tmpdir(), 'cursor-app-'))
    showOnlyFolder(app)
    addFolder(site)
    const session = newSession()
    await session.start({ conversationId: 'chat', cwd: site })
    session.sendUser('chat', 'hi')
    expect(procs[0].args[procs[0].args.indexOf('--add-dir') + 1]).toBe(app)

    await session.start({ conversationId: 'bound', cwd: site, projectRoot: app })
    session.sendUser('bound', 'hi')
    await session.start({
      conversationId: 'headless',
      cwd: site,
      permissionHandler: (async () => ({ behavior: 'deny' })) as never
    })
    session.sendUser('headless', 'hi')
    expect(procs).toHaveLength(3)
    for (const proc of procs.slice(1)) expect(proc.args).not.toContain('--add-dir')
  })
})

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
    expect(procs[1].args).not.toContain('Also run the tests.')
    expect(procs[1].stdinText).toBe('Also run the tests.')
  })

  it('survives a CLI that exits before reading its prompt', async () => {
    const session = newSession()
    await session.start({ conversationId: 'epipe', cwd: mkdtempSync(join(tmpdir(), 'cursor-wt-')) })
    session.sendUser('epipe', 'hi')
    expect(() => procs[0].stdin.emit('error', new Error('write EPIPE'))).not.toThrow()
  })

  it('keeps characters that are split across two stdout or stderr chunks', async () => {
    const feeds = [
      vi.spyOn(streamParserService, 'feed'),
      vi.spyOn(streamParserService, 'feedStderr')
    ]
    const session = newSession()
    await session.start({ conversationId: 'utf', cwd: mkdtempSync(join(tmpdir(), 'cursor-wt-')) })
    session.sendUser('utf', 'hi')
    const bytes = Buffer.from('日本')
    for (const stream of [procs[0].stdout, procs[0].stderr]) {
      stream.emit('data', bytes.subarray(0, 4))
      stream.emit('data', bytes.subarray(4))
    }
    for (const feed of feeds) {
      expect(feed.mock.calls.map(([, data]) => data).join('')).toBe('日本')
      feed.mockRestore()
    }
  })

  it('enforces native Plan mode (--plan without --force) and switches back cleanly', async () => {
    const session = newSession()
    const cwd = mkdtempSync(join(tmpdir(), 'cursor-wt-'))
    await session.start({ conversationId: 'plan-1', cwd })

    expect(session.setPermissionMode('plan-1', 'plan')).toBe(true)
    session.sendUser('plan-1', 'design the refactor')
    expect(procs[0].args).toContain('--plan')
    expect(procs[0].args).toContain('--trust')
    expect(procs[0].args).not.toContain('--force')
    expect(procs[0].stdinText).toBe('design the refactor')

    procs[0].exit()
    expect(session.setPermissionMode('plan-1', 'bypassPermissions')).toBe(true)
    session.sendUser('plan-1', 'now implement it')
    expect(procs[1].args).toContain('--force')
    expect(procs[1].args).not.toContain('--plan')

    expect(session.setPermissionMode('missing-session', 'plan')).toBe(false)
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

describe('Kleron MCP outside the working tree (WS38-3)', () => {
  const legacy = { url: `http://127.0.0.1:41234/mcp/${TOKEN}` }
  const mcpJson = (cwd: string): string => join(cwd, '.cursor', 'mcp.json')
  const writeMcpJson = (cwd: string, value: unknown): void => {
    mkdirSync(join(cwd, '.cursor'), { recursive: true })
    writeFileSync(mcpJson(cwd), JSON.stringify(value))
  }

  it('passes a token-free plugin dir and carries the URL in the spawn env', async () => {
    flags.mcp = true
    flags.userData = mkdtempSync(join(tmpdir(), 'kleron-userdata-'))
    const cwd = mkdtempSync(join(tmpdir(), 'cursor-wt-'))
    const session = newSession()
    await session.start({ conversationId: 'm', cwd })
    session.sendUser('m', 'hi')

    const dir = join(flags.userData, 'cursor-plugins', 'kleron-mcp')
    const args = procs[0].args
    expect(args).toContain('--approve-mcps')
    expect(args[args.indexOf('--plugin-dir') + 1]).toBe(dir)
    expect(procs[0].env.KLERON_MCP_URL).toBe(`http://127.0.0.1:43210/mcp/${TOKEN}`)
    expect(args.join(' ')).not.toContain(TOKEN)

    const plugin = readFileSync(join(dir, 'mcp.json'), 'utf-8')
    expect(plugin).not.toContain(TOKEN)
    expect(existsSync(join(dir, '.cursor-plugin', 'plugin.json'))).toBe(true)
    // Nothing lands in the project, during the chat or after it.
    expect(existsSync(join(cwd, '.cursor'))).toBe(false)
    session.stop('m', 'model-switch')
    expect(existsSync(join(cwd, '.cursor'))).toBe(false)
  })

  it('puts the plugin back before a turn if it was cleared', async () => {
    flags.mcp = true
    flags.userData = mkdtempSync(join(tmpdir(), 'kleron-userdata-'))
    const session = newSession()
    await session.start({ conversationId: 'r', cwd: mkdtempSync(join(tmpdir(), 'cursor-wt-')) })
    const file = join(flags.userData, 'cursor-plugins', 'kleron-mcp', 'mcp.json')
    writeFileSync(file, 'stale')
    session.sendUser('r', 'hi')
    expect(readFileSync(file, 'utf-8')).toContain('${env:KLERON_MCP_URL}')
  })

  it("sweeps an earlier Kleron's token entry, keeping the user's servers", async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'cursor-wt-'))
    writeMcpJson(cwd, { mcpServers: { kleron: legacy, linear: { url: 'https://mcp.linear.app' } } })
    await newSession().start({ conversationId: 's1', cwd })
    expect(JSON.parse(readFileSync(mcpJson(cwd), 'utf-8'))).toEqual({
      mcpServers: { linear: { url: 'https://mcp.linear.app' } }
    })
  })

  it('removes the file when the stale entry was all it held', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'cursor-wt-'))
    writeMcpJson(cwd, { mcpServers: { kleron: legacy } })
    await newSession().start({ conversationId: 's2', cwd })
    expect(existsSync(mcpJson(cwd))).toBe(false)
  })

  it("leaves a `kleron` entry the user wrote, and a file it can't read", async () => {
    const mine = mkdtempSync(join(tmpdir(), 'cursor-wt-'))
    const userEntry = { mcpServers: { kleron: { ...legacy, headers: { 'X-A': 'b' } } } }
    writeMcpJson(mine, userEntry)
    const broken = mkdtempSync(join(tmpdir(), 'cursor-wt-'))
    mkdirSync(join(broken, '.cursor'))
    writeFileSync(mcpJson(broken), '{ not json')
    const session = newSession()
    await session.start({ conversationId: 'u1', cwd: mine })
    await session.start({ conversationId: 'u2', cwd: broken })
    expect(JSON.parse(readFileSync(mcpJson(mine), 'utf-8'))).toEqual(userEntry)
    expect(readFileSync(mcpJson(broken), 'utf-8')).toBe('{ not json')
  })
})

describe('Cursor fail-open beforeShellExecution hook (WS70-4)', () => {
  it('passes --plugin-dir and fail-open env without touching CURSOR_CONFIG_DIR, checks binding at call time, and cleans up on stop', async () => {
    const close = vi.fn()
    let answerFn: ((wire: string, payload: unknown) => string) | undefined
    gateMock.openGateHook.mockImplementationOnce(async (opts: unknown) => {
      answerFn = (opts as { answer: (w: string, p: unknown) => string }).answer
      return {
        args: ['--plugin-dir', '/tmp/chat-shell-hook/1'],
        env: {
          KLERON_SHELL_GATE_URL: 'http://127.0.0.1:4567/gate',
          KLERON_SHELL_GATE_FAIL_OPEN: '1',
          ELECTRON_RUN_AS_NODE: '1'
        },
        invocation: { command: () => 'cmd', hookDir: '/tmp/chat-shell-hook/1', scope: 'shell' },
        scriptPath: '/tmp/chat-shell-hook/1/shell-gate.cjs',
        close
      }
    })
    const cwd = mkdtempSync(join(tmpdir(), 'cursor-wt-'))
    const session = newSession()
    await session.start({ conversationId: 'cur-1', cwd, projectRoot: cwd })
    session.sendUser('cur-1', 'run checks')

    expect(gateMock.openGateHook).toHaveBeenCalledWith(
      expect.objectContaining({
        brand: 'cursor',
        scope: 'shell',
        failOpen: true,
        dirName: 'chat-shell-hook'
      })
    )
    expect(procs[0].args).toEqual(
      expect.arrayContaining(['--force', '--trust', '--plugin-dir', '/tmp/chat-shell-hook/1'])
    )
    expect(procs[0].env).toMatchObject({
      KLERON_SHELL_GATE_URL: 'http://127.0.0.1:4567/gate',
      KLERON_SHELL_GATE_FAIL_OPEN: '1'
    })
    expect(procs[0].env.CURSOR_CONFIG_DIR).toBeUndefined()

    // Call-time binding check: unbound allows, bound blocks configured check, narrowed allows.
    expect(answerFn).toBeDefined()
    gateMock.binding.mockReturnValue(null)
    expect(JSON.parse(answerFn!('before-shell-hook', { command: 'npm run lint' }))).toEqual({
      permission: 'allow'
    })
    gateMock.binding.mockReturnValue({ cardId: 'card-1' })
    const denied = JSON.parse(answerFn!('before-shell-hook', { command: 'npm run lint' }))
    expect(denied.permission).toBe('deny')
    expect(denied.agent_message).toContain('kleron_run_checks')
    expect(
      JSON.parse(answerFn!('before-shell-hook', { command: 'npx vitest run src/foo.test.ts' }))
    ).toEqual({ permission: 'allow' })

    session.stop('cur-1', 'model-switch')
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('fails open and starts normally when hook setup returns null', async () => {
    gateMock.openGateHook.mockResolvedValueOnce(null)
    const cwd = mkdtempSync(join(tmpdir(), 'cursor-wt-'))
    const session = newSession()
    await session.start({ conversationId: 'cur-fo', cwd })
    session.sendUser('cur-fo', 'hi')
    expect(procs[0].args).not.toContain('--plugin-dir')
    expect(procs[0].env.KLERON_SHELL_GATE_URL).toBeUndefined()
  })
})

// Reuse the per-turn child process harness to exercise the other resume dialect.
it('resumes Codex with the acknowledged thread from split stdout', async () => {
  const { CodexExecSession } = await import('../../codex/session')
  const session = new CodexExecSession()
  try {
    await session.start({ conversationId: 'exec', cwd: tmpdir() })
    session.sendUser('exec', 'first')
    session.sendUser('exec', 'queued')
    await vi.waitFor(() => expect(procs).toHaveLength(1))
    procs[0].stdout.emit('data', Buffer.from('banner\n{"type":"thread.started","thread_i'))
    procs[0].stdout.emit('data', Buffer.from('d":"thread-1"}\n'))
    procs[0].exit()
    await vi.waitFor(() => expect(procs).toHaveLength(2))
    expect(procs[1].args).toEqual(expect.arrayContaining(['resume', 'thread-1']))
    procs[1].exit()
  } finally {
    session.stopAll()
  }
})
