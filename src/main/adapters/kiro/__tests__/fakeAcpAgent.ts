/**
 * Fake `kiro-cli acp` agent for tests: replays a recorded fixture through the
 * official SDK's agent-side app so a Kiro ACP client can be exercised without a
 * live account. Electron-free (vitest has no electron stub).
 *
 * The fixture is cut into one step per client request. When the client sends a
 * request, the fake plays that step's recorded agent traffic in order and then
 * returns the recorded response:
 *
 * - agent notifications (`session/update`, `_kiro/*`) are re-sent verbatim;
 * - agent-to-client requests (`fs/*`, `terminal/*`, `session/request_permission`,
 *   `_kiro/*`) are re-issued to the live client, whose real replies are kept in
 *   `exchanges` for assertions (the recorded replies are not replayed);
 * - a request the recorded client never answered (e.g. `terminal/wait_for_exit`
 *   left pending by a cancel) is sent but not awaited;
 * - a client notification recorded mid-step (`session/cancel`) pauses playback
 *   until the live client sends the same notification;
 * - a step whose request never got a response (the crash capture) never resolves.
 *
 * Scripted faults: `crash` severs the transport mid-step as a child exit would;
 * `stall` stops playback and never responds, for watchdog tests.
 * Opt-in `fork` answers `session/fork` with a new session id; without it the
 * fixture is replayed unchanged and that method is not handled.
 */
import { agent, ndJsonStream, RequestError } from '@agentclientprotocol/sdk'
import type { AgentConnection, AgentContext, Stream } from '@agentclientprotocol/sdk'
import { loadFixture, wireMessages } from './fixtures'
import type { FixtureEntry, FixtureName, WireMessage } from './fixtures'

type Outbound =
  | { kind: 'notify'; method: string; params: unknown }
  | { kind: 'request'; method: string; params: unknown; answered: boolean }
  | { kind: 'await-client'; method: string }

interface Step {
  method: string
  params: unknown
  outbound: Outbound[]
  /** Agent traffic recorded after the response and before the next client request. */
  after: Outbound[]
  /** `null` when the recorded request never got a response. */
  response: { result: unknown } | { error: NonNullable<WireMessage['error']> } | null
}

/** Where a scripted fault fires: the Nth request of `method`, after `afterOutbound` items. */
export interface FaultPoint {
  method: string
  /** 1-based occurrence of `method`. Default 1. */
  occurrence?: number
  /** Outbound items to play before the fault fires. Default 0. */
  afterOutbound?: number
}

export interface FakeAcpAgentOptions {
  fixture: FixtureName | FixtureEntry[]
  crash?: FaultPoint
  stall?: FaultPoint
  /**
   * Opt-in `session/fork`: `initialize` advertises `sessionCapabilities.fork`
   * and the method returns this session id. Unset, the fixture is replayed as
   * recorded and `session/fork` is not handled.
   */
  fork?: { sessionId: string }
}

/** One agent-to-client request the fake re-issued, with the live client's reply. */
export interface Exchange {
  method: string
  params: unknown
  reply?: unknown
  error?: unknown
}

export interface FakeAcpAgent {
  /** Hand this to the client under test (`client().connect(stream)` or `ClientSideConnection`). */
  clientStream: Stream
  connection: AgentConnection
  /** Agent-to-client requests in send order, with the client's replies. */
  exchanges: Exchange[]
  /** Every request and notification the client sent, in order. */
  received: Array<{ method: string; params: unknown }>
  /** Sever the transport now, as if the child process died. */
  crash(): void
  /** Send an unsolicited agent notification now (idle traffic, WS31-12). */
  notifyUpdate(method: string, params: unknown): void
}

