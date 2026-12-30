import { extractChecklistSnapshot } from '@shared/chat/checklist'
import { TurnJournal } from '../../../services/TurnJournal'
import { broadcast } from '../../../services/windowBroadcast'
vi.mock('../../../kleron-tools/modeSteer', () => ({ sessionSteer: () => 'Advanced' }))
import { EventEmitter } from 'events'
import { PassThrough } from 'stream'
import type { ChildProcessWithoutNullStreams } from 'child_process'
import { expect, it, vi } from 'vitest'
import { AppServerRpc } from '../appServerRpc'
import { inlineImageBlocks } from '@shared/agentImages'
import { CodexAppServerSession, parseCodexReviewTarget } from '../appServerSession'

vi.mock('../account', () => ({ watchAccount: () => () => {} }))
vi.mock('../telemetry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../telemetry')>()),
  discoverModels: async () => [{ model: 'gpt-5.5', efforts: ['high'] }]
}))
const h = vi.hoisted(() => ({ spawn: vi.fn(), release: vi.fn() }))
vi.mock('child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('child_process')>()),
  spawn: h.spawn
}))
vi.mock('../../../services/SettingsService', () => ({ settingsService: { get: () => true } }))
vi.mock('../../../services/windowBroadcast', () => ({ broadcast: vi.fn() }))
vi.mock('../../../services/StreamParserService', () => ({
  streamParserService: { attach: vi.fn(), detach: vi.fn() },
  recordCompaction: vi.fn()
}))
import { kleronMcpInteractionBroker as broker } from '../../../services/KleronMcpInteractionBroker'
vi.mock('../../../services/delegate/shellGate', () => ({}))
vi.mock('../../../services/gateHook', () => ({ openGateHook: async () => null }))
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

it('accepts a thread history larger than 4 MiB', async () => {
  const { child } = fake()
  const rpc = new AppServerRpc(child, vi.fn())
  const pending = rpc.request('thread/read', {})
  const text = 'x'.repeat(5 * 1024 * 1024)
  child.stdout.push(JSON.stringify({ id: 1, result: text }) + '\n')
  expect(await pending).toHaveLength(text.length)
  rpc.close()
})

