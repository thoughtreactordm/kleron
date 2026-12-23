/**
 * WS31-2: repeated agent stderr lines collapse through
 * `createRepeatCollapser` at the `spawnLink` callback — one diag record for
 * a flood, the held count surfacing as `repeats` on the next report after
 * the window. Brand-agnostic (driven here through the Muse profile, whose
 * host bridge repeats one complaint per tool batch); the retained stderr
 * tail behind exit diagnostics is captured upstream in acpProcess and is
 * untouched (existing crash/exit suites cover it).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MuseAcpSession, type MuseSessionDeps } from '../../muse/museChat'
import type { AcpExit, AcpProcess } from '../acpProcess'
import { createFakeAcpAgent, type FakeAcpAgent } from '../../kiro/__tests__/fakeAcpAgent'
import type { FixtureEntry } from '../../kiro/__tests__/fixtures'

const ENTRIES: FixtureEntry[] = [
  {
    dir: 'client',
    t: 0,
    msg: {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'kleron-probe' } }
    }
  },
  {
    dir: 'agent',
    t: 1,
    msg: {
      jsonrpc: '2.0',
      id: 1,
      result: { protocolVersion: 1, agentCapabilities: { loadSession: true } }
    }
  },
  {
    dir: 'client',
    t: 2,
    msg: {
      jsonrpc: '2.0',
      id: 2,
      method: 'session/new',
      params: { cwd: '/tmp/ws31-acp-probe', mcpServers: [] }
    }
  },
  {
    dir: 'agent',
    t: 3,
    msg: {
      jsonrpc: '2.0',
      id: 2,
      result: {
        sessionId: 'sess-1',
        configOptions: [
          {
            id: 'mode',
            name: 'mode',
            type: 'select',
            currentValue: 'onRequest',
            options: [{ value: 'onRequest', name: 'onRequest' }]
          }
        ]
      }
    }
  }
]

const FLOOD =
  'muse acp: skipped a host `turn/toolBatchSubmitted`: this agent does not know the notification'

interface Harness {
  session: MuseAcpSession
  logs: Array<{ event: string; id: string; meta?: Record<string, unknown> }>
  stderrLines(convId?: string): Array<Record<string, unknown> | undefined>
  emitStderr(line: string, convId?: string): void
  crashLink(convId: string): void
  tail(): string[]
}

function harness(deps: Partial<MuseSessionDeps> = {}): Harness {
  const logs: Harness['logs'] = []
  let lastConvId = 'c1'
  const stderrByConv = new Map<string, (line: string) => void>()
  const fakeByConv = new Map<string, FakeAcpAgent>()
  const tail = ['last diagnostic line']
  const session = new MuseAcpSession({
    spawn: (_cwd, cb, conversationId) => {
      const id = conversationId ?? 'c1'
      lastConvId = id
      stderrByConv.set(id, cb)
      const fake = createFakeAcpAgent({ fixture: ENTRIES })
      fakeByConv.set(id, fake)
      let resolveExit!: (exit: AcpExit) => void
      const exited = new Promise<AcpExit>((r) => (resolveExit = r))
      const proc: AcpProcess = {
        stream: fake.clientStream,
        exited,
        terminate: () => {
          resolveExit({ code: 0, signal: null })
          fake.connection.close()
          return exited
        },
        stderrTail: () => tail
      }
      void fake.connection.closed.then(() => resolveExit({ code: null, signal: 'SIGKILL' }))
      return proc
    },
    emit: () => {},
    broadcast: () => {},
    turnTimeoutMs: () => 60_000,
    idleTimeoutMs: () => 60_000,
    resolveCwd: (cwd) => cwd || '/tmp',
    clientVersion: () => '0.0.0-test',
    spawnEnv: () => ({ PATH: process.env.PATH ?? '' }),
    log: (event, id, meta) => void logs.push({ event, id, meta }),
    ...deps
  })
  return {
    session,
    logs,
    stderrLines: (convId) =>
      logs
        .filter((l) => l.event === 'stderr' && (convId === undefined || l.id === convId))
        .map((l) => l.meta),
    emitStderr: (line, convId) => stderrByConv.get(convId ?? lastConvId)?.(line),
    crashLink: (convId) => fakeByConv.get(convId)?.crash(),
    tail: () => tail
  }
}

let current: Harness | null = null
afterEach(async () => {
  vi.restoreAllMocks()
  current?.session.stopAll()
  await current?.session.whenIdle()
  current = null
})

describe('ACP stderr repeat collapse (WS31-2)', () => {
  it('reports a flood once, then again after the window with the held repeats', async () => {
    let now = 1_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const h = (current = harness())
    await h.session.start({ conversationId: 'c1', cwd: '/tmp/ws31-acp-probe' })

    for (let i = 0; i < 5; i++) h.emitStderr(FLOOD)
    expect(h.stderrLines()).toEqual([{ line: FLOOD }])

    // A distinct line reports immediately, with no repeats attached.
    h.emitStderr('a different diagnostic')
    expect(h.stderrLines()).toEqual([{ line: FLOOD }, { line: 'a different diagnostic' }])

    // Still inside the 60s window: held, nothing logged.
    now += 59_999
    h.emitStderr(FLOOD)
    expect(h.stderrLines()).toHaveLength(2)

    // Past the window: reports again carrying the held count (4 repeats
    // from the first burst + 1 held at the boundary).
    now += 1
    h.emitStderr(FLOOD)
    expect(h.stderrLines()).toEqual([
      { line: FLOOD },
      { line: 'a different diagnostic' },
      { line: FLOOD, repeats: 5 }
    ])

    // The retained tail behind exit diagnostics is untouched by collapsing.
    expect(h.tail()).toEqual(['last diagnostic line'])
  })

  it('keys collapse on the first 200 chars: same-prefix lines hold, differing-prefix lines report', async () => {
    // Pinning the deliberate trade-off: the key is the line's first 200
    // chars (`line.slice(0, 200)` at the spawnLink callback), so a flood
    // template that varies only past char 200 — ids, counts, paths at the
    // tail — collapses as one cause, while any difference inside the prefix
    // is a distinct line. Full-line keys would keep long unique lines as
    // map keys; the prefix bounds key memory.
    const now = 2_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const h = (current = harness())
    await h.session.start({ conversationId: 'c1', cwd: '/tmp/ws31-acp-probe' })

    const prefix = 'x'.repeat(200)
    h.emitStderr(`${prefix}-aaa`)
    h.emitStderr(`${prefix}-bbb`)
    expect(h.stderrLines()).toEqual([{ line: `${prefix}-aaa` }])

    h.emitStderr(`y${'x'.repeat(199)}-ccc`)
    expect(h.stderrLines()).toEqual([
      { line: `${prefix}-aaa` },
      { line: `y${'x'.repeat(199)}-ccc` }
    ])
  })

  it('isolates collapse state per conversation so concurrent chats never suppress each other', async () => {
    const now = 3_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const h = (current = harness())
    await h.session.start({ conversationId: 'c1', cwd: '/tmp/ws31-acp-probe' })
    await h.session.start({ conversationId: 'c2', cwd: '/tmp/ws31-acp-probe' })

    h.emitStderr(FLOOD, 'c1')
    h.emitStderr(FLOOD, 'c1')
    h.emitStderr(FLOOD, 'c2')

    expect(h.stderrLines('c1')).toEqual([{ line: FLOOD }])
    expect(h.stderrLines('c2')).toEqual([{ line: FLOOD }])
  })

  it('resets collapse state when a conversation stops and restarts', async () => {
    const now = 4_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const h = (current = harness())
    await h.session.start({ conversationId: 'c1', cwd: '/tmp/ws31-acp-probe' })

    h.emitStderr(FLOOD, 'c1')
    h.emitStderr(FLOOD, 'c1')
    h.session.stop('c1', 'model-switch')
    await h.session.whenIdle()

    await h.session.start({ conversationId: 'c1', cwd: '/tmp/ws31-acp-probe' })
    h.emitStderr(FLOOD, 'c1')

    expect(h.stderrLines('c1')).toEqual([
      { line: FLOOD },
      { line: FLOOD, repeats: 1, flushed: true },
      { line: FLOOD }
    ])
  })

  it('flushes held repeats on stop and on unexpected link-down so crash storms surface their count', async () => {
    const now = 5_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const h = (current = harness())
    await h.session.start({ conversationId: 'c1', cwd: '/tmp/ws31-acp-probe' })
    await h.session.start({ conversationId: 'c2', cwd: '/tmp/ws31-acp-probe' })

    for (let i = 0; i < 5; i++) h.emitStderr(FLOOD, 'c1')
    h.session.stop('c1', 'model-switch')
    expect(h.stderrLines('c1')).toEqual([
      { line: FLOOD },
      { line: FLOOD, repeats: 4, flushed: true }
    ])

    for (let i = 0; i < 4; i++) h.emitStderr(FLOOD, 'c2')
    h.crashLink('c2')
    await vi.waitFor(() =>
      expect(h.stderrLines('c2')).toEqual([
        { line: FLOOD },
        { line: FLOOD, repeats: 3, flushed: true }
      ])
    )
  })

  it('strips leading ISO timestamps and PID prefixes so timestamped floods still collapse', async () => {
    const now = 6_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const h = (current = harness())
    await h.session.start({ conversationId: 'c1', cwd: '/tmp/ws31-acp-probe' })

    h.emitStderr('[2026-12-16T13:00:01.100Z] host notification unsupported', 'c1')
    h.emitStderr('[2026-12-16T13:00:01.250Z] host notification unsupported', 'c1')
    h.emitStderr('2026-12-16 13:00:02 [pid 4242] host notification unsupported', 'c1')

    expect(h.stderrLines('c1')).toEqual([
      { line: '[2026-12-16T13:00:01.100Z] host notification unsupported' }
    ])

    h.session.stop('c1', 'model-switch')
    expect(h.stderrLines('c1')).toEqual([
      { line: '[2026-12-16T13:00:01.100Z] host notification unsupported' },
      { line: 'host notification unsupported', repeats: 2, flushed: true }
    ])
  })
})
