/**
 * Stand-in for `AntigravityServerManager` that replays a recorded Cascade
 * fixture (WS21-31), so a real `AntigravityCascadeClient` and
 * `AntigravityCascadeProtocol` run a whole turn in vitest with no server.
 *
 * Replay rules:
 * - `GetCascadeTrajectorySteps` is not served "next recorded response": the
 *   number of polls in a test never matches the recording. The recorded
 *   slices are merged into a sequence of trajectory STATES per cascade, and
 *   each call returns the current state from the requested offset, then
 *   advances one state. The contract check's probe of an unknown cascade id
 *   is answered like the real server (HTTP 500, trajectory not found) and
 *   does not advance anything.
 * - Every other method is served from its recorded server entries in order,
 *   repeating the last one once exhausted; a recorded failure throws its
 *   message. `GetServerConfiguration` and `GetWorkspaceInfos` are synthesized
 *   when the fixture has none, so the Phase 1 contract check passes.
 * - A method the fixture never saw throws the real server's 404 text.
 *
 * `streamAgentState` frames are derived from the same states (one frame per
 * changed step, then a settle frame), so one fixture tests both transports.
 */
import type { AntigravityEndpoint, AntigravityModelInfo } from '../AntigravityServerManager'
import type { CascadeStep } from '../AntigravityCascadeClient'
import { exchanges, loadFixture } from './cascadeFixtures'
import type { FixtureEntry, ServerEntry } from './cascadeFixtures'

export interface FakeCascadeServerOptions {
  fixture: string | FixtureEntry[]
  /** Model keys the fake catalog reports. Default: 'gemini-3.8-flash-high'. */
  models?: string[]
  /** Default '2.19.1'. */
  ideVersion?: string
  /** Scripted stream faults for the WS21-30 recovery tests. */
  stream?: {
    /** Reject every `streamRpc` as the real server would for a missing method. */
    unavailable?: boolean
    /** Sever the Nth subscription (1-based) after it has delivered this many frames. */
    dropAfterFrames?: { subscription: number; frames: number }
  }
}

interface TrajectoryReplay {
  states: CascadeStep[][]
  /** Extra top-level fields the recorded responses carried, kept on replies. */
  extra: Record<string, unknown>
  position: number
}

function stepsRequest(body: unknown): { cascadeId: string; stepOffset: number } | null {
  if (!body || typeof body !== 'object') return null
  const b = body as { cascadeId?: unknown; stepOffset?: unknown }
  if (typeof b.cascadeId !== 'string') return null
  return { cascadeId: b.cascadeId, stepOffset: typeof b.stepOffset === 'number' ? b.stepOffset : 0 }
}

let epochCounter = 0

/**
 * The steps from `offset` up to the first index the recording never
 * filled (a read at a higher offset can land before the one below it). A
 * partial read is what the real server returns while steps are still
 * arriving; the protocol polls again.
 */
function contiguous(state: CascadeStep[], offset: number): CascadeStep[] {
  const out: CascadeStep[] = []
  for (let i = offset; i < state.length; i++) {
    const step = state[i]
    if (step === undefined) break
    out.push(step)
  }
  return out
}

export class FakeCascadeServer {
  readonly received: Array<{ method: string; body: unknown }> = []
  private readonly byMethod = new Map<string, ServerEntry[]>()
  private readonly served = new Map<string, number>()
  private readonly trajectories = new Map<string, TrajectoryReplay>()
  private readonly models: string[]
  private readonly ideVersion: string
  private readonly endpoint: AntigravityEndpoint
  private readonly streamOpts: NonNullable<FakeCascadeServerOptions['stream']>
  private subscriptions = 0
  private running = false