it.each(['timeout', 'exit', 'overflow', 'error', 'malformed', 'legacy', 'unavailable'] as const)(
  'settles without leaking credentials on %s',
  async (mode) => {
    const { child } = fake()
    const rpc = new AppServerRpc(child, vi.fn(), 50)
    const pending = rpc.initialize()
    if (mode === 'malformed') child.stdout.push('secret{\n')
    if (mode === 'legacy') child.stdout.push('{"id":1,"result":{}}\n')
    if (mode === 'unavailable') child.emit('error', new Error('spawn ENOENT secret'))
    if (mode === 'exit') child.emit('exit', 1)
    if (mode === 'overflow') child.stdout.push(Buffer.alloc(64 * 1024 * 1024 + 1))
    if (mode === 'error') child.stdout.push('{"id":1,"error":{"message":"secret"}}\n')
    await expect(pending).rejects.toThrow(
      {
        legacy: /Incompatible/,
        malformed: /Invalid Codex/,
        unavailable: /disconnected/,
        exit: /disconnected/,
        overflow: /limit/,
        timeout: /timed out/,
        error: /request failed/
      }[mode]!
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
  await expect(
    session.start({ ...opts('g'), permissionHandler: (() => {}) as never })
  ).rejects.toThrow('permission requests')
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
  for (const [i, { child, sent }] of children.entries()) {
    await vi.waitFor(() => expect(sent[2]).toMatchObject({ method: 'thread/start' }))
    child.stdout.push(JSON.stringify({ id: 2, result: { thread: { id: 't' + i } } }) + '\n')
  }
  await Promise.all(starts)
  expect(children[0].sent[1]).toEqual({ method: 'initialized' })
  expect(session.sendUser('missing', 'text')).toBe(false)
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

it('resumes legacy history, journals reloads and rejects stale completions and duplicate sends', async () => {
  const session = new CodexAppServerSession()
  const journal = new TurnJournal()
  vi.mocked(broadcast).mockImplementation((channel, ...args) => {
    if (channel === 'parser:event') journal.record(args[0] as never)
  })
  const { child, sent } = fake()
  h.spawn.mockReturnValueOnce(child)
  const pending = session.start({
    conversationId: 'legacy',
    cwd: '/workspace',
    resumeSessionId: 'old',
    model: 'gpt-5.5',
    effort: 'high'
  })
  async function reply(id: number, method: string, result: unknown): Promise<void> {
    await vi.waitFor(() => expect(sent.find((x) => x.id === id)).toMatchObject({ method }))
    child.stdout.push(JSON.stringify({ id, result }) + '\n')
  }
  await reply(1, 'initialize', { userAgent: 'fake' })
  const history = { thread: { id: 'old', turns: [{ id: 'past', status: 'completed' }] } }
  await reply(2, 'thread/read', history)
  await reply(3, 'thread/resume', history)
  const terminal = await pending
  expect(session.getSessionId('legacy')).toBe('old')
  expect(session.sendUser('legacy', 'hello')).toBe(true)
  expect(session.sendUser('legacy', 'duplicate')).toBe(false)
  await reply(4, 'turn/start', { turn: { id: 'live' } })
  expect(sent.at(-1)).toMatchObject({
    params: {
      threadId: 'old',
      model: 'gpt-5.5',
      effort: 'high',
      cwd: '/workspace',
      input: [{ text: expect.stringContaining('Advanced') }]
    }
  })
  const complete = (threadId: string, id: string): boolean =>
    child.stdout.push(
      JSON.stringify({
        method: 'turn/completed',
        params: { threadId, turn: { id, status: 'completed' } }
      }) + '\n'
    )
  complete('other', 'live')
  complete('old', 'past')
  await vi.waitFor(() =>
    expect(journal.activeTurn(terminal)).toMatchObject([{ type: 'turn:start', sessionId: 'old' }])
  )
  complete('old', 'live')
  complete('old', 'live')
  await vi.waitFor(() => expect(journal.activeTurn(terminal)).toBeNull())
  const images = inlineImageBlocks(['data:image/png;base64,YQ==', 'data:image/png;base64,Yg=='])
  expect(session.sendUser('legacy', 'second', images)).toBe(true)
  await reply(5, 'turn/start', { turn: { id: 'second' } })
  expect(sent.at(-1)).toMatchObject({
    params: {
      input: [
        { type: 'text' },
        { type: 'image', url: 'data:image/png;base64,YQ==' },
        { type: 'image', url: 'data:image/png;base64,Yg==' }
      ]
    }
  })
  await vi.waitFor(() => expect(journal.activeTurn(terminal)).not.toBeNull())
  child.emit('exit', 1)
  expect(journal.activeTurn(terminal)).toBeNull()
  expect(session.isAlive('legacy')).toBe(false)
  expect(sent.filter((x) => x.method === 'turn/start')).toHaveLength(2)
})

it('never replaces a missing resume thread or sends its prompt', async () => {
  const session = new CodexAppServerSession()
  const { child, sent } = fake()
  h.spawn.mockReturnValueOnce(child)
  const pending = session.start({
    conversationId: 'gone',
    cwd: '/workspace',
    resumeSessionId: 'missing'
  })
  await vi.waitFor(() => expect(sent).toHaveLength(1))
  child.stdout.push('{"id":1,"result":{"userAgent":"fake"}}\n')
  await vi.waitFor(() => expect(sent[2]).toMatchObject({ method: 'thread/read' }))
  child.stdout.push('{"id":2,"error":{"code":-1}}\n')
  await expect(pending).rejects.toThrow(/history/)
  expect(session.lostResume('gone')).toBe(true)
  expect(session.sendUser('gone', 'retry')).toBe(false)
  expect(sent).toHaveLength(3)
})

it('reports a setup failure as itself when resuming, not as lost history', async () => {
  const session = new CodexAppServerSession()
  const { child, sent } = fake()
  h.spawn.mockReturnValueOnce(child)
  const pending = session.start({
    conversationId: 'outdated',
    cwd: '/workspace',
    resumeSessionId: 'intact'
  })
  await vi.waitFor(() => expect(sent).toHaveLength(1))
  child.stdout.push('{"id":1,"result":{}}\n')
  await expect(pending).rejects.toThrow(/Update Codex and reconnect/)
  expect(session.lostResume('outdated')).toBe(false)
})

it('reconnects between turns using only the persisted ID without replaying the prompt', async () => {
  const opts = { conversationId: 'restart', cwd: '/workspace' }
  const first = new CodexAppServerSession()
  const second = new CodexAppServerSession()
  const history = { thread: { id: 'saved', turns: [{ id: 'first', status: 'completed' }] } }
  for (const session of [first, second]) {
    const { child, sent } = fake()
    h.spawn.mockReturnValueOnce(child)
    child.stdin.on('data', (data) => {
      const { id, method } = JSON.parse(data.toString())
      if (!id) return
      const result =
        method === 'initialize'
          ? { userAgent: 'fake' }
          : method === 'turn/start'
            ? { turn: { id: 'first' } }
            : history
      const frames = [JSON.stringify({ id, result })]
      if (method === 'turn/start')
        frames.push(
          JSON.stringify({
            method: 'turn/completed',
            params: { threadId: 'saved', turn: history.thread.turns[0] }
          })
        )
      queueMicrotask(() => child.stdout.push(frames.join('\n') + '\n'))
    })
    if (session === first) {
      await first.start(opts)
      expect(first.sendUser('restart', 'once')).toBe(true)
      await vi.waitFor(() => expect(sent.at(-1)?.method).toBe('turn/start'))
    } else {
      const resumeSessionId = first.getSessionId('restart')
      first.stopAll()
      await second.start({ ...opts, resumeSessionId })
      expect(sent.map((x) => x.method)).toEqual([
        'initialize',
        'initialized',
        'thread/read',
        'thread/resume'
      ])
      expect(second.getSessionId('restart')).toBe('saved')
      second.stopAll()
    }
  }
})

it('reconciles scoped output and settles only after a concurrent steer and interrupt', async () => {
  const session = new CodexAppServerSession()
  const { child, sent } = fake()
  h.spawn.mockReturnValueOnce(child)
  const events: import('@shared/streamEvents').StreamEvent[] = []
  vi.mocked(broadcast).mockImplementation((channel, ...args) => {
    if (channel === 'parser:event') events.push(...(args[0] as typeof events))
  })
  const push = (frame: unknown): boolean => child.stdout.push(JSON.stringify(frame) + '\n')
  const notify = (method: string, params: object): boolean =>
    push({ method, params: { threadId: 't', turnId: 'a', ...params } })
  const started = session.start({
    conversationId: 'c',
    cwd: '/workspace',
    model: 'gpt-5.5',
    effort: 'max'
  })
  await vi.waitFor(() => expect(sent).toHaveLength(1))
  push({ id: 1, result: { userAgent: 'fake' } })
  await vi.waitFor(() => expect(sent[2]?.method).toBe('thread/start'))
  push({ id: 2, result: { thread: { id: 't' } } })
  await started
  expect(session.sendUser('c', 'first')).toBe(true)
  await vi.waitFor(() => expect(sent[3]?.method).toBe('turn/start'))
  expect(sent[2].params).not.toHaveProperty('config')
  expect(sent[3].params).not.toHaveProperty('effort')
  notify('item/agentMessage/delta', { itemId: 'm', delta: 'He' })
  push({ id: 3, result: { turn: { id: 'a' } } })
  notify('error', { willRetry: true, error: { message: 'retry' } })
  notify('item/reasoning/summaryTextDelta', { itemId: 'r', summaryIndex: 0, delta: 'draft' })
  notify('item/completed', {
    item: { id: 'r', type: 'reasoning', summary: ['plan'], content: ['secret'] }
  })
  notify('item/completed', { item: { id: 'm', type: 'agentMessage', text: 'Hello' } })
  notify('turn/completed', { turn: { id: 'a', status: 'completed' } })
  notify('turn/completed', { turn: { id: 'a', status: 'completed' } })
  notify('item/agentMessage/delta', { itemId: 'm', delta: 'late' })
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('turn:end'))
  expect(events.map((e) => e.type)).toEqual([
    'agent:started',
    'turn:start',
    'agent:reasoning',
    'agent:warning',
    'agent:thinking',
    'agent:thinking',
    'agent:reasoning',
    'turn:end'
  ])
  expect(events[5]).toMatchObject({ replaceSegment: true, content: 'plan' })
  expect(events[6].content).toBe('llo')
  expect(session.sendUser('c', 'second', inlineImageBlocks(['data:image/png;base64,YQ==']))).toBe(
    true
  )
  await vi.waitFor(() => expect(sent[4]?.method).toBe('turn/start'))
  push({ id: 4, result: { turn: { id: 'b' } } })
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('turn:start'))
  notify('model/rerouted', { turnId: 'b', toModel: 'alt' })
  notify('thread/compacted', { turnId: 'b' })
  notify('item/completed', { turnId: 'b', item: { id: 'compact', type: 'contextCompaction' } })
  const counts = { inputTokens: 33, outputTokens: 7, cachedInputTokens: 10, totalTokens: 40 }
  notify('thread/tokenUsage/updated', {
    turnId: 'b',
    tokenUsage: { total: counts, last: counts, modelContextWindow: 100 }
  })
  await vi.waitFor(() =>
    expect(events.at(-1)).toMatchObject({
      type: 'agent:usage',
      model: 'alt',
      contextUsedTokens: 40,
      contextLimit: 100
    })
  )
  // thread/compacted and the item both report it: one compaction, closed by the usage after it.
  const compactions = events.filter((e) => e.type === 'agent:compaction')
  expect(compactions).toMatchObject([
    { compactionPhase: 'started' },
    { compactionPhase: 'completed', compactionTrigger: 'auto', compactionPostTokens: 40 }
  ])
  expect(events.indexOf(compactions[1])).toBe(events.length - 2)
  const rejected = vi.fn()
  expect(session.steer('c', 'redirect', rejected)).toBe(true)
  session.interrupt('c')
  session.interrupt('c')
  expect(session.sendUser('c', 'queued')).toBe(false)
  expect(sent.slice(5)).toMatchObject([
    { method: 'turn/steer', params: { expectedTurnId: 'b', threadId: 't' } },
    { method: 'turn/interrupt', params: { turnId: 'b', threadId: 't' } }
  ])
  push({ id: 6, result: {} })
  notify('turn/completed', { turn: { id: 'b', status: 'interrupted' } })
  push({ id: 5, error: { code: -1 } })
  await vi.waitFor(() => expect(events.at(-1)?.message).toBe('interrupted'))
  expect(rejected).toHaveBeenCalledOnce()
  expect(session.sendUser('c', 'next')).toBe(true)
  await vi.waitFor(() =>
    expect(sent[7]).toMatchObject({ method: 'turn/start', params: { input: [{ type: 'text' }] } })
  )
  expect(events.filter((e) => e.type === 'turn:end')).toHaveLength(2)
  session.stopAll()
})

it('replays concurrent activity, successful edits and child completion once', async () => {
  const session = new CodexAppServerSession()
  const { child, sent } = fake()
  h.spawn.mockReturnValueOnce(child)
  const events: import('@shared/streamEvents').StreamEvent[] = []
  vi.mocked(broadcast).mockImplementation((channel, ...args) => {
    if (channel === 'parser:event') events.push(...(args[0] as typeof events))
  })
  const push = (frame: unknown): boolean => child.stdout.push(JSON.stringify(frame) + '\n')
  const notify = (method: string, params: object): boolean =>
    push({ method, params: { threadId: 't', turnId: 'a', ...params } })
  const started = session.start({ conversationId: 'c', cwd: '/workspace' })
  await vi.waitFor(() => expect(sent).toHaveLength(1))
  push({ id: 1, result: { userAgent: 'fake' } })
  await vi.waitFor(() => expect(sent[2]?.method).toBe('thread/start'))
  push({ id: 2, result: { thread: { id: 't' } } })
  const terminal = await started
  expect(session.sendUser('c', 'first')).toBe(true)
  await vi.waitFor(() => expect(sent[3]?.method).toBe('turn/start'))

  const journal = new TurnJournal()
  push({ id: 3, result: { turn: { id: 'a' } } })
  const item = (id: string, type: string, fields: object = {}, phase = 'completed'): void => {
    notify('item/' + phase, { item: { id, type, ...fields } })
  }
  for (const id of ['x', 'y']) item(id, 'commandExecution', { command: id }, 'started')
  const progress = (itemId: string, delta: string): boolean =>
    notify('item/commandExecution/outputDelta', { itemId, delta })
  progress('x', 'first')
  progress('y', 'second')
  progress('x', '!'.repeat(9000))
  item('y', 'commandExecution', { exitCode: 0 })
  item('x', 'commandExecution', { exitCode: 1 })
  item('m', 'mcpToolCall', { server: 's', tool: 'lookup', error: { code: 42, message: 'missing' } })
  const changes = ['add', 'update', 'delete'].map((type) => ({
    path: type,
    kind: { type },
    diff: 'patch'
  }))
  item('f', 'fileChange', { changes, status: 'completed' })
  item('f', 'fileChange', { changes, status: 'completed' })
  item('bad', 'fileChange', { changes: [{ path: 'bad' }], status: 'failed' })
  notify('turn/diff/updated', { diff: 'preview' })
  item('s', 'webSearch', { query: 'docs' }, 'started')
  item('s', 'webSearch', { action: { type: 'search', query: 'docs' } })
  item('child', 'collabAgentToolCall', {
    tool: 'spawnAgent',
    prompt: 'read',
    receiverThreadIds: ['kid'],
    agentsStates: { kid: { status: 'running' } }
  })
  notify('item/agentMessage/delta', { threadId: 'kid', itemId: 'msg', delta: 'private' })
  notify('item/completed', {
    threadId: 'kid',
    turnId: 'sub',
    item: { type: 'agentMessage', id: 'msg', text: 'child only' }
  })
  item('wait', 'collabAgentToolCall', {
    tool: 'wait',
    agentsStates: { kid: { status: 'completed', message: 'done' } }
  })
  notify('turn/completed', { turn: { id: 'a', status: 'completed' } })
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('turn:end'))
  journal.record(JSON.parse(JSON.stringify(events.slice(0, -1))))
  const replay = journal.activeTurn(terminal)!
  const uses = replay.filter((e) => e.type === 'agent:tool-use' || e.type === 'agent:file-edit')
  const results = replay.filter((e) => e.type === 'agent:tool-result')
  expect(uses).toHaveLength(11)
  expect(results).toHaveLength(uses.length)
  for (const use of uses) expect(results.filter((r) => r.callId === use.callId)).toHaveLength(1)
  const result = (id: string): (typeof results)[number] | undefined =>
    results.find((r) => r.callId === JSON.stringify(['c', 't', 'a', id]))
  expect(result('y')).toMatchObject({ content: 'second', exitCode: 0 })
  expect(result('x')).toMatchObject({ truncated: true, isError: true, exitCode: 1 })
  expect(JSON.parse(result('m')!.content!)).toEqual({ code: 42, message: 'missing' })
  expect(result('m')?.isError).toBe(true)
  expect(result('s')?.content).toContain('docs')
  expect(replay.filter((e) => e.type === 'agent:file-edit')).toHaveLength(3)
  expect(replay.filter((e) => e.type === 'agent:tool-progress')).toHaveLength(3)
  expect(replay.find((e) => e.type === 'agent:task-done')?.backgroundTask?.subagent).toEqual({
    source: 'codex-native',
    prompt: 'read',
    result: 'done'
  })
  expect(replay.find((e) => e.type === 'agent:task-updated')?.subagentStep?.text).toBe('child only')
  expect(replay.some((e) => e.type === 'agent:reasoning')).toBe(false)
  expect(broadcast).toHaveBeenCalledWith(
    'parser:handoff',
    expect.objectContaining({
      filesChanged: [
        { path: 'add', action: 'created' },
        { path: 'update', action: 'modified' },
        { path: 'delete', action: 'deleted' }
      ]
    })
  )
  session.stopAll()
})

