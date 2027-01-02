import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import type { SessionNotification } from '@agentclientprotocol/sdk'
import type { PermissionDecision } from '../../../../shared/permissions'
import type { StreamEvent } from '../../../../shared/streamEvents'
import { KleronMcpInteractionBroker } from '../../../services/KleronMcpInteractionBroker'
import { KiroAcpSession, type KiroSessionDeps } from '../KiroAcpSession'
import { KIRO_V3_REQUIRED_MESSAGE } from '../kiroProcess'
import type { KiroDecide } from './kiroAcp'
import type { AcpExit as KiroExit, AcpProcess as KiroProcess } from '../../acp/acpProcess'
import {
  createFakeAcpAgent,
  type Exchange,
  type FakeAcpAgent,
  type FakeAcpAgentOptions
} from './fakeAcpAgent'
import { loadFixture, wireMessages, type FixtureEntry } from './fixtures'

type Update = SessionNotification['update']

interface Spawned {
  fake: FakeAcpAgent
  alive: boolean
  oomRuledOut?: boolean
}

interface Harness {
  session: KiroAcpSession
  events: StreamEvent[]
  updates: Array<{ conversationId: string; update: Update }>
  logs: Array<{ event: string; conversationId: string; meta?: Record<string, unknown> }>
  spawned: Spawned[]
  live(): number
  /** Lifecycle events for one conversation, by type (content events left out). */
  types(conversationId: string): string[]
  /** The assistant text streamed for one conversation. */
  text(conversationId: string): string
}

const LIFECYCLE_EVENTS = new Set([
  'agent:started',
  'agent:complete',
  'agent:error',
  'agent:warning',
  'turn:start',
  'turn:end'
])

/** A fake child: the fake ACP agent plus an exit that fires on terminate or crash. */
function fakeProcess(spawned: Spawned, stderr: string[] = []): KiroProcess {
  let resolveExit!: (exit: KiroExit) => void
  const exited = new Promise<KiroExit>((r) => (resolveExit = r))
  const exit = (e: KiroExit): void => {
    spawned.alive = false
    resolveExit(e)
  }
  void spawned.fake.connection.closed.then(() =>
    exit({ code: null, signal: 'SIGKILL', oomRuledOut: spawned.oomRuledOut })
  )
  return {
    stream: spawned.fake.clientStream,
    exited,
    terminate: () => {
      exit({ code: 0, signal: null })
      spawned.fake.connection.close()
      return exited
    },
    stderrTail: () => stderr
  }
}

/**
 * A session whose spawns pop the next scripted fake. Each spec is a fixture
 * plus optional faults; a `KiroProcess` factory overrides the fake entirely.
 */
function harness(
  scripts: Array<FakeAcpAgentOptions | ((spawned: Spawned[]) => KiroProcess)>,
  deps: Partial<KiroSessionDeps> = {}
): Harness {
  const events: StreamEvent[] = []
  const updates: Harness['updates'] = []
  const logs: Harness['logs'] = []
  const spawned: Spawned[] = []
  const queue = [...scripts]
  const session = new KiroAcpSession({
    spawn: () => {
      const script = queue.shift()
      if (!script) throw new Error('no scripted kiro process left')
      if (typeof script === 'function') return script(spawned)
      const s: Spawned = { fake: createFakeAcpAgent(script), alive: true }
      spawned.push(s)
      return fakeProcess(s)
    },
    emit: (e) => void events.push(e),
    broadcast: () => {},
    turnTimeoutMs: () => 60_000,
    idleTimeoutMs: () => 60_000,
    resolveCwd: (cwd) => cwd || '/tmp',
    clientVersion: () => '0.0.0-test',
    spawnEnv: () => ({ PATH: process.env.PATH ?? '' }),
    onUpdate: (conversationId, update) => void updates.push({ conversationId, update }),
    log: (event, conversationId, meta) => void logs.push({ event, conversationId, meta }),
    ...deps
  })
  return {
    session,
    events,
    updates,
    logs,
    spawned,
    live: () => spawned.filter((s) => s.alive).length,
    types: (id) =>
      events
        .filter((e) => e.agentId === `stream:${id}` && LIFECYCLE_EVENTS.has(e.type))
        .map((e) => e.type),
    text: (id) =>
      events
        .filter((e) => e.agentId === `stream:${id}` && e.type === 'agent:reasoning')
        .map((e) => e.content)
        .join('')
  }
}

/** Resolve once `predicate` holds, polling the event loop. */
async function until(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for condition')
    await new Promise((r) => setTimeout(r, 5))
  }
}

const turnEnds = (h: Harness, id: string): number =>
  h.types(id).filter((t) => t === 'turn:end').length

let current: Harness | null = null
afterEach(async () => {
  current?.session.stopAll()
  await current?.session.whenIdle()
  current = null
})