/** Cut a fixture into per-request steps. Exported for fixture-shape tests. */
export function buildSteps(entries: FixtureEntry[]): Step[] {
  const steps: Step[] = []
  const byRequestId = new Map<WireMessage['id'], Step>()
  const agentRequests = new Map<WireMessage['id'], Extract<Outbound, { kind: 'request' }>>()
  const open = (): Step | undefined => [...steps].reverse().find((s) => s.response === null)
  const target = (): Outbound[] | undefined => open()?.outbound ?? steps.at(-1)?.after

  for (const { dir, msg } of wireMessages(entries)) {
    const isRequest = msg.method !== undefined && msg.id !== undefined && msg.id !== null
    const isNotification = msg.method !== undefined && (msg.id === undefined || msg.id === null)
    if (dir === 'client') {
      if (isRequest) {
        const step: Step = {
          method: msg.method!,
          params: msg.params,
          outbound: [],
          after: [],
          response: null
        }
        steps.push(step)
        byRequestId.set(msg.id, step)
      } else if (isNotification) {
        open()?.outbound.push({ kind: 'await-client', method: msg.method! })
      } else {
        const req = agentRequests.get(msg.id)
        if (req) req.answered = true
      }
      continue
    }
    if (isRequest) {
      const out: Extract<Outbound, { kind: 'request' }> = {
        kind: 'request',
        method: msg.method!,
        params: msg.params,
        answered: false
      }
      agentRequests.set(msg.id, out)
      target()?.push(out)
    } else if (isNotification) {
      target()?.push({ kind: 'notify', method: msg.method!, params: msg.params })
    } else {
      const step = byRequestId.get(msg.id)
      if (!step) continue
      step.response = msg.error ? { error: msg.error } : { result: msg.result ?? null }
    }
  }
  return steps
}

/** An in-memory NDJSON byte pipe in each direction, severable like a dead child. */
function createStreamPair(): { agentStream: Stream; clientStream: Stream; sever: () => void } {
  const controllers: TransformStreamDefaultController<Uint8Array>[] = []
  const pipe = (): TransformStream<Uint8Array, Uint8Array> =>
    new TransformStream<Uint8Array, Uint8Array>({ start: (c) => void controllers.push(c) })
  const toAgent = pipe()
  const toClient = pipe()
  return {
    agentStream: ndJsonStream(toClient.writable, toAgent.readable),
    clientStream: ndJsonStream(toAgent.writable, toClient.readable),
    sever: () => {
      for (const c of controllers) {
        try {
          c.terminate()
        } catch {
          /* already closed */
        }
      }
    }
  }
}

const never = <T>(): Promise<T> => new Promise<T>(() => {})

/** Copy an initialize result so it advertises `sessionCapabilities.fork`. */
function advertiseFork(result: unknown): unknown {
  if (!result || typeof result !== 'object') return result
  const res = result as {
    agentCapabilities?: { sessionCapabilities?: Record<string, unknown> | null }
  }
  const agentCapabilities = res.agentCapabilities
  if (!agentCapabilities || agentCapabilities.sessionCapabilities?.fork) return result
  return {
    ...res,
    agentCapabilities: {
      ...agentCapabilities,
      sessionCapabilities: { ...agentCapabilities.sessionCapabilities, fork: {} }
    }
  }
}