it('scopes one-shot decisions across reload, concurrent chats, server expiry and stop', async () => {
  const session = new CodexAppServerSession()
  async function open(id: string): Promise<{
    ask: (n: number) => boolean
    request: () => string
    sent: ReturnType<typeof fake>['sent']
    push: (frame: object) => boolean
  }> {
    const { child, sent } = fake()
    h.spawn.mockReturnValueOnce(child)
    const push = (frame: object): boolean => child.stdout.push(JSON.stringify(frame) + '\n')
    const start = session.start({ conversationId: id, cwd: process.cwd() })
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    push({ id: 1, result: { userAgent: 'fake' } })
    await vi.waitFor(() => expect(sent[2]?.method).toBe('thread/start'))
    push({ id: 2, result: { thread: { id } } })
    await start
    session.sendUser(id, 'run')
    await vi.waitFor(() => expect(sent[3]?.method).toBe('turn/start'))
    push({ id: 3, result: { turn: { id: 'turn' } } })
    const params = { threadId: id, turnId: 'turn', command: 'echo test', cwd: process.cwd() }
    const ask = (n: number): boolean =>
      push({
        id: n,
        method: 'item/commandExecution/requestApproval',
        params: { ...params, itemId: String(n) }
      })
    ask(4)
    await vi.waitFor(() => expect(session.pendingPermission(id)?.permission).toBeDefined())
    const request = (): string => session.pendingPermission(id)!.permission!.requestId
    return { ask, request, sent, push }
  }
  const a = await open('A'),
    b = await open('B')
  const yes = { requestId: a.request(), behavior: 'allow' as const, optionId: 'accept' }
  expect(broker.resolve(yes, 'B')).toBe('unknown')
  expect(a.request()).toBe(yes.requestId)
  expect(broker.resolve({ ...yes, behavior: 'deny' }, 'A')).toBe('delivered')
  expect(broker.resolve({ ...yes, requestId: b.request() }, 'B')).toBe('delivered')
  await vi.waitFor(() => expect(a.sent[4]).toEqual({ id: 4, result: { decision: 'decline' } }))
  expect(b.sent[4]).toEqual({ id: 4, result: { decision: 'accept' } })
  expect(session.pendingPermission('A')).toBeUndefined()
  a.ask(4)
  a.ask(5)
  await vi.waitFor(() => expect(session.pendingPermission('A')).toBeDefined())
  const expired = a.request()
  a.push({ method: 'serverRequest/resolved', params: { threadId: 'A', requestId: 5 } })
  a.ask(6)
  await vi.waitFor(() => expect(a.request()).not.toBe(expired))
  expect(broker.resolve({ ...yes, requestId: expired }, 'A')).toBe('unknown')
  const late = a.request()
  session.interrupt('A')
  expect(broker.resolve({ ...yes, requestId: late }, 'A')).toBe('unknown')
  expect(a.sent.filter((x) => x.result)).toEqual(
    [4, 6].map((id) => ({ id, result: { decision: 'decline' } }))
  )
  session.stopAll()
})
it('revises an advisory plan and snapshots the approval mode on execution', async () => {
  const session = new CodexAppServerSession()
  const { child, sent } = fake()
  h.spawn.mockReturnValueOnce(child)
  const events: import('@shared/streamEvents').StreamEvent[] = []
  vi.mocked(broadcast).mockImplementation((channel, ...args) => {
    if (channel === 'parser:event') events.push(...(args[0] as typeof events))
  })
  const push = (frame: unknown): boolean => child.stdout.push(JSON.stringify(frame) + '\n')
  const notify = (method: string, params: object): boolean =>
    push({ method, params: { threadId: 't', turnId: 'a', ...params } })
  const started = session.start({ conversationId: 'c', cwd: '/workspace' })
  await vi.waitFor(() => expect(sent).toHaveLength(1))
  push({ id: 1, result: { userAgent: 'fake' } })
  await vi.waitFor(() => expect(sent[2]?.method).toBe('thread/start'))
  push({ id: 2, result: { thread: { id: 't' } } })
  await started
  session.setPermissionMode('c', 'plan')
  session.sendUser('c', 'plan')
  await vi.waitFor(() => expect(sent[3]?.params).toMatchObject({ approvalPolicy: 'never' }))
  push({ id: 3, result: { turn: { id: 'a' } } })
  notify('turn/plan/updated', { plan: [{ step: 'old', status: 'pending' }] })
  notify('turn/plan/updated', { plan: [{ step: 'new', status: 'inProgress' }] })
  notify('item/plan/delta', { itemId: 'p', delta: 'initial' })
  notify('item/completed', { item: { id: 'p', type: 'plan', text: 'revised' } })
  notify('turn/completed', { turn: { id: 'a', status: 'completed' } })
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('turn:end'))
  expect(
    events
      .filter((e) => e.toolName === 'update_plan')
      .map((e) => extractChecklistSnapshot(e.toolInput as Record<string, unknown>))
  ).toEqual([[{ subject: 'old', status: 'pending' }], [{ subject: 'new', status: 'in_progress' }]])
  expect(events.at(-2)).toMatchObject({
    replaceSegment: true,
    content: 'Draft plan (advisory)\n\nrevised'
  })
  expect(events.some((e) => e.permission)).toBe(false)
  session.setPermissionMode('c', 'default')
  session.sendUser('c', 'execute')
  await vi.waitFor(() => expect(sent[4]?.params).toMatchObject({ approvalPolicy: 'on-request' }))
  push({ id: 4, result: { turn: { id: 'b' } } })
  notify('item/started', {
    turnId: 'b',
    item: { id: 'file', type: 'fileChange', changes: [{ path: '../outside' }] }
  })
  push({
    id: 'write',
    method: 'item/fileChange/requestApproval',
    params: { threadId: 't', turnId: 'b', itemId: 'file' }
  })
  await vi.waitFor(() => expect(sent[5]).toEqual({ id: 'write', result: { decision: 'decline' } }))
  session.stopAll()
})