describe('KiroAcpSession', () => {
  it('runs two isolated multi-turn conversations, one process each', async () => {
    const h = (current = harness([{ fixture: 'replay-load-seed' }, { fixture: 'streaming' }]))
    await Promise.all([
      h.session.start({ conversationId: 'a', cwd: '/tmp/a', model: 'auto' }),
      h.session.start({ conversationId: 'b', cwd: '/tmp/b' })
    ])
    expect(h.live()).toBe(2)
    const idA = h.session.getSessionId('a')
    const idB = h.session.getSessionId('b')
    expect(idA).toMatch(/^sess_/)
    expect(idB).toMatch(/^sess_/)
    expect(idA).not.toBe(idB)

    for (let turn = 1; turn <= 2; turn++) {
      expect(h.session.sendUser('a', `a${turn}`)).toBe(true)
      expect(h.session.sendUser('b', `b${turn}`)).toBe(true)
      await until(() => turnEnds(h, 'a') === turn && turnEnds(h, 'b') === turn)
    }

    for (const id of ['a', 'b']) {
      expect(h.types(id)).toEqual([
        'agent:started',
        'turn:start',
        'turn:end',
        'turn:start',
        'turn:end'
      ])
    }
    const started = h.events.find((e) => e.type === 'agent:started' && e.agentId === 'stream:a')
    expect(started?.sessionId).toBe(idA)
    // Each turn's answer streamed into its own conversation.
    expect(h.text('a')).not.toBe('')
    expect(h.text('b')).not.toBe('')
    expect(h.text('a')).not.toBe(h.text('b'))
    // Each conversation's prompts went to its own process, with its own session id.
    const prompts = (s: Spawned): unknown[] =>
      s.fake.received
        .filter((r) => r.method === 'session/prompt')
        .map((r) => (r.params as { sessionId: string }).sessionId)
    expect(prompts(h.spawned[0])).toEqual([idA, idA])
    expect(prompts(h.spawned[1])).toEqual([idB, idB])
    // The initial model and shell type travel as `_meta.kiro` on session/new.
    const created = h.spawned[0].fake.received.find((r) => r.method === 'session/new')
    expect((created?.params as { _meta: unknown })._meta).toEqual({
      kiro: { shellType: expect.any(String), modelId: 'auto' }
    })
  })

  it('normalizes live tool calls into chat events', async () => {
    const h = (current = harness([{ fixture: 'streaming' }]))
    await h.session.start({ conversationId: 's', cwd: '/tmp/kiro-probe/ws-stream' })
    h.session.sendUser('s', 'edit notes.txt')
    await until(() => turnEnds(h, 's') === 1)
    const turn = h.events.slice(h.events.findIndex((e) => e.type === 'turn:start'))
    const types = new Set(turn.map((e) => e.type))
    for (const type of [
      'agent:reasoning',
      'agent:tool-use',
      'agent:file-edit',
      'agent:shell-cmd'
    ]) {
      expect(types).toContain(type)
    }
    expect(turn.find((e) => e.type === 'agent:file-edit')?.toolInput).toMatchObject({
      file_path: 'notes.txt'
    })
    expect(JSON.stringify(h.events)).not.toContain('file://')
    expect(turnEnds(h, 's')).toBe(1)
  })

  it('settles on the prompt response, not on Kiro’s turn_end info update', async () => {
    const h = (current = harness([{ fixture: 'enforcement-client-caps' }]))
    await h.session.start({ conversationId: 'c', cwd: '/tmp/c' })
    for (let turn = 1; turn <= 3; turn++) {
      h.session.sendUser('c', `turn ${turn}`)
      await until(() => turnEnds(h, 'c') === turn)
    }
    const turnEndInfo = h.updates.filter(
      ({ update }) =>
        update.sessionUpdate === 'session_info_update' &&
        (update._meta as { kiro?: { kind?: string } } | undefined)?.kiro?.kind === 'turn_end'
    )
    expect(turnEndInfo.length).toBeGreaterThan(0)
    expect(turnEnds(h, 'c')).toBe(3)
    // Permissions are rejected until the card is wired.
    const replies = h.spawned[0].fake.exchanges
      .filter((e) => e.method === 'session/request_permission')
      .map((e) => e.reply)
    expect(replies).toEqual([
      { outcome: { outcome: 'selected', optionId: 'reject' } },
      { outcome: { outcome: 'selected', optionId: 'reject' } }
    ])
  })

  it('answers an unknown agent request with an error instead of hanging', async () => {
    const h = (current = harness([{ fixture: 'enforcement-client-caps' }]))
    await h.session.start({ conversationId: 'u', cwd: '/tmp/u' })
    h.session.sendUser('u', 'read notes.txt')
    await until(() => turnEnds(h, 'u') === 1)
    const shellType = h.spawned[0].fake.exchanges.find(
      (e) => e.method === '_kiro/terminal/shell_type'
    )
    expect(shellType?.error).toBeDefined()
    expect(h.logs).toContainEqual(
      expect.objectContaining({
        event: 'unknown-request',
        meta: { method: '_kiro/terminal/shell_type' }
      })
    )
  })

  it('resumes with session/load and drops the replayed transcript', async () => {
    const seedId = wireMessages(loadFixture('replay-load'))
      .map((e) => e.msg)
      .find((m) => m.method === 'session/load')!.params!.sessionId as string
    const h = (current = harness([{ fixture: 'replay-load' }]))
    await h.session.start({ conversationId: 'r', cwd: '/tmp/r', resumeSessionId: seedId })

    const load = h.spawned[0].fake.received.find((r) => r.method === 'session/load')
    expect(load?.params).toMatchObject({ sessionId: seedId, cwd: '/tmp/r', mcpServers: [] })
    expect(h.spawned[0].fake.received.some((r) => r.method === 'session/new')).toBe(false)
    expect(h.session.getSessionId('r')).toBe(seedId)
    expect(h.events.find((e) => e.type === 'agent:started')?.sessionId).toBe(seedId)
    expect(h.types('r')).not.toContain('agent:warning')

    // Only the one live update survived the load; none of the replay did.
    expect(h.updates.map((u) => u.update.sessionUpdate)).toEqual(['config_option_update'])
    expect(h.logs.find((l) => l.event === 'session-load')?.meta?.replayDropped).toBeGreaterThan(0)
    expect(h.text('r')).toBe('')

    h.session.sendUser('r', 'Add 1 to that number.')
    await until(() => turnEnds(h, 'r') === 1)
    const replayed = h.updates.filter(
      ({ update }) => (update._meta as { kiro?: { replay?: boolean } } | undefined)?.kiro?.replay
    )
    expect(replayed).toEqual([])
    // Exactly the live answer reaches the chat, none of the replayed history.
    const live = h.updates
      .map(({ update }) => update)
      .filter((u) => u.sessionUpdate === 'agent_message_chunk')
      .map((u) => (u.content.type === 'text' ? u.content.text : ''))
      .join('')
    expect(live).not.toBe('')
    expect(h.text('r')).toBe(live)

    // The replayed `turn_completion` summaries never reach the credit totals: only the live turn
    // is billed.
    const billed = h.events.filter((e) => e.type === 'agent:usage' && e.creditsUsed != null)
    expect(billed).toHaveLength(1)
    expect(billed[0].turnCount).toBe(1)
    expect(billed[0].creditsUsed).toBeCloseTo(0.012962586069651741)
  })

  it('falls back to session/new with a warning when the resume id is refused', async () => {
    const h = (current = harness([{ fixture: 'basic-prompt' }]))
    // basic-prompt has no session/load step, so the fake answers it with an error.
    await h.session.start({ conversationId: 'f', cwd: '/tmp/f', resumeSessionId: 'sess_gone' })
    expect(h.session.getSessionId('f')).toMatch(/^sess_/)
    expect(h.session.getSessionId('f')).not.toBe('sess_gone')
    expect(h.types('f')).toEqual(['agent:warning', 'agent:started'])
  })

  it('opens a new session, quietly, when session/load restores nothing', async () => {
    // Live Kiro (2.27) answers a load of an id it doesn't have with an empty session.
    const fixture: FixtureEntry[] = [
      ...loadFixture('basic-prompt'),
      { dir: 'client', t: 0, msg: { jsonrpc: '2.0', id: 9001, method: 'session/load' } },
      { dir: 'agent', t: 0, msg: { jsonrpc: '2.0', id: 9001, result: {} } }
    ]
    const h = (current = harness([{ fixture }]))
    await h.session.start({ conversationId: 'e', cwd: '/tmp/e', resumeSessionId: 'sess_unknown' })
    const methods = h.spawned[0].fake.received.map((r) => r.method)
    expect(methods).toContain('session/load')
    expect(methods).toContain('session/new')
    expect(h.session.getSessionId('e')).toMatch(/^sess_/)
    expect(h.session.getSessionId('e')).not.toBe('sess_unknown')
    // There was no history to lose, so no warning; the new id is the signal.
    expect(h.types('e')).toEqual(['agent:started'])
  })

  it('does not take a command list during session/load for restored history', async () => {
    const update = { sessionUpdate: 'available_commands_update', availableCommands: [] }
    const params = { sessionId: 'sess_unknown', update }
    const fixture: FixtureEntry[] = [
      ...loadFixture('basic-prompt'),
      { dir: 'client', t: 0, msg: { jsonrpc: '2.0', id: 9001, method: 'session/load' } },
      { dir: 'agent', t: 0, msg: { jsonrpc: '2.0', method: 'session/update', params } },
      { dir: 'agent', t: 0, msg: { jsonrpc: '2.0', id: 9001, result: {} } }
    ]
    const h = (current = harness([{ fixture }]))
    await h.session.start({ conversationId: 'l', cwd: '/tmp/l', resumeSessionId: 'sess_unknown' })
    expect(h.spawned[0].fake.received.map((r) => r.method)).toContain('session/new')
    expect(h.session.getSessionId('l')).not.toBe('sess_unknown')
  })

  it('cancels mid-turn and settles once as interrupted', async () => {
    const h = (current = harness([{ fixture: 'cancel' }]))
    await h.session.start({ conversationId: 'x', cwd: '/tmp/x' })
    h.session.sendUser('x', 'run something slow')
    await until(() => h.updates.length > 0)
    expect(h.session.sendUser('x', 'second prompt while busy')).toBe(false)

    h.session.interrupt('x')
    await until(() => turnEnds(h, 'x') === 1)
    expect(h.events.filter((e) => e.type === 'turn:end').map((e) => e.message)).toEqual([
      'interrupted'
    ])
    expect(h.spawned[0].fake.received.map((r) => r.method)).toContain('session/cancel')

    // The session stays usable after a cancel.
    expect(h.session.sendUser('x', 'next')).toBe(true)
    await until(() => turnEnds(h, 'x') === 2)
    expect(h.session.isAlive('x')).toBe(true)
  })

  it.each([true, false])('calls it a crash only with memory ruled out (%s)', async (ruledOut) => {
    const h = (current = harness([
      { fixture: 'basic-prompt', crash: { method: 'session/prompt', afterOutbound: 3 } }
    ]))
    await h.session.start({ conversationId: 'k', cwd: '/tmp/k' })
    h.session.sendUser('k', 'pong?')
    h.spawned[0].oomRuledOut = ruledOut
    await until(() => h.types('k').includes('agent:error'))
    const error = h.events.find((e) => e.type === 'agent:error')!
    expect(error.errorCode).toBe(ruledOut ? 'process-died' : undefined)
  })

  it('reports a child crash mid-turn once, settles the turn and marks the entry dead', async () => {
    const h = (current = harness(
      [{ fixture: 'basic-prompt', crash: { method: 'session/prompt', afterOutbound: 3 } }],
      { onProcessExit: (id) => void exits.push(id) }
    ))
    const exits: string[] = []
    await h.session.start({ conversationId: 'k', cwd: '/tmp/k' })
    h.session.sendUser('k', 'pong?')
    await until(() => h.types('k').includes('agent:error'))
    await new Promise((r) => setTimeout(r, 50))

    expect(h.types('k')).toEqual(['agent:started', 'turn:start', 'agent:error'])
    const error = h.events.find((e) => e.type === 'agent:error')!
    expect(error.message).toMatch(/Kiro CLI was killed \(SIGKILL\)/)
    expect(error.message).toMatch(/Send your message again/)
    expect(h.session.isAlive('k')).toBe(false)
    expect(h.session.sendUser('k', 'again')).toBe(false)
    expect(exits).toEqual(['k'])
    expect(h.live()).toBe(0)
  })

  it('cancels a stalled turn and settles it with an actionable warning', async () => {
    const h = (current = harness(
      [{ fixture: 'basic-prompt', stall: { method: 'session/prompt' } }],
      {
        turnTimeoutMs: () => 100,
        watchdogTickMs: 20,
        cancelGraceMs: 50
      }
    ))
    await h.session.start({ conversationId: 's', cwd: '/tmp/s' })
    h.session.sendUser('s', 'pong?')
    await until(() => turnEnds(h, 's') === 1)

    expect(h.types('s')).toEqual(['agent:started', 'turn:start', 'agent:warning', 'turn:end'])
    expect(h.events.find((e) => e.type === 'agent:warning')?.message).toMatch(
      /no progress .*Turn Timeout/
    )
    // The stalled child ignored the cancel, so it was recycled; the entry lives on.
    expect(h.logs.map((l) => l.event)).toEqual(expect.arrayContaining(['stall', 'cancel-ignored']))
    await h.session.whenIdle()
    expect(h.live()).toBe(0)
    expect(h.session.isAlive('s')).toBe(true)
  })

  it('keeps the process when Kiro honours the stall cancel', async () => {
    // `cancel` goes quiet mid-turn until the client sends session/cancel.
    const h = (current = harness([{ fixture: 'cancel' }], {
      turnTimeoutMs: () => 100,
      watchdogTickMs: 20,
      suspendTimeoutDuringTools: () => false
    }))
    await h.session.start({ conversationId: 't', cwd: '/tmp/t' })
    h.session.sendUser('t', 'run something slow')
    await until(() => turnEnds(h, 't') === 1)

    expect(h.types('t')).toEqual(['agent:started', 'turn:start', 'agent:warning', 'turn:end'])
    expect(h.spawned[0].fake.received.map((r) => r.method)).toContain('session/cancel')
    expect(h.logs.map((l) => l.event)).not.toContain('cancel-ignored')
    expect(h.live()).toBe(1)
  })

  it('does not cancel a turn as stalled while a tool runs silently', async () => {
    // `cancel` leaves its sleep command in progress until the client sends session/cancel.
    const h = (current = harness([{ fixture: 'cancel' }], {
      turnTimeoutMs: () => 100,
      watchdogTickMs: 20
    }))
    await h.session.start({ conversationId: 'q', cwd: '/tmp/q' })
    h.session.sendUser('q', 'run something slow')
    await until(() => h.updates.some(({ update }) => update.sessionUpdate === 'tool_call'))
    await new Promise((r) => setTimeout(r, 400))

    expect(h.logs.map((l) => l.event)).not.toContain('stall')
    expect(h.types('q')).toEqual(['agent:started', 'turn:start'])
  })

  it('rejects the V2 engine with an actionable error', async () => {
    const h = (current = harness([{ fixture: 'engine-v2' }]))
    await expect(h.session.start({ conversationId: 'v', cwd: '/tmp/v' })).rejects.toThrow(
      KIRO_V3_REQUIRED_MESSAGE
    )
    expect(h.events.map((e) => [e.type, e.message])).toEqual([
      ['agent:error', KIRO_V3_REQUIRED_MESSAGE]
    ])
    expect(h.session.isAlive('v')).toBe(false)
    await h.session.whenIdle()
    expect(h.live()).toBe(0)
  })

  it('tells a signed-out user to log in', async () => {
    const h = (current = harness([
      () => {
        // A child that exits 1 before answering initialize, like `signed-out`.
        const never = new TransformStream()
        return {
          stream: { readable: never.readable, writable: new WritableStream() },
          exited: Promise.resolve({ code: 1, signal: null }),
          terminate: () => Promise.resolve({ code: 1, signal: null }),
          stderrTail: () => ['error: You are not logged in, please log in with kiro-cli login']
        }
      }
    ]))
    await expect(h.session.start({ conversationId: 'o', cwd: '/tmp/o' })).rejects.toThrow(
      'Kiro CLI is signed out. Run `kiro-cli login`, then retry.'
    )
  })

  it('reaps an idle process and re-spawns with session/load on the next send', async () => {
    let idleMs = 60_000
    const h = (current = harness([{ fixture: 'replay-load-seed' }, { fixture: 'replay-load' }], {
      idleTimeoutMs: () => idleMs
    }))
    await h.session.start({ conversationId: 'i', cwd: '/tmp/i' })
    const id = h.session.getSessionId('i')
    h.session.sendUser('i', 'remember 41')
    idleMs = 30
    await until(() => turnEnds(h, 'i') === 1)
    await until(() => h.logs.some((l) => l.event === 'idle-reap'))
    await h.session.whenIdle()
    expect(h.live()).toBe(0)
    expect(h.session.isAlive('i')).toBe(true)

    idleMs = 60_000
    h.session.sendUser('i', 'add 1')
    await until(() => turnEnds(h, 'i') === 2)
    expect(h.spawned).toHaveLength(2)
    expect(
      h.spawned[1].fake.received.find((r) => r.method === 'session/load')?.params
    ).toMatchObject({ sessionId: id })
    // One agent:started for the conversation, however many processes it took.
    expect(h.types('i').filter((t) => t === 'agent:started')).toHaveLength(1)
  })

  it('stopAll leaves no live children and no unresolved requests', async () => {
    const h = (current = harness([
      { fixture: 'basic-prompt', stall: { method: 'session/prompt' } },
      { fixture: 'streaming' }
    ]))
    await h.session.start({ conversationId: 'p', cwd: '/tmp/p' })
    await h.session.start({ conversationId: 'q', cwd: '/tmp/q' })
    h.session.sendUser('p', 'stalls forever')
    await until(() => h.spawned[0].fake.received.some((r) => r.method === 'session/prompt'))

    h.session.stopAll()
    await h.session.whenIdle()
    expect(h.live()).toBe(0)
    // Closing each connection rejected whatever was still pending on it.
    await Promise.all(h.spawned.map((s) => s.fake.connection.closed))
    for (const id of ['p', 'q']) {
      expect(h.session.isAlive(id)).toBe(false)
      expect(h.types(id).at(-1)).toBe('agent:complete')
      expect(h.types(id)).not.toContain('agent:error')
    }
  })
})