export function createFakeAcpAgent(opts: FakeAcpAgentOptions): FakeAcpAgent {
  const entries = Array.isArray(opts.fixture) ? opts.fixture : loadFixture(opts.fixture)
  const steps = buildSteps(entries)
  const queues = new Map<string, Step[]>()
  for (const step of steps) queues.set(step.method, [...(queues.get(step.method) ?? []), step])
  if (opts.fork) {
    queues.set('session/fork', [
      {
        method: 'session/fork',
        params: undefined,
        outbound: [],
        after: [],
        response: { result: { sessionId: opts.fork.sessionId } }
      }
    ])
  }
  const seen = new Map<string, number>()

  const exchanges: Exchange[] = []
  const received: FakeAcpAgent['received'] = []
  const clientNotifications = new Map<string, number>()
  const waiters: Array<{ method: string; count: number; resolve: () => void }> = []
  const { agentStream, clientStream, sever } = createStreamPair()
  let crashed = false

  const crash = (): void => {
    if (crashed) return
    crashed = true
    sever()
  }

  const faultAt = (
    fault: FaultPoint | undefined,
    method: string,
    occurrence: number,
    played: number
  ): boolean =>
    !!fault &&
    fault.method === method &&
    (fault.occurrence ?? 1) === occurrence &&
    (fault.afterOutbound ?? 0) === played

  const waitForClient = (method: string): Promise<void> => {
    const consumed = (seen.get(`notify:${method}`) ?? 0) + 1
    seen.set(`notify:${method}`, consumed)
    if ((clientNotifications.get(method) ?? 0) >= consumed) return Promise.resolve()
    return new Promise((resolve) => waiters.push({ method, count: consumed, resolve }))
  }

  /** Play outbound items; resolves false if a fault stopped playback. */
  const play = async (
    items: Outbound[],
    client: AgentContext,
    fault?: { method: string; occurrence: number }
  ): Promise<boolean> => {
    for (let i = 0; i <= items.length; i++) {
      if (fault) {
        if (faultAt(opts.crash, fault.method, fault.occurrence, i)) {
          crash()
          return false
        }
        if (faultAt(opts.stall, fault.method, fault.occurrence, i)) return false
      }
      const item = items[i]
      if (!item || crashed) continue
      if (item.kind === 'notify') {
        await client.notify(item.method, item.params)
      } else if (item.kind === 'await-client') {
        await waitForClient(item.method)
      } else {
        const exchange: Exchange = { method: item.method, params: item.params }
        exchanges.push(exchange)
        const reply = client.request(item.method, item.params).then(
          (r) => void (exchange.reply = r),
          (e: unknown) => void (exchange.error = e)
        )
        if (item.answered) await reply
      }
    }
    return !crashed
  }

  let activeClient: AgentContext | undefined

  const handle = async (
    method: string,
    params: unknown,
    client: AgentContext
  ): Promise<unknown> => {
    activeClient = client
    received.push({ method, params })
    const occurrence = (seen.get(method) ?? 0) + 1
    seen.set(method, occurrence)
    const step = queues.get(method)?.shift()
    if (!step)
      throw new RequestError(
        -32603,
        `fake ACP agent: no recorded step for ${method} #${occurrence}`
      )
    const finished = await play(step.outbound, client, { method, occurrence })
    if (!finished || step.response === null) return never()
    // Post-response traffic races the client closing the connection; drop those failures.
    setTimeout(() => void play(step.after, client).catch(() => {}), 0)
    if ('error' in step.response) {
      const { code, message, data } = step.response.error
      throw new RequestError(code, message, data)
    }
    if (opts.fork && method === 'initialize') return advertiseFork(step.response.result)
    return step.response.result
  }

  const passthrough = (p: unknown): unknown => p
  const app = agent({ name: 'fake-kiro-acp' })
  for (const method of queues.keys()) {
    app.onRequest(
      method,
      passthrough,
      ({ params, client }) => handle(method, params, client) as Promise<never>
    )
  }
  for (const method of new Set(
    steps.flatMap((s) => s.outbound.filter((o) => o.kind === 'await-client').map((o) => o.method))
  )) {
    app.onNotification(method, passthrough, ({ params }) => {
      received.push({ method, params })
      const count = (clientNotifications.get(method) ?? 0) + 1
      clientNotifications.set(method, count)
      for (const w of waiters.filter((w) => w.method === method && w.count <= count)) {
        waiters.splice(waiters.indexOf(w), 1)
        w.resolve()
      }
    })
  }

  const connection = app.connect(agentStream)
  const notifyUpdate = (method: string, params: unknown): void => {
    void activeClient?.notify(method, params)
  }
  return { clientStream, connection, exchanges, received, crash, notifyUpdate }
}