it('runs a manual compaction as a server-started turn and frees the session after it', async () => {
  const session = new CodexAppServerSession()
  const events: Array<{ type: string; message?: string }> = []
  vi.mocked(broadcast).mockImplementation((channel, ...args) => {
    if (channel === 'parser:event') events.push(...(args[0] as typeof events))
  })
  const { child, sent } = fake()
  h.spawn.mockReturnValueOnce(child)
  const pending = session.start({
    conversationId: 'compact',
    cwd: '/workspace',
    resumeSessionId: 'th'
  })
  async function reply(id: number, method: string, result: unknown, after = ''): Promise<void> {
    await vi.waitFor(() => expect(sent.find((x) => x.id === id)).toMatchObject({ method }))
    child.stdout.push(JSON.stringify({ id, result }) + '\n' + after)
  }
  const notify = (method: string, params: Record<string, unknown>): string =>
    JSON.stringify({ method, params: { threadId: 'th', ...params } }) + '\n'
  await reply(1, 'initialize', { userAgent: 'fake' })
  const history = { thread: { id: 'th', turns: [] } }
  await reply(2, 'thread/read', history)
  await reply(3, 'thread/resume', history)
  await pending

  // `turn/started` after the response: adopted from the notification.
  expect(session.compact('compact')).toBe(true)
  expect(session.sendUser('compact', 'while compacting')).toBe(false)
  await reply(4, 'thread/compact/start', {})
  expect(sent.at(-1)).toMatchObject({ params: { threadId: 'th' } })
  child.stdout.push(notify('turn/started', { turn: { id: 'c1' } }))
  child.stdout.push(
    notify('item/completed', { turnId: 'c1', item: { id: 'i1', type: 'contextCompaction' } })
  )
  child.stdout.push(notify('turn/completed', { turn: { id: 'c1', status: 'completed' } }))
  await vi.waitFor(() => expect(session.sendUser('compact', 'after')).toBe(true))
  // No usage update followed, so the turn's end closes it without postTokens.
  expect(events.filter((e) => e.type === 'agent:compaction')).toMatchObject([
    { compactionPhase: 'started' },
    { compactionPhase: 'completed', compactionTrigger: 'manual' }
  ])
  await reply(5, 'turn/start', { turn: { id: 't2' } })
  child.stdout.push(notify('turn/completed', { turn: { id: 't2', status: 'completed' } }))

  // `turn/started` sharing the response's read: found in the early queue.
  await vi.waitFor(() => expect(session.compact('compact')).toBe(true))
  await vi.waitFor(() =>
    expect(sent.find((x) => x.id === 6)).toMatchObject({ method: 'thread/compact/start' })
  )
  child.stdout.push(
    notify('turn/started', { turn: { id: 'c2' } }) + JSON.stringify({ id: 6, result: {} }) + '\n'
  )
  child.stdout.push(notify('turn/completed', { turn: { id: 'c2', status: 'completed' } }))
  await vi.waitFor(() => expect(session.compact('compact')).toBe(true))
  session.stopAll()
})