  constructor(opts: FakeCascadeServerOptions) {
    this.models = opts.models ?? ['gemini-3.8-flash-high']
    this.ideVersion = opts.ideVersion ?? '2.19.1'
    this.streamOpts = opts.stream ?? {}
    // A fresh epoch per fake: the client caches contract checks per epoch.
    this.endpoint = { httpsPort: 1, csrf: `fake-${++epochCounter}`, owned: true }
    const entries = loadFixture(opts.fixture)
    const answered = exchanges(entries).filter((ex) => ex.server !== undefined)
    // Trajectory reads overlap live, and a slower read can answer after a
    // newer one. The server's state is what each RESPONSE saw, so snapshots
    // are applied in response order, not request order.
    const reads = answered
      .filter((ex) => ex.client.method === 'GetCascadeTrajectorySteps')
      .sort((a, b) => (a.server?.t ?? 0) - (b.server?.t ?? 0))
    for (const ex of reads) {
      const req = stepsRequest(ex.client.body)
      if (!req || !ex.server?.ok) continue
      this.addSnapshot(req.cascadeId, req.stepOffset, ex.server.body)
    }
    for (const ex of answered) {
      if (ex.client.method === 'GetCascadeTrajectorySteps' || !ex.server) continue
      const list = this.byMethod.get(ex.client.method) ?? []
      list.push(ex.server)
      this.byMethod.set(ex.client.method, list)
    }
  }

  private addSnapshot(cascadeId: string, offset: number, body: unknown): void {
    const resp = (body ?? {}) as { steps?: CascadeStep[]; [k: string]: unknown }
    const replay = this.trajectories.get(cascadeId) ?? { states: [], extra: {}, position: 0 }
    const prev = replay.states[replay.states.length - 1] ?? []
    const next = prev.slice(0, offset)
    for (const [i, step] of (resp.steps ?? []).entries()) next[offset + i] = step
    // Keep anything already known beyond the slice (a shorter slice is a
    // partial read, not a truncation).
    for (let i = next.length; i < prev.length; i++) next[i] = prev[i]
    replay.states.push(next)
    const extra: Record<string, unknown> = { ...resp }
    delete extra.steps
    replay.extra = { ...replay.extra, ...extra }
    this.trajectories.set(cascadeId, replay)
  }

  /** Cascade ids the fixture read steps for, in first-seen order. */
  cascadeIds(): string[] {
    return [...this.trajectories.keys()]
  }

  // ---- AntigravityServerManager surface used by the client -----------------

  async ensureRunning(): Promise<AntigravityEndpoint> {
    this.running = true
    return this.endpoint
  }

  currentEndpoint(): AntigravityEndpoint | null {
    return this.running ? this.endpoint : null
  }

  endpointEpoch(): string | null {
    return this.running ? this.endpoint.csrf : null
  }

  async installedIdeVersion(): Promise<string | null> {
    return this.ideVersion
  }

  runningOwnedIdeVersion(): string | null {
    return this.ideVersion
  }

  async getAvailableModels(): Promise<Map<string, AntigravityModelInfo>> {
    const map = new Map<string, AntigravityModelInfo>()
    this.models.forEach((key, i) => {
      map.set(key, {
        key,
        enum: `MODEL_FAKE_${i + 1}`,
        displayName: key,
        contextWindowTokens: 1_048_576,
        maxOutputTokens: 65_536
      })
    })
    return map
  }

  resolveDisplayNameSync(enumString: string): string | undefined {
    const i = this.enumIndex(enumString)
    return i === null ? undefined : this.models[i]
  }

  resolveModelKeySync(enumValue: string): string | undefined {
    return this.resolveDisplayNameSync(enumValue)
  }

  async resolveModelEnum(keyOrEnum: string): Promise<string> {
    if (keyOrEnum.startsWith('MODEL_')) return keyOrEnum
    const i = this.models.indexOf(keyOrEnum)
    if (i < 0) throw new Error(`Antigravity model not in catalog: ${keyOrEnum}`)
    return `MODEL_FAKE_${i + 1}`
  }

  private enumIndex(enumString: string): number | null {
    const m = /^MODEL_FAKE_(\d+)$/.exec(enumString)
    if (!m) return null
    const i = Number(m[1]) - 1
    return i >= 0 && i < this.models.length ? i : null
  }

