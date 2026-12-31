/**
 * Shared Muse session-replay harness: the recorded-shape entry builders and the fake-agent session
 * factory used by museWireFixture.test.ts and museStaleModel.test.ts.
 */
import type { StreamEvent } from '../../../../shared/streamEvents'
import { MuseAcpSession, type MuseSessionDeps } from '../museChat'
import type { AcpExit, AcpProcess } from '../../acp/acpProcess'
import { createFakeAcpAgent, type FakeAcpAgent } from '../../kiro/__tests__/fakeAcpAgent'
import type { FixtureEntry } from '../../kiro/__tests__/fixtures'

export const SESSION_ID = 'sess-1'
export const CWD = '/tmp/ws31-muse-probe'

/** The recorded `initialize` result (Muse 1.5.0), trimmed to asserted fields. */
export const INITIALIZE_RESULT = {
  protocolVersion: 1,
  agentInfo: { name: 'muse', version: '1.5.0' },
  agentCapabilities: {
    loadSession: true,
    mcpCapabilities: { http: true, sse: false },
    promptCapabilities: { audio: false, embeddedContext: true, image: true },
    sessionCapabilities: { additionalDirectories: {}, list: {}, resume: {} }
  },
  authMethods: [
    {
      id: 'muse-login',
      name: 'Log in to Muse',
      description: 'Sign in with a device code shown in your browser.'
    }
  ]
}

/** Mode options verbatim from the recorded session/new result. */
export const RECORDED_MODE_OPTIONS = [
  {
    value: 'allowAll',
    name: 'Allow all',
    description: 'Run every action without asking for approval'
  },
  {
    value: 'promptUnmatched',
    name: 'Ask before unmatched actions',
    description: 'Ask for approval when no permission rule covers the action'
  },
  {
    value: 'onRequest',
    name: 'Ask on request',
    description: 'Ask for approval only when the action requires it'
  },
  {
    value: 'denyUnmatched',
    name: 'Deny unmatched actions',
    description: 'Refuse any action no permission rule covers'
  }
]

/** Model ids in recorded offer order; current is `muse-ember-1.1`. */
export const RECORDED_MODEL_IDS = [
  'muse-wonder-1.0',
  'muse-ember-1.1',
  'muse-ember-1.0',
  'muse-spark-1.3',
  'muse-spark-1.2'
]

export function sessionNewResult(sessionId: string): Record<string, unknown> {
  return {
    sessionId,
    modes: {
      availableModes: RECORDED_MODE_OPTIONS.map(({ value, name, description }) => ({
        id: value,
        name,
        description
      })),
      currentModeId: 'onRequest'
    },
    configOptions: [
      {
        category: 'mode',
        currentValue: 'onRequest',
        id: 'mode',
        name: 'Mode',
        options: RECORDED_MODE_OPTIONS,
        type: 'select'
      },
      {
        category: 'model',
        currentValue: 'muse-ember-1.1',
        id: 'model',
        name: 'Model',
        options: RECORDED_MODEL_IDS.map((id) => ({ name: id, value: id })),
        type: 'select'
      }
    ]
  }
}

export const entry = (
  dir: 'client' | 'agent',
  msg: Record<string, unknown>,
  t: number
): FixtureEntry => ({ dir, t, msg }) as unknown as FixtureEntry

export function initializeEntries(
  result: Record<string, unknown> = INITIALIZE_RESULT
): FixtureEntry[] {
  return [
    entry(
      'client',
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: 1,
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false
          },
          clientInfo: { name: 'kleron-probe', version: '0.0.0' }
        }
      },
      0
    ),
    entry('agent', { id: 1, jsonrpc: '2.0', result }, 1)
  ]
}

export function update(sessionId: string, update: Record<string, unknown>): FixtureEntry {
  return entry(
    'agent',
    { jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } },
    0
  )
}

export function promptExchange(id: number, updates: FixtureEntry[]): FixtureEntry[] {
  return [
    entry(
      'client',
      {
        jsonrpc: '2.0',
        id,
        method: 'session/prompt',
        params: { sessionId: SESSION_ID, prompt: [{ type: 'text', text: 'ping' }] }
      },
      0
    ),
    ...updates,
    entry('agent', { id, jsonrpc: '2.0', result: { stopReason: 'end_turn' } }, 0)
  ]
}