const FORK_WARNING =
  "Kiro couldn't fork the Familiar run's session, so this chat starts a new Kiro session without that context."

/**
 * Recorded V3 fixtures advertise `sessionCapabilities.fork`. Drop it so a start
 * sees an agent that cannot fork (loading the original would continue it).
 */
function withoutFork(entries: FixtureEntry[]): FixtureEntry[] {
  return entries.map((entry) => {
    if (entry.dir !== 'agent' || entry.msg.result == null || typeof entry.msg.result !== 'object') {
      return entry
    }
    const result = entry.msg.result as {
      agentCapabilities?: { sessionCapabilities?: Record<string, unknown> }
    }
    const agentCapabilities = result.agentCapabilities
    const caps = agentCapabilities?.sessionCapabilities
    if (!agentCapabilities || !caps || !('fork' in caps)) return entry
    const sessionCapabilities = { ...caps }
    delete sessionCapabilities.fork
    return {
      ...entry,
      msg: {
        ...entry.msg,
        result: { ...result, agentCapabilities: { ...agentCapabilities, sessionCapabilities } }
      }
    }
  })
}

describe('KiroAcpSession fork', () => {
  it('forks the resume id when the agent advertises session/fork', async () => {
    const h = (current = harness([{ fixture: 'basic-prompt', fork: { sessionId: 'sess_forked' } }]))
    await h.session.start({
      conversationId: 'k',
      cwd: '/tmp/k',
      resumeSessionId: 'sess_original',
      forkSession: true
    })
    const fork = h.spawned[0].fake.received.find((r) => r.method === 'session/fork')
    expect(fork?.params).toMatchObject({ sessionId: 'sess_original', cwd: '/tmp/k' })
    expect(h.spawned[0].fake.received.some((r) => r.method === 'session/load')).toBe(false)
    expect(h.spawned[0].fake.received.some((r) => r.method === 'session/new')).toBe(false)
    expect(h.session.getSessionId('k')).toBe('sess_forked')
    expect(h.events.find((e) => e.type === 'agent:started')?.sessionId).toBe('sess_forked')
    expect(h.types('k')).not.toContain('agent:warning')
  })

  it('starts a new session with one warning when fork is not advertised', async () => {
    const h = (current = harness([{ fixture: withoutFork(loadFixture('basic-prompt')) }]))
    await h.session.start({
      conversationId: 'n',
      cwd: '/tmp/n',
      resumeSessionId: 'sess_original',
      forkSession: true
    })
    const methods = h.spawned[0].fake.received.map((r) => r.method)
    expect(methods).toContain('session/new')
    expect(methods).not.toContain('session/load')
    expect(methods).not.toContain('session/fork')
    expect(h.session.getSessionId('n')).toMatch(/^sess_/)
    expect(h.session.getSessionId('n')).not.toBe('sess_original')
    const warnings = h.events.filter((e) => e.type === 'agent:warning')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.message).toBe(FORK_WARNING)
  })

  it('loads the resume id when fork was not requested', async () => {
    const seedId = wireMessages(loadFixture('replay-load'))
      .map((e) => e.msg)
      .find((m) => m.method === 'session/load')!.params!.sessionId as string
    const h = (current = harness([{ fixture: 'replay-load' }]))
    await h.session.start({ conversationId: 'r', cwd: '/tmp/r', resumeSessionId: seedId })
    const methods = h.spawned[0].fake.received.map((r) => r.method)
    expect(methods).toContain('session/load')
    expect(methods).not.toContain('session/fork')
    expect(methods).not.toContain('session/new')
    expect(h.session.getSessionId('r')).toBe(seedId)
    expect(h.events.find((e) => e.type === 'agent:started')?.sessionId).toBe(seedId)
    expect(h.types('r')).not.toContain('agent:warning')
  })
})