  async callRpc<T = unknown>(
    method: string,
    body: unknown,
    _timeoutMs?: number,
    abortSignal?: AbortSignal
  ): Promise<T> {
    if (abortSignal?.aborted) throw new Error('Operation cancelled')
    this.received.push({ method, body })
    if (!this.running) await this.ensureRunning()

    if (method === 'GetCascadeTrajectorySteps') {
      const req = stepsRequest(body)
      const replay = req ? this.trajectories.get(req.cascadeId) : undefined
      if (!req || !replay) {
        throw new Error(
          `Antigravity GetCascadeTrajectorySteps HTTP 500: {"code":"internal","message":"internal: failed to load trajectory: trajectory ${req?.cascadeId ?? '?'} not found"}`
        )
      }
      const state = replay.states[replay.position]
      if (replay.position < replay.states.length - 1) replay.position++
      return { ...replay.extra, steps: contiguous(state, req.stepOffset) } as T
    }

    const recorded = this.byMethod.get(method)
    if (recorded && recorded.length > 0) {
      const n = this.served.get(method) ?? 0
      const entry = recorded[Math.min(n, recorded.length - 1)]
      this.served.set(method, n + 1)
      if (!entry.ok) throw new Error(entry.error ?? `Antigravity ${method} failed`)
      return (entry.body ?? {}) as T
    }

    if (method === 'GetServerConfiguration') {
      return {
        config: { standalone: true, antigravityHub: true, maxNumTrackedWorkspaces: 10 }
      } as T
    }
    if (method === 'GetWorkspaceInfos') return { workspaceInfos: [] } as T
    // Empty-body successes on the real server; a fixture rarely needs to pin them.
    if (
      method === 'Heartbeat' ||
      method === 'AddTrackedWorkspace' ||
      method === 'RemoveTrackedWorkspace' ||
      method === 'CancelCascadeInvocation'
    ) {
      return {} as T
    }
    throw new Error(`Antigravity ${method} HTTP 404: 404 page not found`)
  }

  /**
   * Replay of `StreamAgentStateUpdates` for one cascade: the idle snapshot
   * first, then one frame per step that changed between consecutive states,
   * then a settle frame (`status: IDLE, fullyIdle: true`). Frames are
   * delivered on microtasks, so a consumer sees them arrive over time. The
   * trajectory's replay position advances with the frames, so a poll after
   * a frame sees the same state the frame carried.
   */
  async streamRpc(
    method: string,
    body: unknown,
    onFrame: (frame: unknown) => void,
    abortSignal?: AbortSignal
  ): Promise<void> {
    this.received.push({ method, body })
    if (method !== 'StreamAgentStateUpdates' || this.streamOpts.unavailable) {
      throw new Error(`Antigravity ${method} HTTP 404: 404 page not found`)
    }
    const conversationId = (body as { conversationId?: string } | null)?.conversationId ?? ''
    const replay = this.trajectories.get(conversationId)
    if (!replay) throw new Error(`Antigravity ${method} HTTP 500: trajectory not found`)
    const subscriptionNo = ++this.subscriptions
    const drop = this.streamOpts.dropAfterFrames
    let delivered = 0
    const emit = (update: Record<string, unknown>): void => {
      onFrame({ update: { conversationId, ...update } })
      delivered++
    }
    const severed = (): boolean =>
      drop !== undefined && drop.subscription === subscriptionNo && delivered >= drop.frames
    const yieldTurn = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

    emit({ status: 'CASCADE_RUN_STATUS_IDLE', fullyIdle: true, mainTrajectoryUpdate: {} })
    // Start from the current state inclusive: `run()` reads the pre-send
    // snapshot before subscribing, which already advanced the position to the
    // turn's first state, and that state's steps must still arrive as frames.
    let prev: CascadeStep[] = replay.states[replay.position - 1] ?? []
    for (let p = replay.position; p < replay.states.length; p++) {
      if (abortSignal?.aborted) return
      if (severed()) throw new Error('Antigravity StreamAgentStateUpdates socket hang up')
      await yieldTurn()
      const state = replay.states[p]
      replay.position = p
      for (let i = 0; i < state.length; i++) {
        if (state[i] === undefined) continue
        if (JSON.stringify(state[i]) === JSON.stringify(prev[i])) continue
        if (severed()) throw new Error('Antigravity StreamAgentStateUpdates socket hang up')
        emit({
          status: 'CASCADE_RUN_STATUS_RUNNING',
          mainTrajectoryUpdate: {
            stepsUpdate: { indices: [i], steps: [state[i]], totalLength: state.length }
          }
        })
      }
      prev = state
    }
    if (abortSignal?.aborted) return
    await yieldTurn()
    emit({ status: 'CASCADE_RUN_STATUS_IDLE', fullyIdle: true })
  }

  /** How many stream subscriptions were opened. */
  get streamSubscriptions(): number {
    return this.subscriptions
  }
}
