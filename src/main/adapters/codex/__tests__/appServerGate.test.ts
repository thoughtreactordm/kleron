vi.mock('../../../kleron-tools/modeSteer', () => ({ sessionSteer: () => 'Advanced' }))
import { EventEmitter } from 'events'
import { PassThrough } from 'stream'
import type { ChildProcessWithoutNullStreams } from 'child_process'
import { beforeEach, expect, it, vi } from 'vitest'
import { CodexAppServerSession } from '../appServerSession'
import { CODEX_SESSION_HOOK_KEY } from '../hookTrust'

import { resolve } from 'path'
import { addFolder } from '../../../services/projectState'
import { closeAllSpaces, showOnlyFolder } from '../../../services/__tests__/spaceFixtures'
vi.mock('../account', () => ({ watchAccount: () => () => {} }))
vi.mock('../telemetry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../telemetry')>()),
  discoverModels: async () => [{ model: 'gpt-5.5', efforts: ['high'] }]
}))
const h = vi.hoisted(() => ({
  spawn: vi.fn(),
  verify: vi.fn(),
  close: vi.fn(),
  openGateHook: vi.fn(),
  binding: vi.fn<(root: string, id: string) => unknown>(() => null),
  settings: {} as Record<string, unknown>
}))
vi.mock('child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('child_process')>()),
  spawn: h.spawn
}))
vi.mock('../hookTrust', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hookTrust')>()),
  verifyGateScript: h.verify
}))
vi.mock('../../../services/SettingsService', () => ({
  settingsService: { get: (key: string) => (key in h.settings ? h.settings[key] : true) }
}))
vi.mock('../../../services/windowBroadcast', () => ({ broadcast: vi.fn() }))
vi.mock('../../../services/StreamParserService', () => ({
  streamParserService: { attach: vi.fn(), detach: vi.fn() }
}))
vi.mock('../../../services/delegate/shellGate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../services/delegate/shellGate')>())
}))
vi.mock('../../../services/TaskWorktreeService', () => ({
  getBindingForConversation: (root: string, id: string) => h.binding(root, id)
}))
vi.mock('../../../services/checks/checksFile', () => ({
  readChecks: () => ({
    status: 'ok',
    checks: [{ name: 'lint', command: 'npm run lint' }]
  })
}))
vi.mock('../../../services/gateHook', () => ({
  openGateHook: (opts: {
    scope: string
    failOpen?: boolean
    answer?: (w: string, p: unknown) => string
  }) => h.openGateHook(opts)
}))
vi.mock('../../../platform/environment', () => ({ buildAgentSpawnEnv: () => ({}) }))
vi.mock('../../../platform/executable', () => ({
  resolveSpawnTarget: (command: string, args: string[]) => ({ command, args })
}))
vi.mock('../../../util/resolveCwd', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../util/resolveCwd')>()),
  resolveAgentCwd: (cwd: string) => cwd
}))
vi.mock('../../../services/sessionMcp', () => ({
  bindCliSessionMcp: async ({ conversationId: id }: { conversationId: string }) => ({
    endpoint: { sessionToken: id },
    args: ['-c', 'mcp_servers.kleron.bearer_token_env_var="KLERON_MCP_TOKEN"'],
    env: { KLERON_MCP_TOKEN: 'secret-' + id }
  }),
  releaseSessionMcp: vi.fn()
}))

type Fake = { child: ChildProcessWithoutNullStreams; sent: Record<string, unknown>[] }
function fake(): Fake {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn(),
    exitCode: null,
    signalCode: null
  }) as unknown as ChildProcessWithoutNullStreams
  const sent: Record<string, unknown>[] = []
  child.stdin.on('data', (data) => {
    for (const line of data.toString().split('\n')) if (line) sent.push(JSON.parse(line))
  })
  return { child, sent }
}

