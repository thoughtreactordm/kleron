import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DiscordGateway, GATEWAY_INTENTS, RECONNECT_QUIET_MS } from '../connectors/discord/gateway'
import { DiscordHttpError } from '../connectors/discord/rest'
import { FakeSocket } from './discordFakes'

interface GatewayHarness {
  gateway: DiscordGateway
  sockets: FakeSocket[]
  dispatched: [string, unknown][]
}

function gatewayHarness(
  gatewayUrl: () => Promise<string> = async () => 'wss://gw'
): GatewayHarness {
  const sockets: FakeSocket[] = []
  const dispatched: [string, unknown][] = []
  const gateway = new DiscordGateway({
    token: 'tok',
    gatewayUrl,
    onDispatch: (t, d) => dispatched.push([t, d]),
    socket: (url) => {
      const s = new FakeSocket(url)
      sockets.push(s)
      return s
    },
    random: () => 0.5
  })
  return { gateway, sockets, dispatched }
}

const READY = { session_id: 's1', resume_gateway_url: 'wss://resume.gg', user: { id: 'bot' } }

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('DiscordGateway', () => {
  it('identifies, beats with jitter, and resumes on resume_gateway_url after a drop', async () => {
    const { gateway, sockets, dispatched } = gatewayHarness()
    const connected = gateway.connect()
    await vi.advanceTimersByTimeAsync(0)
    expect(sockets[0].url).toBe('wss://gw/?v=10&encoding=json')

    sockets[0].push(10, { heartbeat_interval: 1000 })
    expect(sockets[0].sent[0]).toMatchObject({
      op: 2,
      d: { token: 'tok', intents: GATEWAY_INTENTS }
    })
    expect(GATEWAY_INTENTS).toBe(1 | 512 | 32768)
    sockets[0].push(0, READY, { s: 1, t: 'READY' })
    await connected
    expect(gateway.status()).toEqual({ state: 'connected' })
    expect(dispatched.map(([t]) => t)).toEqual(['READY'])

    // First beat at interval × jitter (0.5), then every interval.
    await vi.advanceTimersByTimeAsync(499)
    expect(sockets[0].ops()).toEqual([2])
    await vi.advanceTimersByTimeAsync(1)
    expect(sockets[0].sent[1]).toEqual({ op: 1, d: 1 })
    sockets[0].push(11, null)
    await vi.advanceTimersByTimeAsync(1000)
    expect(sockets[0].ops()).toEqual([2, 1, 1])

    // A network-style drop: resume, not identify.
    sockets[0].drop(1006)
    expect(gateway.status()).toEqual({ state: 'connecting' })
    await vi.advanceTimersByTimeAsync(750) // backoff: 1 s ceiling, half plus jitter
    expect(sockets[1].url).toBe('wss://resume.gg/?v=10&encoding=json')
    sockets[1].push(10, { heartbeat_interval: 1000 })
    expect(sockets[1].sent[0]).toEqual({ op: 6, d: { token: 'tok', session_id: 's1', seq: 1 } })
    sockets[1].push(0, {}, { s: 2, t: 'RESUMED' })
    expect(gateway.status()).toEqual({ state: 'connected' })
    gateway.stop()
  })

  it('drops a zombie connection when a heartbeat goes unacknowledged, and resumes', async () => {
    const { gateway, sockets } = gatewayHarness()
    void gateway.connect()
    await vi.advanceTimersByTimeAsync(0)
    sockets[0].push(10, { heartbeat_interval: 1000 })
    sockets[0].push(0, READY, { s: 3, t: 'READY' })
    await vi.advanceTimersByTimeAsync(500) // first beat, never acked
    await vi.advanceTimersByTimeAsync(1000)
    expect(sockets[0].closed).toBe(4000)
    await vi.advanceTimersByTimeAsync(750)
    sockets[1].push(10, { heartbeat_interval: 1000 })
    expect(sockets[1].sent[0]).toMatchObject({ op: 6, d: { session_id: 's1', seq: 3 } })
    gateway.stop()
  })

  it('answers a heartbeat request at once, and reconnects when Discord asks', async () => {
    const { gateway, sockets } = gatewayHarness()
    void gateway.connect()
    await vi.advanceTimersByTimeAsync(0)
    sockets[0].push(10, { heartbeat_interval: 40_000 })
    sockets[0].push(0, READY, { s: 5, t: 'READY' })
    sockets[0].push(1, null)
    expect(sockets[0].sent[1]).toEqual({ op: 1, d: 5 })
    sockets[0].push(7, null)
    expect(sockets[0].closed).toBe(4000)
    await vi.advanceTimersByTimeAsync(750)
    expect(sockets[1].url).toContain('resume.gg')
    gateway.stop()
  })

  it('identifies afresh after an invalid session that cannot be resumed', async () => {
    const { gateway, sockets } = gatewayHarness()
    void gateway.connect()
    await vi.advanceTimersByTimeAsync(0)
    sockets[0].push(10, { heartbeat_interval: 1000 })
    sockets[0].push(0, READY, { s: 1, t: 'READY' })
    sockets[0].drop(1006)
    await vi.advanceTimersByTimeAsync(750)
    sockets[1].push(10, { heartbeat_interval: 1000 })
    expect(sockets[1].ops()).toEqual([6])

    sockets[1].push(9, false)
    expect(sockets[1].closed).toBe(1000)
    await vi.advanceTimersByTimeAsync(2999) // Discord asks for 1–5 s: 1 s + 0.5 × 4 s
    expect(sockets).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(sockets[2].url).toBe('wss://gw/?v=10&encoding=json')
    sockets[2].push(10, { heartbeat_interval: 1000 })
    expect(sockets[2].sent[0]).toMatchObject({ op: 2 })
    sockets[2].push(0, { ...READY, session_id: 's2' }, { s: 1, t: 'READY' })
    expect(gateway.status()).toEqual({ state: 'connected' })
    gateway.stop()
  })

  it('stops with the reason on a bad token, and on a missing Message Content intent', async () => {
    const bad = gatewayHarness()
    const connecting = bad.gateway.connect()
    await vi.advanceTimersByTimeAsync(0)
    bad.sockets[0].push(10, { heartbeat_interval: 1000 })
    bad.sockets[0].drop(4004)
    await expect(connecting).rejects.toThrow(/refused the bot token/)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(bad.sockets).toHaveLength(1)
    expect(bad.gateway.status()).toMatchObject({ state: 'error' })

    const intent = gatewayHarness()
    void intent.gateway.connect()
    await vi.advanceTimersByTimeAsync(0)
    intent.sockets[0].push(10, { heartbeat_interval: 1000 })
    intent.sockets[0].push(0, READY, { s: 1, t: 'READY' })
    intent.sockets[0].drop(4014)
    expect(intent.gateway.status()).toEqual({
      state: 'error',
      message: expect.stringMatching(/Message Content intent/)
    })
  })

  it('takes a 401 from GET /gateway/bot as a bad token', async () => {
    const { gateway, sockets } = gatewayHarness(async () => {
      throw new DiscordHttpError(401, 0, 'GET /gateway/bot → 401: 401: Unauthorized')
    })
    await expect(gateway.connect()).rejects.toThrow(/refused the bot token/)
    expect(sockets).toEqual([])
  })

  it('stays quiet while reconnecting, with a capped backoff, until 5 minutes of failure', async () => {
    let calls = 0
    const { gateway } = gatewayHarness(async () => {
      calls++
      throw new Error('getaddrinfo ENOTFOUND discord.com')
    })
    await gateway.connect() // a failure that will be retried still settles the start
    expect(gateway.status()).toEqual({ state: 'connecting' })

    await vi.advanceTimersByTimeAsync(RECONNECT_QUIET_MS - 1)
    expect(gateway.status()).toEqual({ state: 'connecting' })
    // 1, 2, 4 … 60 s ceilings at 75%: about 11 tries in 5 minutes, not hundreds.
    expect(calls).toBeGreaterThan(5)
    expect(calls).toBeLessThan(15)
    await vi.advanceTimersByTimeAsync(1)
    expect(gateway.status()).toEqual({
      state: 'error',
      message: expect.stringMatching(
        /hasn't reached Discord for 5 minutes .*ENOTFOUND.*Still retrying/
      )
    })
    const before = calls
    await vi.advanceTimersByTimeAsync(60_000)
    expect(calls).toBe(before + 1)
    gateway.stop()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(calls).toBe(before + 1)
  })
})
