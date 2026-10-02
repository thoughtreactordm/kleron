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
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import type {
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionNotification
} from '@agentclientprotocol/sdk'
import type { StreamEvent } from '../../../../shared/streamEvents'
import { KIRO_V3_REQUIRED_MESSAGE, KiroAcpSession, type KiroSessionDeps } from '../KiroAcpSession'
import type { KiroExit, KiroProcess } from '../kiroProcess'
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
  void spawned.fake.connection.closed.then(() => exit({ code: null, signal: 'SIGKILL' }))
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
    // Permissions are rejected until WS28-7 wires the card.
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
  })

  it('falls back to session/new with a warning when the resume id is refused', async () => {
    const h = (current = harness([{ fixture: 'basic-prompt' }]))
    // basic-prompt has no session/load step, so the fake answers it with an error.
    await h.session.start({ conversationId: 'f', cwd: '/tmp/f', resumeSessionId: 'sess_gone' })
    expect(h.session.getSessionId('f')).toMatch(/^sess_/)
    expect(h.session.getSessionId('f')).not.toBe('sess_gone')
    expect(h.types('f')).toEqual(['agent:warning', 'agent:started'])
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
      watchdogTickMs: 20
    }))
    await h.session.start({ conversationId: 't', cwd: '/tmp/t' })
    h.session.sendUser('t', 'run something slow')
    await until(() => turnEnds(h, 't') === 1)

    expect(h.types('t')).toEqual(['agent:started', 'turn:start', 'agent:warning', 'turn:end'])
    expect(h.spawned[0].fake.received.map((r) => r.method)).toContain('session/cancel')
    expect(h.logs.map((l) => l.event)).not.toContain('cancel-ignored')
    expect(h.live()).toBe(1)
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

// ── Client fs/terminal handlers (WS28-6), over the recorded WS28-1 traffic ───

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
  const json = edit(JSON.stringify(loadFixture(name)))
    .split(recorded)
    .join(ws)
  return { ws, fixture: JSON.parse(json) as FixtureEntry[] }
}

/** Answer every permission with its allow-once option, or reject the ones `deny` names. */
function answerPermissions(
  deny: (capability: string | undefined) => boolean = () => false
): NonNullable<KiroSessionDeps['onPermission']> {
  return async (
    _conversationId: string,
    req: RequestPermissionRequest
  ): Promise<RequestPermissionResponse> => {
    const capability = (req._meta as { kiro?: { consent?: { capability?: string } } } | undefined)
      ?.kiro?.consent?.capability
    const kind = deny(capability) ? 'reject_once' : 'allow_once'
    return {
      outcome: { outcome: 'selected', optionId: req.options.find((o) => o.kind === kind)!.optionId }
    }
  }
}

const exchange = (h: Harness, method: string, n = 0): Exchange | undefined =>
  h.spawned[0].fake.exchanges.filter((e) => e.method === method)[n]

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
    const h = (current = harness([{ fixture }], { onPermission: answerPermissions() }))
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
    expect(exchange(h, 'terminal/output')?.reply).toMatchObject({
      output: 'probe-42\n',
      truncated: false
    })
    expect(exchange(h, 'terminal/release')?.error).toBeUndefined()
  })

  it('refuses a shell command the user denied, even when Kiro sends it anyway', async () => {
    const { ws, fixture } = workspaceFixture('enforcement-client-caps')
    const h = (current = harness([{ fixture }], {
      onPermission: answerPermissions((capability) => capability === 'shell')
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
    const h = (current = harness([{ fixture }], { onPermission: answerPermissions() }))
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
      const h = (current = harness([{ fixture }], { onPermission: answerPermissions() }))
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
      expect(groupAlive(pid)).toBe(false)
    }
  )

  it.skipIf(process.platform === 'win32')(
    'reaps every client terminal when the Kiro child crashes',
    async () => {
      const { ws, fixture } = workspaceFixture('cancel')
      const h = (current = harness([{ fixture }], { onPermission: answerPermissions() }))
      await h.session.start({ conversationId: 'k', cwd: ws })
      h.session.sendUser('k', 'run something slow')
      await until(() => !!exchange(h, 'terminal/wait_for_exit'))
      const pid = h.logs.find((l) => l.event === 'terminal-created')?.meta?.pid as number

      h.spawned[0].fake.crash()
      await until(() => h.types('k').includes('agent:error'))
      await h.session.whenIdle()
      expect(groupAlive(pid)).toBe(false)
    }
  )
})