const HASH = 'sha256:' + 'b'.repeat(64)
const hook = (trustStatus: string, change: object = {}): object => ({
  key: CODEX_SESSION_HOOK_KEY,
  eventName: 'preToolUse',
  handlerType: 'command',
  command: 'HOOK',
  matcher: '*',
  enabled: true,
  source: 'sessionFlags',
  currentHash: HASH,
  trustStatus,
  ...change
})
const reply = (f: Fake, id: number, result: unknown): void => {
  f.child.stdout.push(JSON.stringify({ id, result }) + '\n')
}
const listing = (...hooks: object[]): object => ({
  data: [{ cwd: '/w', hooks, errors: [], warnings: [] }]
})
const opts = {
  conversationId: 'c',
  cwd: '/w',
  projectRoot: '/w',
  toolGate: { decide: () => ({ allow: true }) } as never
}

beforeEach(() => {
  h.spawn.mockReset()
  h.verify.mockReset()
  h.close.mockReset()
  h.binding.mockReset().mockReturnValue(null)
  h.openGateHook
    .mockReset()
    .mockImplementation(async (opts: { scope: string; failOpen?: boolean }) => {
      if (opts.failOpen) return null
      return {
        args: ['--dangerously-bypass-hook-trust', '-c', 'hooks.PreToolUse=[]'],
        env: { KLERON_SHELL_GATE_URL: 'http://gate', ELECTRON_RUN_AS_NODE: '1' },
        invocation: { command: () => 'HOOK', hookDir: '/h', scope: opts.scope },
        scriptPath: '/h/shell-gate.cjs',
        close: h.close
      }
    })
  h.settings = {}
})

it('runs Default-mode turns sandboxed even with the sandbox setting off', async () => {
  h.settings = { 'chat.codexSandbox': false }
  const session = new CodexAppServerSession()
  const server = fake()
  h.spawn.mockReturnValueOnce(server.child)
  const started = session.start({ conversationId: 's', cwd: '/w', projectRoot: '/w' })
  await vi.waitFor(() => expect(server.sent).toHaveLength(1))
  expect(h.spawn.mock.calls[0][1]).toContain('sandbox_mode="danger-full-access"')
  reply(server, 1, { userAgent: 'fake' })
  await vi.waitFor(() => expect(server.sent[2]).toMatchObject({ method: 'thread/start' }))
  reply(server, 2, { thread: { id: 't' } })
  await started
  session.setPermissionMode('s', 'default')
  expect(session.sendUser('s', 'hi')).toBe(true)
  await vi.waitFor(() => expect(server.sent.at(-1)).toMatchObject({ method: 'turn/start' }))
  expect(server.sent.at(-1)!.params).toMatchObject({
    approvalPolicy: 'on-request',
    sandboxPolicy: { type: 'workspaceWrite', networkAccess: false }
  })
  session.stop('s', 'model-switch')
})

it('lets a sandboxed chat write to, and ask about, the workspace siblings only', async () => {
  const site = resolve('/w-site')
  const app = resolve('/w-app')
  showOnlyFolder(site)
  addFolder(app)
  const session = new CodexAppServerSession()
  const server = fake()
  h.spawn.mockReturnValueOnce(server.child)
  const started = session.start({ conversationId: 'm', cwd: site })
  await vi.waitFor(() => expect(server.sent).toHaveLength(1))
  reply(server, 1, { userAgent: 'fake' })
  await vi.waitFor(() => expect(server.sent[2]).toMatchObject({ method: 'thread/start' }))
  reply(server, 2, { thread: { id: 't' } })
  await started
  session.setPermissionMode('m', 'default')
  session.sendUser('m', 'hi')
  await vi.waitFor(() => expect(server.sent.at(-1)).toMatchObject({ method: 'turn/start' }))
  expect(server.sent.at(-1)!.params).toMatchObject({
    sandboxPolicy: { type: 'workspaceWrite', writableRoots: [app] }
  })
  reply(server, 3, { turn: { id: 'turn' } })
  const ask = (id: number, cwd: string): void => {
    server.child.stdout.push(
      JSON.stringify({
        id,
        method: 'item/commandExecution/requestApproval',
        params: { threadId: 't', turnId: 'turn', itemId: `i${id}`, command: 'echo', cwd }
      }) + '\n'
    )
  }
  ask(8, resolve('/elsewhere'))
  await vi.waitFor(() =>
    expect(server.sent.at(-1)).toEqual({ id: 8, result: { decision: 'decline' } })
  )
  ask(9, app)
  await vi.waitFor(() => expect(session.pendingPermission('m')?.permission).toBeDefined())
  session.stop('m', 'model-switch')
  closeAllSpaces()
})