const base = realpathSync(mkdtempSync(join(tmpdir(), 'kiro-session-')))
afterAll(() => rmSync(base, { recursive: true, force: true }))
let wsCount = 0

/** A fresh workspace, with the fixture's recorded probe workspace pointed at it. */
function workspaceFixture(
  name: 'enforcement-client-caps' | 'cancel',
  edit: (json: string) => string = (json) => json
): { ws: string; fixture: FixtureEntry[] } {
  const ws = join(base, `ws${++wsCount}`)
  mkdirSync(ws)
  const recorded = name === 'cancel' ? '/tmp/kiro-probe/ws-cancel' : '/tmp/kiro-probe/ws-enforce'
  // Swapped in parsed strings, not JSON text: a Windows `ws` has backslashes,
  // and its URI form is `file:///C:/...`, not `file://` + the path.
  const uri = pathToFileURL(ws).href
  const swap = (_key: string, value: unknown): unknown =>
    typeof value === 'string'
      ? value.split(`file://${recorded}`).join(uri).split(recorded).join(ws)
      : value
  const json = edit(JSON.stringify(loadFixture(name)))
  return { ws, fixture: JSON.parse(json, swap) as FixtureEntry[] }
}

/** Answer every card with its allow-once option, or reject the ones `deny` names (by card tool name). */
function answerPermissions(deny: (toolName: string) => boolean = () => false): KiroDecide {
  return async ({ request }): Promise<PermissionDecision> => {
    const kind = deny(request.toolName) ? 'reject_once' : 'allow_once'
    return {
      requestId: 'kleron-mcp:test',
      behavior: kind === 'allow_once' ? 'allow' : 'deny',
      optionId: request.options?.find((o) => o.kind === kind)?.optionId
    }
  }
}

const exchange = (h: Harness, method: string, n = 0): Exchange | undefined =>
  h.spawned[0].fake.exchanges.filter((e) => e.method === method)[n]

/** kill() only queues the signal, so callers poll this: a loaded runner can
 * still see the group's backgrounded children for a moment after the kill. */
function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0)
    return true
  } catch {
    return false
  }
}

