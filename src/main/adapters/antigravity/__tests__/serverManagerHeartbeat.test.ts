// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AntigravityServerManager } from '../AntigravityServerManager'

type AntigravityEndpoint = Awaited<ReturnType<AntigravityServerManager['ensureRunning']>>
type TestableAntigravityServerManager = {
  endpoint: AntigravityEndpoint | null
  spawnedIdeVersion: string | null
  ensureRunning: () => Promise<AntigravityEndpoint>
  isHealthy: (ep: AntigravityEndpoint) => Promise<boolean>
  rpc: <T = unknown>(
    method: string,
    body: unknown,
    ep: AntigravityEndpoint,
    timeoutMs?: number,
    abortSignal?: AbortSignal
  ) => Promise<T>
}

const EP1 = { httpsPort: 1, csrf: 'x', owned: true } as const
const EP2 = { httpsPort: 2, csrf: 'y', owned: true } as const

function freshManager(): AntigravityServerManager {
  ;(AntigravityServerManager as unknown as { instance: unknown }).instance = null
  return AntigravityServerManager.shared()
}

function testable(manager: AntigravityServerManager): TestableAntigravityServerManager {
  return manager as unknown as TestableAntigravityServerManager
}

afterEach(() => vi.restoreAllMocks())

describe('AntigravityServerManager Cascade RPC and Heartbeat optimization (WS25-1)', () => {
  it('sends at most 1 Heartbeat in total across 10 consecutive GetCascadeTrajectorySteps calls when an endpoint is already set', async () => {
    const m = freshManager()
    const tm = testable(m)
    tm.endpoint = EP1

    const rpc = vi.spyOn(tm, 'rpc').mockImplementation(async (method) => {
      if (method === 'Heartbeat') return {}
      return { steps: [] }
    })

    for (let i = 0; i < 10; i++) {
      await m.callRpc('GetCascadeTrajectorySteps', {})
    }

    const heartbeatCalls = rpc.mock.calls.filter((call) => call[0] === 'Heartbeat')
    expect(heartbeatCalls.length).toBeLessThanOrEqual(1)
    expect(rpc.mock.calls.filter((call) => call[0] === 'GetCascadeTrajectorySteps')).toHaveLength(
      10
    )
  })

  it('recovers via ensureRunning() and succeeds on retry when GetCascadeTrajectorySteps hits connection-refused', async () => {
    const m = freshManager()
    const tm = testable(m)
    tm.endpoint = EP1
    const ensureRunning = vi.spyOn(tm, 'ensureRunning').mockResolvedValue(EP2)

    const connRefusedErr = new Error('connect ECONNREFUSED 127.0.0.1:1')
    ;(connRefusedErr as { code?: string }).code = 'ECONNREFUSED'

    const rpc = vi
      .spyOn(tm, 'rpc')
      .mockRejectedValueOnce(connRefusedErr)
      .mockResolvedValueOnce({ steps: ['step1'] })

    const res = await m.callRpc<{ steps: string[] }>('GetCascadeTrajectorySteps', {})

    expect(res).toEqual({ steps: ['step1'] })
    expect(ensureRunning).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenCalledTimes(2)
    expect(rpc).toHaveBeenNthCalledWith(1, 'GetCascadeTrajectorySteps', {}, EP1, 120_000, undefined)
    expect(rpc).toHaveBeenNthCalledWith(2, 'GetCascadeTrajectorySteps', {}, EP2, 120_000, undefined)
  })

  it('does NOT retry SendUserCascadeMessage on ECONNRESET (the error propagates and RPC attempted once)', async () => {
    const m = freshManager()
    const tm = testable(m)
    tm.endpoint = EP1
    const ensureRunning = vi.spyOn(tm, 'ensureRunning')

    const connResetErr = new Error('read ECONNRESET')
    ;(connResetErr as { code?: string }).code = 'ECONNRESET'

    const rpc = vi.spyOn(tm, 'rpc').mockRejectedValueOnce(connResetErr)

    await expect(m.callRpc('SendUserCascadeMessage', { message: 'hello' })).rejects.toThrow(
      'ECONNRESET'
    )

    expect(rpc).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenCalledWith(
      'SendUserCascadeMessage',
      { message: 'hello' },
      EP1,
      120_000,
      undefined
    )
    expect(ensureRunning).not.toHaveBeenCalled()
  })

  it('recycles an owned server on configure() when overrideIdeVersion changes', async () => {
    const m = freshManager()
    const tm = testable(m)
    tm.endpoint = EP1
    tm.spawnedIdeVersion = '2.15.1'
    const stop = vi.spyOn(m, 'stop')

    m.configure({ overrideIdeVersion: '2.16.0' })

    await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(1))
  })

  it('retries a timed-out idempotent read without stopping a server that is still healthy', async () => {
    const m = freshManager()
    const tm = testable(m)
    tm.endpoint = EP1
    const stop = vi.spyOn(m, 'stop')
    let calls = 0
    vi.spyOn(tm, 'rpc').mockImplementation(async (method) => {
      if (method === 'Heartbeat') return {}
      calls++
      if (calls === 1) throw new Error('Antigravity GetCascadeTrajectorySteps timed out after 4s')
      return { steps: [] }
    })

    await expect(m.callRpc('GetCascadeTrajectorySteps', {})).resolves.toEqual({ steps: [] })
    expect(stop).not.toHaveBeenCalled()
    expect(tm.endpoint).toBe(EP1)
  })
})