export function openExchange(
  method: 'session/new' | 'session/load',
  afterResult: FixtureEntry[] = []
): FixtureEntry[] {
  const result = sessionNewResult(SESSION_ID)
  if (method === 'session/load') delete result.sessionId
  return [
    entry(
      'client',
      {
        jsonrpc: '2.0',
        id: 2,
        method,
        params:
          method === 'session/load'
            ? { sessionId: SESSION_ID, cwd: CWD, mcpServers: [] }
            : { cwd: CWD, mcpServers: [] }
      },
      0
    ),
    entry('agent', { id: 2, jsonrpc: '2.0', result }, 0),
    ...afterResult
  ]
}

export interface Spawned {
  fake: FakeAcpAgent
  alive: boolean
}

/** A fake child: the fake ACP agent plus an exit that fires on terminate. */
function fakeProcess(spawned: Spawned): AcpProcess {
  let resolveExit!: (exit: AcpExit) => void
  const exited = new Promise<AcpExit>((r) => (resolveExit = r))
  const exit = (e: AcpExit): void => {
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
    stderrTail: () => []
  }
}

export interface MuseHarness {
  session: MuseAcpSession
  events: StreamEvent[]
  logs: Array<{ event: string; meta?: Record<string, unknown> }>
  spawned: Spawned[]
  turnEnds(id: string): number
  warnings(id: string): StreamEvent[]
  unavailable(): Array<Record<string, unknown> | undefined>
  sentConfigValues(configId: string): string[]
}

export function createMuseHarness(
  entries: FixtureEntry[],
  opts?: {
    attachMcp?: MuseSessionDeps['attachMcp']
    mcpContacted?: MuseSessionDeps['mcpContacted']
    mcpNoticeText?: MuseSessionDeps['mcpNoticeText']
    modeSteer?: MuseSessionDeps['modeSteer']
    turnTimeoutMs?: () => number
    idleTimeoutMs?: () => number
    suspendTimeoutDuringTools?: () => boolean
    cancelGraceMs?: number
    watchdogTickMs?: number
  }
): MuseHarness {
  const events: StreamEvent[] = []
  const logs: MuseHarness['logs'] = []
  const spawned: Spawned[] = []
  const session = new MuseAcpSession({
    spawn: () => {
      const s: Spawned = { fake: createFakeAcpAgent({ fixture: entries }), alive: true }
      spawned.push(s)
      return fakeProcess(s)
    },
    emit: (e) => void events.push(e),
    broadcast: () => {},
    turnTimeoutMs: opts?.turnTimeoutMs ?? (() => 60_000),
    idleTimeoutMs: opts?.idleTimeoutMs ?? (() => 60_000),
    ...(opts?.suspendTimeoutDuringTools
      ? { suspendTimeoutDuringTools: opts.suspendTimeoutDuringTools }
      : {}),
    ...(opts?.cancelGraceMs !== undefined ? { cancelGraceMs: opts.cancelGraceMs } : {}),
    ...(opts?.watchdogTickMs !== undefined ? { watchdogTickMs: opts.watchdogTickMs } : {}),
    resolveCwd: (cwd) => cwd || '/tmp',
    clientVersion: () => '0.0.0-test',
    spawnEnv: () => ({ PATH: process.env.PATH ?? '' }),
    log: (event, _id, meta) => void logs.push({ event, meta }),
    ...(opts?.attachMcp ? { attachMcp: opts.attachMcp } : {}),
    ...(opts?.mcpContacted ? { mcpContacted: opts.mcpContacted } : {}),
    ...(opts?.mcpNoticeText ? { mcpNoticeText: opts.mcpNoticeText } : {}),
    ...(opts?.modeSteer ? { modeSteer: opts.modeSteer } : {})
  } as MuseSessionDeps)
  return {
    session,
    events,
    logs,
    spawned,
    turnEnds: (id) =>
      events.filter((e) => e.agentId === `stream:${id}` && e.type === 'turn:end').length,
    warnings: (id) =>
      events.filter((e) => e.agentId === `stream:${id}` && e.type === 'agent:warning'),
    unavailable: () => logs.filter((l) => l.event === 'model-unavailable').map((l) => l.meta),
    sentConfigValues: (configId) =>
      spawned.flatMap((s) =>
        s.fake.received
          .filter((r) => r.method === 'session/set_config_option')
          .map((r) => r.params as { configId?: string; value?: string })
          .filter((p) => p.configId === configId)
          .map((p) => String(p.value))
      )
  }
}

export async function until(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for condition')
    await new Promise((r) => setTimeout(r, 5))
  }
}