it('runs Auto turns with full access when the sandbox setting is off', async () => {
  h.settings = { 'chat.codexSandbox': false }
  const session = new CodexAppServerSession()
  const server = fake()
  h.spawn.mockReturnValueOnce(server.child)
  const started = session.start({ conversationId: 'a', cwd: '/w', projectRoot: '/w' })
  await vi.waitFor(() => expect(server.sent).toHaveLength(1))
  reply(server, 1, { userAgent: 'fake' })
  await vi.waitFor(() => expect(server.sent[2]).toMatchObject({ method: 'thread/start' }))
  reply(server, 2, { thread: { id: 't' } })
  await started
  session.setPermissionMode('a', 'bypassPermissions')
  expect(session.sendUser('a', 'hi')).toBe(true)
  await vi.waitFor(() => expect(server.sent.at(-1)).toMatchObject({ method: 'turn/start' }))
  expect(server.sent.at(-1)!.params).toMatchObject({
    approvalPolicy: 'never',
    sandboxPolicy: { type: 'dangerFullAccess' }
  })
  session.stop('a', 'model-switch')
})

it('trusts only the vetted gate hook, without the exec bypass flag, before any thread starts', async () => {
  const session = new CodexAppServerSession()
  const [probe, server] = [fake(), fake()]
  h.spawn.mockReturnValueOnce(probe.child).mockReturnValueOnce(server.child)
  const started = session.start(opts)
  await vi.waitFor(() => expect(probe.sent).toMatchObject([{ method: 'initialize' }]))
  const [, probeArgs, probeOptions] = h.spawn.mock.calls[0]
  expect(probeArgs).not.toContain('--dangerously-bypass-hook-trust')
  expect(probeArgs.join(' ')).toContain('hooks.PreToolUse=[{matcher="*"')
  expect(probeArgs.join(' ')).not.toContain('hooks.state')
  expect(probeOptions.env).toMatchObject({ KLERON_SHELL_GATE_URL: 'http://gate' })
  expect(h.verify).toHaveBeenCalledWith('/h/shell-gate.cjs')
  reply(probe, 1, { userAgent: 'fake' })
  await vi.waitFor(() =>
    expect(probe.sent[2]).toMatchObject({ method: 'hooks/list', params: { cwds: ['/w'] } })
  )
  reply(
    probe,
    2,
    listing(hook('untrusted', { source: 'user', key: '/u:pre_tool_use:0:0' }), hook('untrusted'))
  )
  await vi.waitFor(() => expect(server.sent).toMatchObject([{ method: 'initialize' }]))
  expect(probe.child.kill).toHaveBeenCalled()
  const [, args] = h.spawn.mock.calls[1]
  expect(args.at(-1)).toBe(`hooks.state={"${CODEX_SESSION_HOOK_KEY}"={trusted_hash="${HASH}"}}`)
  expect(args.join(' ')).not.toContain('secret')
  reply(server, 1, { userAgent: 'fake' })
  await vi.waitFor(() => expect(server.sent[2]).toMatchObject({ method: 'hooks/list' }))
  reply(server, 2, listing(hook('trusted')))
  await vi.waitFor(() => expect(server.sent[3]).toMatchObject({ method: 'thread/start' }))
  reply(server, 3, { thread: { id: 't' } })
  await started
  expect(session.getSessionId('c')).toBe('t')
  session.stop('c', 'model-switch')
  await vi.waitFor(() => expect(h.close).toHaveBeenCalled())
})

