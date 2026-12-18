import { EventEmitter } from 'events'
import { PassThrough } from 'stream'
import type { ChildProcessWithoutNullStreams } from 'child_process'
import { expect, it, vi } from 'vitest'
import { AppServerRpc } from '../appServerRpc'
import { CodexAppServerSession } from '../appServerSession'

const h = vi.hoisted(() => ({ spawn: vi.fn(), release: vi.fn() }))
vi.mock('child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('child_process')>()),
  spawn: h.spawn
}))
vi.mock('../../../services/SettingsService', () => ({ settingsService: { get: () => true } }))
vi.mock('../../../services/windowBroadcast', () => ({ broadcast: vi.fn() }))
vi.mock('../../../services/StreamParserService', () => ({
  streamParserService: { attach: vi.fn(), detach: vi.fn() }
}))
vi.mock('../../../services/KleronMcpInteractionBroker', () => ({}))
vi.mock('../../../services/delegate/shellGate', () => ({}))
vi.mock('../../../services/gateHook', () => ({}))
vi.mock('../../../platform/environment', () => ({ buildAgentSpawnEnv: () => ({}) }))
vi.mock('../../../platform/executable', () => ({
  resolveSpawnTarget: (command: string, args: string[]) => ({ command, args })
}))
vi.mock('../../../util/resolveCwd', () => ({ resolveAgentCwd: (cwd: string) => cwd }))
vi.mock('../../../services/sessionMcp', () => ({
  bindCliSessionMcp: async ({ conversationId: id }: { conversationId: string }) => ({
    endpoint: { sessionToken: id },
    args: ['-c', 'mcp_servers.kleron.bearer_token_env_var="KLERON_MCP_TOKEN"'],
    env: { KLERON_MCP_TOKEN: 'secret-' + id }
  }),
  releaseSessionMcp: h.release
}))

function fake(): { child: ChildProcessWithoutNullStreams; sent: Record<string, unknown>[] } {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn(),
    exitCode: null,
    signalCode: null
  }) as unknown as ChildProcessWithoutNullStreams
  const sent: Record<string, unknown>[] = []
  child.stdin.on('data', (data) => sent.push(JSON.parse(data.toString())))
  return { child, sent }
}

it('separates server IDs and denies requests while correlating fragmented and reordered replies', async () => {
  const { child, sent } = fake()
  const rpc = new AppServerRpc(child, vi.fn())
  const a = rpc.request('a', {}),
    b = rpc.request('b', {})
  for (const method of [
    'unknown',
    'item/commandExecution/requestApproval',
    'item/fileChange/requestApproval',
    'item/permissions/requestApproval'
  ]) {
    child.stdout.push(JSON.stringify({ id: 1, method }) + '\n')
  }
  const bytes = Buffer.from('{"id":2,"result":"é"}\n{"id":1,"result":1}\n')
  for (const byte of bytes) child.stdout.push(Buffer.from([byte]))
  expect(await Promise.all([a, b])).toEqual([1, 'é'])
  expect(sent.slice(2)).toMatchObject([
    { id: 1, error: { code: -32601 } },
    { result: { decision: 'decline' } },
    { result: { decision: 'decline' } },
    { result: { permissions: {}, scope: 'turn' } }
  ])
  rpc.close()
})

it.each(['timeout', 'exit', 'overflow', 'error'] as const)(
  'settles without leaking credentials on %s',
  async (mode) => {
    const { child } = fake()
    const rpc = new AppServerRpc(child, vi.fn(), 50)
    const pending = rpc.initialize()
    if (mode === 'exit') child.emit('exit', 1)
    if (mode === 'overflow') child.stdout.push(Buffer.alloc(4194305))
    if (mode === 'error') child.stdout.push('{"id":1,"error":{"message":"secret"}}\n')
    await expect(pending).rejects.toThrow(
      { exit: /disconnected/, overflow: /limit/, timeout: /timed out/, error: /request failed/ }[
        mode
      ]!
    )
    await expect(pending).rejects.not.toThrow('secret')
    rpc.close()
  }
)

it('isolates workspace credentials, fails closed on gates and releases each child independently', async () => {
  const session = new CodexAppServerSession()
  const children = [fake(), fake()]
  const opts = (id: string): Parameters<CodexAppServerSession['start']>[0] => ({
    conversationId: id,
    cwd: '/workspace/' + id,
    projectRoot: '/workspace/' + id
  })
  await expect(session.start({ ...opts('g'), toolGate: {} as never })).rejects.toThrow('policy')
  for (const { child } of children) h.spawn.mockReturnValueOnce(child)
  const starts = ['one', 'two'].map((id) => session.start(opts(id)))
  await vi.waitFor(() => expect(h.spawn).toHaveBeenCalledTimes(2))
  for (const [i, id] of ['one', 'two'].entries()) {
    const [, args, options] = h.spawn.mock.calls[i]
    expect(options.cwd).toBe(opts(id).cwd)
    expect(options.env).toEqual({ KLERON_MCP_TOKEN: 'secret-' + id })
    expect(args.join(' ')).not.toContain('secret')
    expect(args).toContain('sandbox_mode="workspace-write"')
    expect(children[i].sent).toMatchObject([{ method: 'initialize' }])
    children[i].child.stdout.push('{"id":1,"result":{"userAgent":"fake"}}\n')
  }
  await Promise.all(starts)
  expect(children[0].sent[1]).toEqual({ method: 'initialized' })
  expect(session.sendUser()).toBe(false)
  children[0].child.emit('exit', 1)
  expect(session.isAlive('two')).toBe(true)
  expect(h.release).toHaveBeenCalledWith('one')
  session.stopAll()
  expect(children[1].child.kill).toHaveBeenCalledOnce()
  expect(h.release).toHaveBeenCalledWith('two')
})

it('revokes credentials if closed during bridge setup without launching a child', async () => {
  const session = new CodexAppServerSession()
  const calls = h.spawn.mock.calls.length
  const pending = session.start({ conversationId: 'late', cwd: '/workspace/late' })
  session.stopAll()
  await expect(pending).rejects.toThrow('cancelled')
  expect(h.spawn).toHaveBeenCalledTimes(calls)
  expect(h.release).toHaveBeenCalledWith('late')
  expect(session.isAlive('late')).toBe(false)
})
