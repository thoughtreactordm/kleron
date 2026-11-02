import { vi } from 'vitest'
import type { CascadeInteractionHandler, CascadeProtocolEvent } from '../AntigravityCascadeProtocol'
import type { broadcast } from '../../../services/windowBroadcast'

export type { CascadeInteractionHandler, CascadeProtocolEvent } from '../AntigravityCascadeProtocol'

// ---------------------------------------------------------------------------
// Test harness for AntigravitySession / Cascade tests
// ---------------------------------------------------------------------------
//
// Mocks the Cascade client/protocol layer (`AntigravityCascadeClient` and
// `AntigravityCascadeProtocol`) so tests exercise session orchestration,
// interaction modes, hardening, and MCP warm-up without running a real server.

export type BroadcastCall = [string, unknown]

let broadcastRef: typeof broadcast | undefined

/** Binds the mocked broadcast function for event waiters. */
export function bindBroadcast(fn: typeof broadcast): void {
  broadcastRef = fn
}

export interface FakeProtocolInstance {
  opts: { interactionHandler?: CascadeInteractionHandler }
  run: ReturnType<typeof vi.fn>
  resume: ReturnType<typeof vi.fn>
}

export interface FakeClientInstance {
  ensureCascade: ReturnType<typeof vi.fn>
  cancelInvocation: ReturnType<typeof vi.fn>
  stopCascade: ReturnType<typeof vi.fn>
  sendUserCascadeMessage: ReturnType<typeof vi.fn>
  getCascadeTrajectorySteps: ReturnType<typeof vi.fn>
}

/**
 * One factory per expected run()/resume() call, consumed FIFO in call
 * order (a turn's first leg always calls run(), every later leg --
 * reached by parking then seeing new steps -- calls resume()). A test
 * that doesn't care what a given leg does leaves this empty for it --
 * that leg then yields a single 'complete' event, same as the trivial
 * default.
 */
export const nextRunEvents: Array<() => AsyncGenerator<CascadeProtocolEvent>> = []

export const protocolInstances: FakeProtocolInstance[] = []
export const clientInstances: FakeClientInstance[] = []

/** Default generator yielding a single terminal 'complete' event. */
export async function* defaultGen(): AsyncGenerator<CascadeProtocolEvent> {
  yield { type: 'complete', cursor: 0 }
}

/** Trajectory step representing a settled user input from warm-up. */
export const WARMUP_SETTLED_STEP = {
  type: 'CORTEX_STEP_TYPE_USER_INPUT',
  status: 'CORTEX_STEP_STATUS_DONE'
}

export type FakeClientCtor = ReturnType<typeof vi.fn<() => FakeClientInstance>>

export type FakeProtocolCtor = ReturnType<
  typeof vi.fn<(opts?: { interactionHandler?: CascadeInteractionHandler }) => FakeProtocolInstance>
>

/** Create a fake AntigravityCascadeClient constructor. */
export function createClientCtor(defaultSteps: unknown[] = []): FakeClientCtor {
  return vi.fn(function () {
    const inst: FakeClientInstance = {
      ensureCascade: vi
        .fn()
        .mockImplementation(async (params?: { persistedCascadeId?: string }) => ({
          cascadeId: params?.persistedCascadeId ?? 'cascade-1',
          resumed: !!params?.persistedCascadeId
        })),
      cancelInvocation: vi.fn().mockResolvedValue(undefined),
      stopCascade: vi.fn().mockResolvedValue({ stopped: [] }),
      sendUserCascadeMessage: vi.fn().mockResolvedValue(undefined),
      getCascadeTrajectorySteps: vi.fn().mockResolvedValue({ steps: defaultSteps })
    }
    clientInstances.push(inst)
    return inst
  })
}

/** Create a fake AntigravityCascadeProtocol constructor. */
export function createProtocolCtor(): FakeProtocolCtor {
  return vi.fn(function (opts: { interactionHandler?: CascadeInteractionHandler } = {}) {
    const nextGen = (): AsyncGenerator<CascadeProtocolEvent> => {
      const factory = nextRunEvents.shift()
      return factory ? factory() : defaultGen()
    }
    const inst: FakeProtocolInstance = {
      opts,
      run: vi.fn(nextGen),
      resume: vi.fn(nextGen)
    }
    protocolInstances.push(inst)
    return inst
  })
}

export const clientCtor = createClientCtor([])
export const protocolCtor = createProtocolCtor()

/** Resets recorded mock instances and queued events. */
export function resetCascadeHarness(): void {
  protocolInstances.length = 0
  clientInstances.length = 0
  nextRunEvents.length = 0
}

/** Returns all calls made to `broadcast`, typed as `[channel, payload]`. */
export function broadcastCalls(): BroadcastCall[] {
  if (!broadcastRef) return []
  return (vi.mocked(broadcastRef).mock.calls as unknown as BroadcastCall[]) ?? []
}

/** All `parser:event` payloads flattened into one array, in broadcast order. */
export function parserEvents(): Array<{ type: string; [key: string]: unknown }> {
  return broadcastCalls()
    .filter(([channel]) => channel === 'parser:event')
    .flatMap(([, payload]) => payload as Array<{ type: string; [key: string]: unknown }>)
}

/** Waits for a `parser:event` broadcast whose batch contains an event of `type`. */
export async function waitForEventType(type: string): Promise<void> {
  if (!broadcastRef) {
    const mod = await import('../../../services/windowBroadcast')
    broadcastRef = mod.broadcast
  }
  await vi.waitFor(() => {
    const hit = broadcastCalls().some(
      ([channel, payload]) =>
        channel === 'parser:event' &&
        (payload as Array<{ type: string }>).some((e) => e.type === type)
    )
    if (!hit) throw new Error(`no ${type} broadcast yet`)
  })
}

/** Waits until at least `n` broadcasts of `type` have landed. */
export async function waitForEventCount(type: string, n: number): Promise<void> {
  if (!broadcastRef) {
    const mod = await import('../../../services/windowBroadcast')
    broadcastRef = mod.broadcast
  }
  await vi.waitFor(() => {
    const count = parserEvents().filter((e) => e.type === type).length
    if (count < n) throw new Error(`only ${count} ${type} broadcast(s) so far, want ${n}`)
  })
}