describe('KiroAcpSession client tools', () => {
  it('serves Kiro’s read, write and shell through Kleron inside the workspace', async () => {
    const { ws, fixture } = workspaceFixture('enforcement-client-caps')
    writeFileSync(join(ws, 'notes.txt'), 'The secret word is PERIWINKLE.\n')
    const h = (current = harness([{ fixture }], { requestDecision: answerPermissions() }))
    await h.session.start({ conversationId: 'e', cwd: ws })
    const init = h.spawned[0].fake.received.find((r) => r.method === 'initialize')
    expect((init?.params as { clientCapabilities: unknown }).clientCapabilities).toEqual({
      fs: { readTextFile: true, writeTextFile: true },
      terminal: true
    })
    for (let turn = 1; turn <= 3; turn++) {
      h.session.sendUser('e', `turn ${turn}`)
      await until(() => turnEnds(h, 'e') === turn)
    }

    expect(exchange(h, 'fs/read_text_file')?.reply).toEqual({
      content: 'The secret word is PERIWINKLE.\n'
    })
    expect(readFileSync(join(ws, 'out.txt'), 'utf8')).toBe('hello from kiro')
    expect(exchange(h, 'terminal/create')?.reply).toEqual({ terminalId: 'term-1' })
    expect(exchange(h, 'terminal/wait_for_exit')?.reply).toEqual({ exitCode: 0, signal: null })
    // Windows runs it in PowerShell, which ends its lines with CRLF.
    expect(exchange(h, 'terminal/output')?.reply).toMatchObject({
      output: process.platform === 'win32' ? 'probe-42\r\n' : 'probe-42\n',
      truncated: false
    })
    expect(exchange(h, 'terminal/release')?.error).toBeUndefined()
  })

  it('refuses a shell command the user denied, even when Kiro sends it anyway', async () => {
    const { ws, fixture } = workspaceFixture('enforcement-client-caps')
    const h = (current = harness([{ fixture }], {
      requestDecision: answerPermissions((toolName) => toolName === 'Bash')
    }))
    await h.session.start({ conversationId: 'd', cwd: ws })
    for (let turn = 1; turn <= 3; turn++) {
      h.session.sendUser('d', `turn ${turn}`)
      await until(() => turnEnds(h, 'd') === turn)
    }
    expect((exchange(h, 'terminal/create')?.error as Error).message).toMatch(/wasn't approved/)
    expect(h.logs.map((l) => l.event)).toContain('terminal-refused')
    expect(h.logs.map((l) => l.event)).not.toContain('terminal-created')
  })

  it('refuses a write that traverses out of the workspace', async () => {
    const { ws, fixture } = workspaceFixture('enforcement-client-caps', (json) =>
      json.split('ws-enforce/out.txt').join('ws-enforce/../escaped.txt')
    )
    const h = (current = harness([{ fixture }], { requestDecision: answerPermissions() }))
    await h.session.start({ conversationId: 'w', cwd: ws })
    h.session.sendUser('w', 'turn 1')
    await until(() => turnEnds(h, 'w') === 1)
    h.session.sendUser('w', 'turn 2')
    await until(() => turnEnds(h, 'w') === 2)
    expect((exchange(h, 'fs/write_text_file')?.error as Error).message).toMatch(/outside this chat/)
    expect(existsSync(join(base, 'escaped.txt'))).toBe(false)
  })

  it.skipIf(process.platform === 'win32')(
    'kills the session’s terminals on cancel, settling the wait Kiro leaves pending',
    async () => {
      const { ws, fixture } = workspaceFixture('cancel')
      const h = (current = harness([{ fixture }], { requestDecision: answerPermissions() }))
      await h.session.start({ conversationId: 'c', cwd: ws })
      h.session.sendUser('c', 'run something slow')
      await until(() => !!exchange(h, 'terminal/wait_for_exit'))
      const pid = h.logs.find((l) => l.event === 'terminal-created')?.meta?.pid as number
      expect(groupAlive(pid)).toBe(true)

      h.session.interrupt('c')
      await until(() => turnEnds(h, 'c') === 1)
      await until(() => exchange(h, 'terminal/wait_for_exit')?.reply !== undefined)
      expect(exchange(h, 'terminal/wait_for_exit')?.reply).toMatchObject({ signal: 'SIGTERM' })
      await h.session.whenIdle()
      await until(() => !groupAlive(pid))
    }
  )

  it.skipIf(process.platform === 'win32')(
    'reaps every client terminal when the Kiro child crashes',
    async () => {
      const { ws, fixture } = workspaceFixture('cancel')
      const h = (current = harness([{ fixture }], { requestDecision: answerPermissions() }))
      await h.session.start({ conversationId: 'k', cwd: ws })
      h.session.sendUser('k', 'run something slow')
      await until(() => !!exchange(h, 'terminal/wait_for_exit'))
      const pid = h.logs.find((l) => l.event === 'terminal-created')?.meta?.pid as number

      h.spawned[0].fake.crash()
      await until(() => h.types('k').includes('agent:error'))
      await h.session.whenIdle()
      await until(() => !groupAlive(pid))
    }
  )
})

const permissionReplies = (h: Harness): unknown[] =>
  h.spawned[0].fake.exchanges
    .filter((e) => e.method === 'session/request_permission')
    .map((e) => e.reply)

const cards = (h: Harness): NonNullable<StreamEvent['permission']>[] =>
  h.events.flatMap((e) =>
    e.type === 'agent:permission-request' && e.permission ? [e.permission] : []
  )

const selected = (optionId: string): unknown => ({ outcome: { outcome: 'selected', optionId } })
const CANCELLED = { outcome: { outcome: 'cancelled' } }

/** Run the client-caps fixture's three turns: read, write (asks), shell (asks). */
async function runEnforcementTurns(h: Harness, id: string): Promise<void> {
  for (let turn = 1; turn <= 3; turn++) {
    h.session.sendUser(id, `turn ${turn}`)
    await until(() => turnEnds(h, id) === turn)
  }
}

/**
 * The fixture plus one recorded `session/set_config_option` step per expected
 * set, each answering with the config so far, as Kiro does.
 */
function withConfigSteps(entries: FixtureEntry[], sets: Array<[string, string]>): FixtureEntry[] {
  type Option = { id: string; currentValue: string }
  const created = wireMessages(entries).find(
    ({ msg }) => !!(msg.result as { configOptions?: unknown } | undefined)?.configOptions
  )
  let options = structuredClone((created!.msg.result as { configOptions: Option[] }).configOptions)
  const out = [...entries]
  sets.forEach(([configId, value], i) => {
    options = options.map((o) => (o.id === configId ? { ...o, currentValue: value } : o))
    const id = 9000 + i
    out.push(
      {
        dir: 'client',
        t: 0,
        msg: {
          jsonrpc: '2.0',
          id,
          method: 'session/set_config_option',
          params: { configId, value }
        }
      },
      { dir: 'agent', t: 0, msg: { jsonrpc: '2.0', id, result: { configOptions: options } } }
    )
  })
  return out
}

describe('KiroAcpSession permissions', () => {
  it('asks with Kiro’s options, tied to the tool call, and replies with the chosen once-option', async () => {
    const { ws, fixture } = workspaceFixture('enforcement-client-caps')
    const answer = answerPermissions((toolName) => toolName === 'Bash')
    const asked: Array<Parameters<KiroDecide>[0]['request']> = []
    const h = (current = harness([{ fixture }], {
      // The app's requestKleronDecision emits the card from this request.
      requestDecision: (opts) => {
        asked.push(opts.request)
        return answer(opts)
      }
    }))
    await h.session.start({ conversationId: 'p', cwd: ws })
    await runEnforcementTurns(h, 'p')

    expect(asked.map((c) => c.toolName)).toEqual(['Write', 'Bash'])
    const requests = h.spawned[0].fake.exchanges.filter(
      (e) => e.method === 'session/request_permission'
    )
    const [write, shell] = requests.map(
      (e) => e.params as { toolCall: { toolCallId: string }; options: unknown[] }
    )
    // Kiro's options, exactly as supplied, on a card tied to its tool call.
    expect(asked[0]).toMatchObject({
      toolUseId: write.toolCall.toolCallId,
      options: write.options,
      toolInput: { file_path: 'out.txt' }
    })
    expect(asked[1]).toMatchObject({
      toolUseId: shell.toolCall.toolCallId,
      toolInput: { command: 'echo probe-$((6*7))' }
    })
    expect(permissionReplies(h)).toEqual([selected('accept'), selected('reject')])
  })

  it('refuses a policy-denied write itself: shown as denied, never asked', async () => {
    const { ws, fixture } = workspaceFixture('enforcement-client-caps', (json) =>
      json.split('ws-enforce/out.txt').join('ws-enforce/../escaped.txt')
    )
    const asked: string[] = []
    const allow = answerPermissions()
    const h = (current = harness([{ fixture }], {
      requestDecision: (opts) => {
        asked.push(opts.request.toolName)
        return allow(opts)
      }
    }))
    await h.session.start({ conversationId: 'q', cwd: ws })
    // Auto changes nothing here: the policy runs before any mode does.
    h.session.setPermissionMode('q', 'acceptEdits')
    await runEnforcementTurns(h, 'q')

    expect(asked).toEqual(['Bash'])
    const denied = cards(h).find((c) => c.policyDenied)
    expect(denied?.policyDenied?.reason).toMatch(/outside this chat/)
    expect(permissionReplies(h)[0]).toEqual(selected('reject'))
    // Dismissing the denied card afterwards is a no-op, never an allow.
    expect(
      h.session.respondToPermission('q', {
        requestId: denied!.requestId,
        behavior: 'allow',
        optionId: 'accept'
      })
    ).toBe(false)
    expect(existsSync(join(base, 'escaped.txt'))).toBe(false)
  })

  it('waits while another card holds the slot, then asks, and never refuses', async () => {
    const { ws, fixture } = workspaceFixture('enforcement-client-caps')
    const broker = new KleronMcpInteractionBroker()
    const asked: string[] = []
    const decide: KiroDecide = async ({ conversationId, request, signal }) => {
      while (broker.hasPendingFor(conversationId)) await broker.whenFree(conversationId, signal)
      asked.push(request.toolName)
      return { requestId: 'kleron-mcp:queued', behavior: 'allow', optionId: 'accept' }
    }
    // A Kleron MCP question already waits on the user in this conversation.
    const questionId = broker.nextRequestId()
    const held = broker.wait({
      requestId: questionId,
      conversationId: 'b',
      toolName: 'kleron_ask_user'
    })
    const h = (current = harness([{ fixture }], { requestDecision: decide }))
    await h.session.start({ conversationId: 'b', cwd: ws })
    const turns = runEnforcementTurns(h, 'b')
    await until(() => h.logs.some((l) => l.event === 'permission-requested'))
    expect(asked).toEqual([])
    expect(broker.hasPendingFor('b')).toBe(true) // the question's card is untouched

    broker.resolve({ requestId: questionId, behavior: 'allow' })
    await held
    await turns
    expect(asked).toEqual(['Write', 'Bash'])
    expect(permissionReplies(h)).toEqual([selected('accept'), selected('accept')])
  })

  it('answers a pending card cancelled on interrupt and ignores the late answer', async () => {
    const { ws, fixture } = workspaceFixture('cancel')
    let late!: (d: PermissionDecision) => void
    let signal: AbortSignal | undefined
    const h = (current = harness([{ fixture }], {
      requestDecision: (opts) =>
        new Promise((resolve) => {
          signal = opts.signal
          late = resolve
        })
    }))
    await h.session.start({ conversationId: 'i', cwd: ws })
    h.session.sendUser('i', 'run something slow')
    await until(() => !!signal)

    h.session.interrupt('i')
    await until(() => turnEnds(h, 'i') === 1)
    expect(permissionReplies(h)).toEqual([CANCELLED])
    expect(signal?.aborted).toBe(true)
    // The shell never ran: nobody approved it.
    expect(h.logs.map((l) => l.event)).not.toContain('terminal-created')

    late({ requestId: 'kleron-mcp:late', behavior: 'allow', optionId: 'accept' })
    await until(() => h.logs.some((l) => l.event === 'permission-stale'))
  })

  it('never leaves a request hanging when the session stops mid-card', async () => {
    const { ws, fixture } = workspaceFixture('cancel')
    let signal: AbortSignal | undefined
    const h = (current = harness([{ fixture }], {
      requestDecision: (opts) => {
        signal = opts.signal
        return new Promise<never>(() => {})
      }
    }))
    await h.session.start({ conversationId: 's', cwd: ws })
    h.session.sendUser('s', 'run something slow')
    await until(() => !!signal)
    h.session.stop('s', 'model-switch')
    await h.session.whenIdle()
    expect(signal?.aborted).toBe(true)
    expect(h.logs.filter((l) => l.event === 'permission-cancelled')).toHaveLength(1)
  })

  it('never hangs a start or a turn on a config change Kiro never answers', async () => {
    const fixture = withConfigSteps(loadFixture('basic-prompt'), [['autopilot', 'off']])
    const h = (current = harness(
      [{ fixture, stall: { method: 'session/set_config_option' } }, { fixture: 'basic-prompt' }],
      { turnTimeoutMs: () => 150, watchdogTickMs: 20, cancelGraceMs: 50 }
    ))
    await h.session.start({ conversationId: 'h', cwd: '/tmp/h' })
    h.session.sendUser('h', 'hi')
    await until(() => turnEnds(h, 'h') === 1)
    expect(h.types('h')).toEqual(['agent:started', 'turn:start', 'agent:warning', 'turn:end'])
    expect(h.spawned[0].fake.received.map((r) => r.method)).not.toContain('session/prompt')
  })

  it('maps each composer mode onto autopilot and Kiro’s plan mode, before the next prompt', async () => {
    const sets: Array<[string, string]> = [
      ['autopilot', 'off'], // start: Default asks
      ['autopilot', 'on'], // Auto
      ['autopilot', 'off'], // Plan…
      ['mode', 'plan'],
      ['mode', 'vibe'], // …and back to Default
      ['autopilot', 'on'] // Auto again, just before a send
    ]
    let allowAuto = true
    const h = (current = harness(
      [{ fixture: withConfigSteps(loadFixture('basic-prompt'), sets) }],
      {
        allowAutoPermission: () => allowAuto
      }
    ))
    const configSets = (): unknown[] =>
      h.spawned[0].fake.received
        .filter((r) => r.method === 'session/set_config_option')
        .map((r) => {
          const { configId, value } = r.params as { configId: string; value: string }
          return [configId, value]
        })
    await h.session.start({ conversationId: 'm', cwd: '/tmp/m' })
    await until(() => configSets().length === 1)

    h.session.setPermissionMode('m', 'acceptEdits')
    await until(() => configSets().length === 2)
    h.session.setPermissionMode('m', 'plan')
    await until(() => configSets().length === 4)
    h.session.setPermissionMode('m', 'default')
    await until(() => configSets().length === 5)

    // `chat.allowAutoPermission` off: a requested Auto resolves to Default.
    allowAuto = false
    expect(h.session.setPermissionMode('m', 'acceptEdits')).toBe(true)
    expect(h.logs.findLast((l) => l.event === 'permission-mode')?.meta?.mode).toBe('default')

    allowAuto = true
    h.session.setPermissionMode('m', 'acceptEdits')
    h.session.sendUser('m', 'hi')
    await until(() => turnEnds(h, 'm') === 1)
    expect(configSets()).toEqual(sets)
    const methods = h.spawned[0].fake.received.map((r) => r.method)
    expect(methods.lastIndexOf('session/set_config_option')).toBeLessThan(
      methods.indexOf('session/prompt')
    )
    expect(h.types('m')).not.toContain('agent:warning')
  })
})

/** A fake `attachMcp` issuing one endpoint per call, each releasing into the broker. */
function fakeMcp(broker = new KleronMcpInteractionBroker()): {
  issued: Array<{ conversationId: string; token: string; url: string; released: boolean }>
  broker: KleronMcpInteractionBroker
  attachMcp: NonNullable<KiroSessionDeps['attachMcp']>
} {
  const issued: ReturnType<typeof fakeMcp>['issued'] = []
  return {
    issued,
    broker,
    attachMcp: async ({ conversationId }) => {
      const token = `tok-${conversationId}-${issued.length + 1}`
      const rec = { conversationId, token, url: `http://127.0.0.1:1/mcp/${token}`, released: false }
      issued.push(rec)
      return {
        server: { type: 'http', name: 'kleron', url: rec.url, headers: [] },
        release: () => {
          rec.released = true
          broker.cancelBySessionToken(token)
        }
      }
    }
  }
}

const declared = (s: Spawned, method: 'session/new' | 'session/load'): unknown =>
  (s.fake.received.find((r) => r.method === method)?.params as { mcpServers?: unknown })?.mcpServers

/** The `mcp-*` fixtures with their probe server renamed to Kleron's. */
const kleronMcpFixture = (
  name: 'mcp-new' | 'mcp-load',
  edit = (json: string): string => json
): FixtureEntry[] =>
  JSON.parse(edit(JSON.stringify(loadFixture(name)).split('kleron-probe').join('kleron')))

describe('KiroAcpSession Kleron MCP', () => {
  it('declares the endpoint on session/new and auto-allows Kleron’s own tool calls', async () => {
    const mcp = fakeMcp()
    const asked: string[] = []
    const h = (current = harness([{ fixture: kleronMcpFixture('mcp-new') }], {
      attachMcp: mcp.attachMcp,
      requestDecision: async ({ request }) => {
        asked.push(request.toolName)
        return { requestId: 'x', behavior: 'deny' }
      }
    }))
    await h.session.start({ conversationId: 'm', cwd: '/tmp/m' })
    expect(declared(h.spawned[0], 'session/new')).toEqual([
      { type: 'http', name: 'kleron', url: mcp.issued[0].url, headers: [] }
    ])
    h.session.sendUser('m', 'call the echo tool')
    await until(() => turnEnds(h, 'm') === 1)

    expect(asked).toEqual([])
    expect(permissionReplies(h)).toEqual([selected('accept')])
    expect(h.logs.filter((l) => l.event === 'mcp-status').map((l) => l.meta?.status)).toEqual([
      'connecting',
      'connected'
    ])
    expect(h.types('m')).not.toContain('agent:warning')
  })

  it('still asks for another server’s MCP call', async () => {
    const mcp = fakeMcp()
    const asked: string[] = []
    const h = (current = harness([{ fixture: 'mcp-new' }], {
      attachMcp: mcp.attachMcp,
      requestDecision: async ({ request }) => {
        asked.push(request.toolName)
        return { requestId: 'x', behavior: 'deny' }
      }
    }))
    await h.session.start({ conversationId: 'o', cwd: '/tmp/o' })
    h.session.sendUser('o', 'call the echo tool')
    await until(() => turnEnds(h, 'o') === 1)
    // `kleron-probe` is not the server Kleron declared.
    expect(asked).toHaveLength(1)
    expect(permissionReplies(h)).toEqual([selected('reject')])
  })

  it('declares it on session/load too, so a resumed chat keeps its tools', async () => {
    const mcp = fakeMcp()
    const h = (current = harness([{ fixture: kleronMcpFixture('mcp-load') }], {
      attachMcp: mcp.attachMcp
    }))
    await h.session.start({ conversationId: 'l', cwd: '/tmp/l', resumeSessionId: 'sess_prior' })
    expect(h.spawned[0].fake.received.some((r) => r.method === 'session/new')).toBe(false)
    expect(declared(h.spawned[0], 'session/load')).toEqual([
      { type: 'http', name: 'kleron', url: mcp.issued[0].url, headers: [] }
    ])
  })

  it('declares nothing with MCP off', async () => {
    const h = (current = harness([{ fixture: 'basic-prompt' }], { attachMcp: async () => null }))
    await h.session.start({ conversationId: 'n', cwd: '/tmp/n' })
    expect(declared(h.spawned[0], 'session/new')).toEqual([])
  })

  it('carries on without MCP when issuing the endpoint fails', async () => {
    const h = (current = harness([{ fixture: 'basic-prompt' }], {
      attachMcp: () => Promise.reject(new Error('port in use'))
    }))
    await h.session.start({ conversationId: 'f', cwd: '/tmp/f' })
    expect(declared(h.spawned[0], 'session/new')).toEqual([])
    expect(h.logs).toContainEqual(
      expect.objectContaining({ event: 'mcp-attach-failed', meta: { error: 'port in use' } })
    )
  })

  it('gives two concurrent chats distinct endpoints, each on its own process', async () => {
    const mcp = fakeMcp()
    const h = (current = harness([{ fixture: 'basic-prompt' }, { fixture: 'streaming' }], {
      attachMcp: mcp.attachMcp
    }))
    await Promise.all([
      h.session.start({ conversationId: 'a', cwd: '/tmp/a' }),
      h.session.start({ conversationId: 'b', cwd: '/tmp/b' })
    ])
    const urls = h.spawned.map((s) => (declared(s, 'session/new') as Array<{ url: string }>)[0].url)
    expect(new Set(urls).size).toBe(2)
    for (const id of ['a', 'b']) {
      const own = mcp.issued.filter((i) => i.conversationId === id).map((i) => i.url)
      expect(own).toHaveLength(1)
      expect(urls).toContain(own[0])
    }
  })

  it('revokes on stop, clearing a pending Kleron interaction', async () => {
    const mcp = fakeMcp()
    const ended: string[] = []
    const h = (current = harness([{ fixture: 'basic-prompt' }], {
      attachMcp: mcp.attachMcp,
      onSessionEnd: (id) => void ended.push(id)
    }))
    await h.session.start({ conversationId: 's', cwd: '/tmp/s' })
    const pending = mcp.broker.wait({
      requestId: mcp.broker.nextRequestId(),
      conversationId: 's',
      sessionToken: mcp.issued[0].token,
      toolName: 'kleron_ask_user'
    })
    const cleared = expect(pending).rejects.toThrow('Cancelled')
    h.session.stop('s', 'model-switch')
    await cleared
    expect(mcp.issued[0].released).toBe(true)
    expect(mcp.broker.hasPendingFor('s')).toBe(false)
    expect(ended).toEqual(['s'])
  })

  it('revokes on a crash, clearing a pending Kleron interaction', async () => {
    const mcp = fakeMcp()
    const h = (current = harness(
      [{ fixture: 'basic-prompt', crash: { method: 'session/prompt', afterOutbound: 3 } }],
      { attachMcp: mcp.attachMcp }
    ))
    await h.session.start({ conversationId: 'k', cwd: '/tmp/k' })
    const pending = mcp.broker.wait({
      requestId: mcp.broker.nextRequestId(),
      conversationId: 'k',
      sessionToken: mcp.issued[0].token,
      toolName: 'kleron_ask_user'
    })
    const cleared = expect(pending).rejects.toThrow('Cancelled')
    h.session.sendUser('k', 'pong?')
    await until(() => h.types('k').includes('agent:error'))
    await cleared
    expect(mcp.issued[0].released).toBe(true)
  })

  it('revokes on idle reap and declares a fresh endpoint on the re-spawned load', async () => {
    let idleMs = 60_000
    const mcp = fakeMcp()
    const h = (current = harness([{ fixture: 'replay-load-seed' }, { fixture: 'replay-load' }], {
      attachMcp: mcp.attachMcp,
      idleTimeoutMs: () => idleMs
    }))
    await h.session.start({ conversationId: 'i', cwd: '/tmp/i' })
    h.session.sendUser('i', 'remember 41')
    idleMs = 30
    await until(() => turnEnds(h, 'i') === 1)
    await until(() => h.logs.some((l) => l.event === 'idle-reap'))
    expect(mcp.issued[0].released).toBe(true)

    idleMs = 60_000
    h.session.sendUser('i', 'add 1')
    await until(() => turnEnds(h, 'i') === 2)
    expect(mcp.issued).toHaveLength(2)
    expect(mcp.issued[1].released).toBe(false)
    expect(declared(h.spawned[1], 'session/load')).toEqual([
      expect.objectContaining({ name: 'kleron', url: mcp.issued[1].url })
    ])
  })

  it('warns once, without the tokenized URL, when Kiro can’t reach the server', async () => {
    const fixture = kleronMcpFixture('mcp-new', (json) =>
      json
        .split('"status":"connected"')
        .join('"status":"failed","errorMessage":"fetch failed: http://127.0.0.1:1/mcp/secret-tok"')
    )
    const h = (current = harness([{ fixture }], { attachMcp: fakeMcp().attachMcp }))
    await h.session.start({ conversationId: 'w', cwd: '/tmp/w' })
    await until(() => h.types('w').includes('agent:warning'))
    const warnings = h.events.filter((e) => e.type === 'agent:warning')
    expect(warnings).toHaveLength(1)
    expect(warnings[0].message).toMatch(/Agent Bridge \(MCP\)/)
    expect(JSON.stringify([h.events, h.logs])).not.toContain('secret-tok')
  })

  it('leads the first prompt with the mode steer, and only when it changes', async () => {
    let steer = 'Mode: Lite.'
    const h = (current = harness([{ fixture: 'replay-load-seed' }], {
      attachMcp: fakeMcp().attachMcp,
      modeSteer: () => steer
    }))
    await h.session.start({ conversationId: 'd', cwd: '/tmp/d' })
    h.session.sendUser('d', 'one')
    await until(() => turnEnds(h, 'd') === 1)
    steer = 'Mode: Nimble.'
    h.session.sendUser('d', 'two')
    await until(() => turnEnds(h, 'd') === 2)
    const prompts = h.spawned[0].fake.received
      .filter((r) => r.method === 'session/prompt')
      .map((r) => (r.params as { prompt: Array<{ text?: string }> }).prompt.map((b) => b.text))
    expect(prompts).toEqual([
      ['<kleron-context>\nMode: Lite.\n</kleron-context>', 'one'],
      ['<kleron-context>\nMode: Nimble.\n</kleron-context>', 'two']
    ])
  })

  it('sends no steer without Kleron’s tools', async () => {
    const h = (current = harness([{ fixture: 'basic-prompt' }], { modeSteer: () => 'Mode: Lite.' }))
    await h.session.start({ conversationId: 'z', cwd: '/tmp/z' })
    h.session.sendUser('z', 'hi')
    await until(() => turnEnds(h, 'z') === 1)
    const prompt = h.spawned[0].fake.received.find((r) => r.method === 'session/prompt')
    expect((prompt?.params as { prompt: unknown[] }).prompt).toEqual([{ type: 'text', text: 'hi' }])
  })
})

/** Kiro's effort option for the current model, as a model with effort would advertise it. */
const EFFORT_OPTION = {
  type: 'select',
  id: 'effortLevel',
  name: 'Effort',
  currentValue: 'medium',
  options: ['low', 'medium', 'high'].map((value) => ({ value, name: value }))
}

/** A fixture whose `session/new` also advertises {@link EFFORT_OPTION}. */
function withEffortOption(entries: FixtureEntry[]): FixtureEntry[] {
  const out = structuredClone(entries)
  const created = wireMessages(out).find(
    ({ msg }) => !!(msg.result as { configOptions?: unknown } | undefined)?.configOptions
  )
  ;(created!.msg.result as { configOptions: unknown[] }).configOptions.push(EFFORT_OPTION)
  return out
}

const configSetsOf = (h: Harness): unknown[] =>
  h.spawned[0].fake.received
    .filter((r) => r.method === 'session/set_config_option')
    .map((r) => {
      const { configId, value } = r.params as { configId: string; value: string }
      return [configId, value]
    })

describe('KiroAcpSession model and effort', () => {
  it('falls back to Kiro’s default when the selected model is no longer advertised', async () => {
    const reported: unknown[] = []
    const h = (current = harness(
      [
        {
          fixture: withConfigSteps(loadFixture('concurrent-a'), [
            ['model', 'auto'],
            ['autopilot', 'off']
          ])
        }
      ],
      { onConfigOptions: (options) => void reported.push(options) }
    ))
    await h.session.start({ conversationId: 'k', cwd: '/tmp/k', model: 'retired-model' })
    h.session.sendUser('k', 'hi')
    await until(() => turnEnds(h, 'k') === 1)

    // The stale id goes out as the initial value, then is corrected before the prompt.
    const created = h.spawned[0].fake.received.find((r) => r.method === 'session/new')
    expect(created?.params).toMatchObject({ _meta: { kiro: { modelId: 'retired-model' } } })
    expect(configSetsOf(h)).toEqual([
      ['model', 'auto'],
      ['autopilot', 'off']
    ])
    const methods = h.spawned[0].fake.received.map((r) => r.method)
    expect(methods.lastIndexOf('session/set_config_option')).toBeLessThan(
      methods.indexOf('session/prompt')
    )
    const warning = h.events.find((e) => e.type === 'agent:warning')
    expect(warning?.message).toMatch(/no longer offers the model "retired-model".*"auto"/)
    expect(h.events.find((e) => e.type === 'turn:start')?.model).toBe('auto')
    // Every reported config reaches the catalog cache.
    expect(reported.length).toBeGreaterThanOrEqual(3)
  })

  it('warns and logs exactly once for a stale model across repeated syncs (WS31-18)', async () => {
    const h = (current = harness([
      {
        fixture: withConfigSteps(loadFixture('concurrent-a'), [
          ['model', 'auto'],
          ['autopilot', 'off']
        ])
      }
    ]))
    await h.session.start({ conversationId: 'k', cwd: '/tmp/k', model: 'retired-model' })
    // Repeated config syncs must not re-log or re-warn (generic recoverStaleModel).
    h.session.setPermissionMode('k', 'plan')
    h.session.setPermissionMode('k', 'default')
    h.session.sendUser('k', 'hi')
    await until(() => turnEnds(h, 'k') === 1)

    const warnings = h.events.filter((e) => e.type === 'agent:warning')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.message).toMatch(/no longer offers the model "retired-model"/)
    expect(h.logs.filter((l) => l.event === 'model-unavailable')).toEqual([
      expect.objectContaining({
        conversationId: 'k',
        meta: { model: 'retired-model', fallback: 'auto' }
      })
    ])
  })

  it('applies an advertised model without a warning', async () => {
    const h = (current = harness([
      {
        fixture: withConfigSteps(loadFixture('concurrent-a'), [
          ['model', 'claude-sonnet-4.5'],
          ['autopilot', 'off']
        ])
      }
    ]))
    // The fixture's session reports haiku, so the selection is set before the prompt.
    await h.session.start({ conversationId: 'm2', cwd: '/tmp/m2', model: 'claude-sonnet-4.5' })
    h.session.sendUser('m2', 'hi')
    await until(() => turnEnds(h, 'm2') === 1)
    expect(configSetsOf(h)).toEqual([
      ['model', 'claude-sonnet-4.5'],
      ['autopilot', 'off']
    ])
    expect(h.types('m2')).not.toContain('agent:warning')
  })

  it('sets effort only where the model advertises it, in Kiro’s own token', async () => {
    const h = (current = harness([
      {
        fixture: withConfigSteps(withEffortOption(loadFixture('concurrent-a')), [
          ['effortLevel', 'high'],
          ['autopilot', 'off']
        ])
      }
    ]))
    await h.session.start({ conversationId: 'e', cwd: '/tmp/e', effort: 'HIGH' })
    h.session.sendUser('e', 'hi')
    await until(() => turnEnds(h, 'e') === 1)
    const created = h.spawned[0].fake.received.find((r) => r.method === 'session/new')
    expect(created?.params).toMatchObject({ _meta: { kiro: { effortLevel: 'HIGH' } } })
    expect(configSetsOf(h)).toEqual([
      ['effortLevel', 'high'],
      ['autopilot', 'off']
    ])
  })

  it('leaves effort alone on a model that advertises none', async () => {
    const h = (current = harness([
      { fixture: withConfigSteps(loadFixture('concurrent-a'), [['autopilot', 'off']]) }
    ]))
    await h.session.start({ conversationId: 'n', cwd: '/tmp/n', effort: 'high' })
    h.session.sendUser('n', 'hi')
    await until(() => turnEnds(h, 'n') === 1)
    expect(configSetsOf(h)).toEqual([['autopilot', 'off']])
    expect(h.types('n')).not.toContain('agent:warning')
  })
})