it('fails closed when Codex lists a different hook or will not trust ours', async () => {
  const session = new CodexAppServerSession()
  const probe = fake()
  h.spawn.mockReturnValueOnce(probe.child)
  const foreign = session.start(opts)
  await vi.waitFor(() => expect(probe.sent).toHaveLength(1))
  reply(probe, 1, { userAgent: 'fake' })
  await vi.waitFor(() => expect(probe.sent).toHaveLength(3))
  reply(probe, 2, listing(hook('untrusted', { command: 'SOMEONE ELSE' })))
  await expect(foreign).rejects.toThrow('policy hook')
  expect(h.spawn).toHaveBeenCalledTimes(1)

  const [again, server] = [fake(), fake()]
  h.spawn.mockReturnValueOnce(again.child).mockReturnValueOnce(server.child)
  const untrusted = session.start({ ...opts, conversationId: 'd' })
  await vi.waitFor(() => expect(again.sent).toHaveLength(1))
  reply(again, 1, { userAgent: 'fake' })
  await vi.waitFor(() => expect(again.sent).toHaveLength(3))
  reply(again, 2, listing(hook('untrusted')))
  await vi.waitFor(() => expect(server.sent).toHaveLength(1))
  reply(server, 1, { userAgent: 'fake' })
  await vi.waitFor(() => expect(server.sent).toHaveLength(3))
  reply(server, 2, listing(hook('modified')))
  await expect(untrusted).rejects.toThrow('trust')
  expect(server.sent.some((m) => m.method === 'thread/start')).toBe(false)
  expect(server.child.kill).toHaveBeenCalled()
})

it('refuses before spawning when the gate script is not protected', async () => {
  const session = new CodexAppServerSession()
  h.verify.mockRejectedValueOnce(new Error('not protected (permissions)'))
  await expect(session.start(opts)).rejects.toThrow('not protected')
  expect(h.spawn).not.toHaveBeenCalled()
})

it('attaches a fail-open Bash PreToolUse hook for interactive chats and evaluates bindings at call time', async () => {
  let capturedAnswer: ((wire: string, payload: unknown) => string) | undefined
  h.openGateHook.mockImplementation(
    async (o: {
      scope: string
      failOpen?: boolean
      answer?: (w: string, p: unknown) => string
    }) => {
      capturedAnswer = o.answer
      return {
        args: ['--dangerously-bypass-hook-trust', '-c', 'hooks.PreToolUse=[]'],
        env: {
          KLERON_SHELL_GATE_URL: 'http://gate',
          KLERON_SHELL_GATE_FAIL_OPEN: '1',
          ELECTRON_RUN_AS_NODE: '1'
        },
        invocation: { command: () => 'HOOK', hookDir: '/h', scope: o.scope },
        scriptPath: '/h/shell-gate.cjs',
        close: h.close
      }
    }
  )

  const session = new CodexAppServerSession()
  const [probe, server] = [fake(), fake()]
  h.spawn.mockReturnValueOnce(probe.child).mockReturnValueOnce(server.child)
  const started = session.start({ conversationId: 'chat-1', cwd: '/w', projectRoot: '/w' })
  await vi.waitFor(() => expect(probe.sent).toMatchObject([{ method: 'initialize' }]))
  const [, probeArgs, probeOpts] = h.spawn.mock.calls[0]
  expect(probeArgs).not.toContain('--dangerously-bypass-hook-trust')
  expect(probeArgs.join(' ')).toContain('hooks.PreToolUse=[{matcher="Bash"')
  expect(probeOpts.env).toMatchObject({
    KLERON_SHELL_GATE_URL: 'http://gate',
    KLERON_SHELL_GATE_FAIL_OPEN: '1'
  })

  reply(probe, 1, { userAgent: 'fake' })
  await vi.waitFor(() => expect(probe.sent[2]).toMatchObject({ method: 'hooks/list' }))
  reply(probe, 2, listing(hook('untrusted', { matcher: 'Bash' })))
  await vi.waitFor(() => expect(server.sent).toMatchObject([{ method: 'initialize' }]))
  reply(server, 1, { userAgent: 'fake' })
  await vi.waitFor(() => expect(server.sent[2]).toMatchObject({ method: 'hooks/list' }))
  reply(server, 2, listing(hook('trusted', { matcher: 'Bash' })))
  await vi.waitFor(() => expect(server.sent[3]).toMatchObject({ method: 'thread/start' }))
  reply(server, 3, { thread: { id: 't-chat' } })
  await started

  // Call-time binding check: unbound allows, bound blocks configured check, narrowed allows.
  expect(capturedAnswer).toBeDefined()
  h.binding.mockReturnValue(null)
  expect(
    capturedAnswer!('pretooluse-hook', {
      tool_name: 'Bash',
      tool_input: { command: 'npm run lint' }
    })
  ).toBe('')
  h.binding.mockReturnValue({ cardId: 'card-1' })
  const denied = JSON.parse(
    capturedAnswer!('pretooluse-hook', {
      tool_name: 'Bash',
      tool_input: { command: 'npm run lint' }
    })
  )
  expect(denied.hookSpecificOutput).toMatchObject({
    permissionDecision: 'deny',
    permissionDecisionReason: expect.stringContaining('kleron_run_checks')
  })
  expect(
    capturedAnswer!('pretooluse-hook', {
      tool_name: 'Bash',
      tool_input: { command: 'npx vitest run src/foo.test.ts' }
    })
  ).toBe('')
  expect(h.binding).toHaveBeenCalledWith('/w', 'chat-1')

  session.stop('chat-1', 'model-switch')
  await vi.waitFor(() => expect(h.close).toHaveBeenCalled())
})

