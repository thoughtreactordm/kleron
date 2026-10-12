// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AntigravityServerManager } from '../AntigravityServerManager'
import type { CascadeWireEvent } from '../cascadeWireTap'

type AntigravityEndpoint = Awaited<ReturnType<AntigravityServerManager['ensureRunning']>>
type Testable = {
  endpoint: AntigravityEndpoint | null
  rpc: <T = unknown>(method: string, body: unknown, ep: AntigravityEndpoint) => Promise<T>
}

const EP = { httpsPort: 1, csrf: 'x', owned: true } as const

function freshManager(): AntigravityServerManager {
  ;(AntigravityServerManager as unknown as { instance: unknown }).instance = null
  return AntigravityServerManager.shared()
}

afterEach(() => vi.restoreAllMocks())

describe('AntigravityServerManager wire tap (WS21-31)', () => {
  it('reports the request before and the response after a successful call', async () => {
    const m = freshManager()
    const tm = m as unknown as Testable
    tm.endpoint = EP
    vi.spyOn(tm, 'rpc').mockResolvedValue({ steps: [{ type: 'X' }] })
    const seen: CascadeWireEvent[] = []
    m.setWireTap((ev) => seen.push(ev))

    await m.callRpc('GetCascadeTrajectorySteps', { cascadeId: 'c1', stepOffset: 2 })

    expect(seen.map((e) => e.dir)).toEqual(['client', 'server'])
    expect(seen[0]).toMatchObject({
      method: 'GetCascadeTrajectorySteps',
      body: { cascadeId: 'c1', stepOffset: 2 }
    })
    expect(seen[1]).toMatchObject({
      method: 'GetCascadeTrajectorySteps',
      ok: true,
      body: { steps: [{ type: 'X' }] }
    })
    expect(seen[1].t).toBeGreaterThanOrEqual(seen[0].t)
  })

  it('reports a failed call with its error message and still rethrows', async () => {
    const m = freshManager()
    const tm = m as unknown as Testable
    tm.endpoint = EP
    vi.spyOn(tm, 'rpc').mockRejectedValue(
      new Error('Antigravity HandleCascadeUserInteraction HTTP 500: input not registered')
    )
    const seen: CascadeWireEvent[] = []
    m.setWireTap((ev) => seen.push(ev))

    await expect(m.callRpc('HandleCascadeUserInteraction', {})).rejects.toThrow('HTTP 500')
    expect(seen[1]).toMatchObject({
      dir: 'server',
      ok: false,
      error: 'Antigravity HandleCascadeUserInteraction HTTP 500: input not registered'
    })
  })

  it('never lets a throwing tap fail the call, and stops reporting once removed', async () => {
    const m = freshManager()
    const tm = m as unknown as Testable
    tm.endpoint = EP
    vi.spyOn(tm, 'rpc').mockResolvedValue({ ok: 1 })
    let calls = 0
    m.setWireTap(() => {
      calls++
      throw new Error('recorder bug')
    })

    await expect(m.callRpc('Heartbeat', {})).resolves.toEqual({ ok: 1 })
    expect(calls).toBe(2)

    m.setWireTap(null)
    await m.callRpc('Heartbeat', {})
    expect(calls).toBe(2)
  })
})