it('routes /review to Codex App Server review/start and renders exitedReviewMode output', async () => {
  expect(parseCodexReviewTarget('hello')).toBeNull()
  expect(parseCodexReviewTarget('/review')).toEqual({ type: 'uncommittedChanges' })
  expect(parseCodexReviewTarget('/review --base main')).toEqual({
    type: 'baseBranch',
    branch: 'main'
  })
  expect(parseCodexReviewTarget('/review --commit abc123 Fix auth')).toEqual({
    type: 'commit',
    sha: 'abc123',
    title: 'Fix auth'
  })
  expect(parseCodexReviewTarget('/review check edge cases')).toEqual({
    type: 'custom',
    instructions: 'check edge cases'
  })

  const session = new CodexAppServerSession()
  const { child, sent } = fake()
  h.spawn.mockReturnValueOnce(child)
  const events: import('@shared/streamEvents').StreamEvent[] = []
  vi.mocked(broadcast).mockImplementation((channel, ...args) => {
    if (channel === 'parser:event') events.push(...(args[0] as typeof events))
  })
  const push = (frame: unknown): boolean => child.stdout.push(JSON.stringify(frame) + '\n')
  const notify = (method: string, params: object): boolean =>
    push({ method, params: { threadId: 't', turnId: 'r1', ...params } })

  const started = session.start({ conversationId: 'rev', cwd: '/workspace' })
  await vi.waitFor(() => expect(sent).toHaveLength(1))
  push({ id: 1, result: { userAgent: 'fake' } })
  await vi.waitFor(() => expect(sent[2]?.method).toBe('thread/start'))
  push({ id: 2, result: { thread: { id: 't' } } })
  await started

  expect(session.sendUser('rev', '/review --base main')).toBe(true)
  await vi.waitFor(() => expect(sent[3]?.method).toBe('review/start'))
  expect(sent[3]).toMatchObject({
    method: 'review/start',
    params: { threadId: 't', target: { type: 'baseBranch', branch: 'main' }, delivery: 'inline' }
  })

  push({ id: 3, result: { reviewThreadId: 't', turn: { id: 'r1', status: 'inProgress' } } })
  notify('item/completed', {
    item: { id: 'ex1', type: 'exitedReviewMode', review: 'Looks solid. One nit in foo.ts.' }
  })
  notify('turn/completed', { turn: { id: 'r1', status: 'completed' } })

  await vi.waitFor(() => expect(events.some((e) => e.type === 'turn:end')).toBe(true))
  expect(events.find((e) => e.type === 'agent:reasoning')?.content).toBe(
    'Looks solid. One nit in foo.ts.'
  )
  session.stopAll()
})

it('does not call the history lost when starting fails after the thread resumed', async () => {
  const session = new CodexAppServerSession()
  const { child, sent } = fake()
  h.spawn.mockReturnValueOnce(child)
  const pending = session.start({ conversationId: 'late-error', cwd: '/w', resumeSessionId: 'old' })
  const reply = async (id: number, result: unknown): Promise<void> => {
    await vi.waitFor(() => expect(sent.some((x) => x.id === id)).toBe(true))
    child.stdout.push(JSON.stringify({ id, result }) + '\n')
  }
  await reply(1, { userAgent: 'fake' })
  await reply(2, { thread: { id: 'old', turns: [] } })
  await vi.waitFor(() => expect(sent.some((x) => x.id === 3)).toBe(true))
  vi.mocked(broadcast).mockImplementationOnce(() => {
    throw new Error('window gone')
  })
  await reply(3, { thread: { id: 'old' } })
  await expect(pending).rejects.toThrow('window gone')
  expect(session.lostResume('late-error')).toBe(false)
})