it('fails open and still starts an interactive chat when script verification, probe, or trust fails', async () => {
  const makeChatHook = async (o: { scope: string }): Promise<Record<string, unknown>> => ({
    args: ['--dangerously-bypass-hook-trust', '-c', 'hooks.PreToolUse=[]'],
    env: { KLERON_SHELL_GATE_URL: 'http://gate', KLERON_SHELL_GATE_FAIL_OPEN: '1' },
    invocation: { command: () => 'HOOK', hookDir: '/h', scope: o.scope },
    scriptPath: '/h/shell-gate.cjs',
    close: h.close
  })
  h.openGateHook.mockImplementation(makeChatHook)

  // 1. verifyGateScript fails -> drops hook and spawns main server cleanly.
  const session = new CodexAppServerSession()
  h.verify.mockRejectedValueOnce(new Error('modified'))
  const s1 = fake()
  h.spawn.mockReturnValueOnce(s1.child)
  const start1 = session.start({ conversationId: 'fo-1', cwd: '/w', projectRoot: '/w' })
  await vi.waitFor(() => expect(s1.sent).toHaveLength(1))
  expect(h.spawn.mock.calls[0][1].join(' ')).not.toContain('hooks.PreToolUse')
  expect(h.spawn.mock.calls[0][2].env.KLERON_SHELL_GATE_URL).toBeUndefined()
  reply(s1, 1, { userAgent: 'fake' })
  await vi.waitFor(() => expect(s1.sent[2]).toMatchObject({ method: 'thread/start' }))
  reply(s1, 2, { thread: { id: 't1' } })
  await start1
  expect(h.close).toHaveBeenCalledTimes(1)
  session.stop('fo-1', 'model-switch')

  // 2. Main server refuses to trust the hook -> logs warning, closes hook, still starts thread.
  const [probe, s2] = [fake(), fake()]
  h.spawn.mockReturnValueOnce(probe.child).mockReturnValueOnce(s2.child)
  const start2 = session.start({ conversationId: 'fo-2', cwd: '/w', projectRoot: '/w' })
  await vi.waitFor(() => expect(probe.sent).toHaveLength(1))
  reply(probe, 1, { userAgent: 'fake' })
  await vi.waitFor(() => expect(probe.sent[2]).toMatchObject({ method: 'hooks/list' }))
  reply(probe, 2, listing(hook('untrusted', { matcher: 'Bash' })))
  await vi.waitFor(() => expect(s2.sent).toHaveLength(1))
  reply(s2, 1, { userAgent: 'fake' })
  await vi.waitFor(() => expect(s2.sent[2]).toMatchObject({ method: 'hooks/list' }))
  reply(s2, 2, listing(hook('modified', { matcher: 'Bash' })))
  await vi.waitFor(() => expect(s2.sent[3]).toMatchObject({ method: 'thread/start' }))
  reply(s2, 3, { thread: { id: 't2' } })
  await start2
  expect(session.getSessionId('fo-2')).toBe('t2')
  expect(h.close).toHaveBeenCalledTimes(2)
  session.stop('fo-2', 'model-switch')
})
