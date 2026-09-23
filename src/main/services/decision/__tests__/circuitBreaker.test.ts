import { describe, expect, it } from 'vitest'
import type { DecisionQuestion, DecisionTransportId } from '../../../../shared/decision/types'
import { BREAKER_COOLDOWN_MS, DecisionService } from '../DecisionService'
import {
  DecisionError,
  DecisionUnavailableError,
  type DecisionTransport,
  type TransportResponse
} from '../types'

const QUESTIONS: Record<string, DecisionQuestion> = {
  needsWrite: { type: 'noul', instructions: 'Writes files.' }
}

const GOOD: TransportResponse = {
  model: 'jev',
  answers: { needsWrite: { type: 'noul', probability: 0.1 } }
}

/** A transport whose next outcome the test sets; counts real calls. */
function scriptedTransport(id: DecisionTransportId): DecisionTransport & {
  calls: number
  next: TransportResponse | DecisionError
} {
  const t = {
    id,
    calls: 0,
    next: GOOD as TransportResponse | DecisionError,
    isConfigured: () => true,
    decide: async () => {
      t.calls += 1
      if (t.next instanceof DecisionError) throw t.next
      return t.next
    }
  }
  return t
}

function setup(): {
  svc: DecisionService
  flaky: ReturnType<typeof scriptedTransport>
  backup: ReturnType<typeof scriptedTransport>
  clock: { t: number }
  decide: () => Promise<DecisionTransportId>
} {
  const clock = { t: 1_000_000 }
  const flaky = scriptedTransport('vercel-gateway')
  const backup = scriptedTransport('openrouter')
  const svc = new DecisionService({
    transports: [flaky, backup],
    getConfig: () => ({
      transports: ['vercel-gateway', 'openrouter'],
      model: 'jev-latest',
      timeoutMs: 1500
    }),
    now: () => clock.t
  })
  const decide = async (): Promise<DecisionTransportId> =>
    (await svc.decide({ state: 's', questions: QUESTIONS })).transport
  return { svc, flaky, backup, clock, decide }
}

const outage = (): DecisionError =>
  new DecisionError('http', '503', { transport: 'vercel-gateway', status: 503 })

describe('DecisionService circuit breaker', () => {
  it('opens after 3 consecutive failures and skips the transport', async () => {
    const { flaky, decide } = setup()
    flaky.next = outage()

    for (let i = 0; i < 3; i++) expect(await decide()).toBe('openrouter')
    expect(flaky.calls).toBe(3)

    expect(await decide()).toBe('openrouter')
    expect(flaky.calls).toBe(3)
  })

  it('reports a skipped transport as circuit-open', async () => {
    const { flaky, backup, svc } = setup()
    flaky.next = outage()
    backup.next = outage()
    for (let i = 0; i < 3; i++)
      await svc.decide({ state: 's', questions: QUESTIONS }).catch(() => {})

    const err = await svc.decide({ state: 's', questions: QUESTIONS }).catch((x) => x)
    expect(err).toBeInstanceOf(DecisionUnavailableError)
    expect((err as DecisionUnavailableError).causes.map((c) => c.error.code)).toEqual([
      'circuit-open',
      'circuit-open'
    ])
  })

  it('half-opens after the cooldown: one trial, success closes it', async () => {
    const { flaky, clock, decide } = setup()
    flaky.next = outage()
    for (let i = 0; i < 3; i++) await decide()

    clock.t += BREAKER_COOLDOWN_MS - 1
    await decide()
    expect(flaky.calls).toBe(3)

    clock.t += 1
    flaky.next = GOOD
    expect(await decide()).toBe('vercel-gateway')
    expect(flaky.calls).toBe(4)

    // Closed again: needs a fresh run of 3 failures to re-open.
    flaky.next = outage()
    await decide()
    await decide()
    expect(flaky.calls).toBe(6)
  })

  it('re-opens immediately when the half-open trial fails', async () => {
    const { flaky, clock, decide } = setup()
    flaky.next = outage()
    for (let i = 0; i < 3; i++) await decide()

    clock.t += BREAKER_COOLDOWN_MS
    await decide()
    expect(flaky.calls).toBe(4)

    await decide()
    expect(flaky.calls).toBe(4)
  })

  it('trips immediately on an auth error', async () => {
    const { flaky, decide } = setup()
    flaky.next = new DecisionError('auth', '401', { transport: 'vercel-gateway', status: 401 })

    await decide()
    await decide()
    expect(flaky.calls).toBe(1)
  })

  it('resets the failure count on success', async () => {
    const { flaky, decide } = setup()
    flaky.next = outage()
    await decide()
    await decide()
    flaky.next = GOOD
    await decide()
    flaky.next = outage()
    await decide()
    await decide()
    await decide()
    expect(flaky.calls).toBe(6)
  })

  it.each([
    ['timeout', new DecisionError('timeout', 'slow', { transport: 'vercel-gateway' })],
    [
      'oversize',
      new DecisionError('oversize', 'big', { transport: 'vercel-gateway', status: 400 })
    ],
    [
      '4xx usage error',
      new DecisionError('http', 'bad model', { transport: 'vercel-gateway', status: 404 })
    ]
  ])('does not count %s toward the breaker', async (_, error) => {
    const { flaky, decide } = setup()
    flaky.next = error
    for (let i = 0; i < 5; i++) await decide()
    expect(flaky.calls).toBe(5)
  })
})
