import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DecisionQuestion, DecisionTransportId } from '../../../../shared/decision/types'
import { DecisionService, type DecisionServiceConfig } from '../DecisionService'
import { truncateState, DECISION_STATE_TOKEN_BUDGET, estimateTokens } from '../state'
import {
  DecisionError,
  DecisionUnavailableError,
  type DecisionTransport,
  type TransportRequest,
  type TransportResponse
} from '../types'

const QUESTIONS: Record<string, DecisionQuestion> = {
  taskClass: { type: 'choice', instructions: 'Kind?', criteria: { a: 'A', b: 'B' } },
  complexity: { type: 'score', instructions: 'How hard?', levels: ['easy', 'medium', 'hard'] },
  needsWrite: { type: 'noul', instructions: 'Writes files.' }
}

const GOOD: TransportResponse = {
  model: 'jev-1.13.0',
  answers: {
    taskClass: { type: 'choice', choice: 'a', confidence: 0.9 },
    complexity: { type: 'score', score: 1.2, level: 1 },
    needsWrite: { type: 'noul', probability: 0.1 }
  },
  usage: { inputTokens: 100, outputTokens: 10 },
  costUsd: 0.0000042
}

type Behavior = TransportResponse | Error | 'hang'

function fakeTransport(
  id: DecisionTransportId,
  behavior: Behavior,
  configured = true
): DecisionTransport & { calls: TransportRequest[] } {
  const calls: TransportRequest[] = []
  return {
    id,
    calls,
    isConfigured: () => configured,
    decide: (req) => {
      calls.push(req)
      if (behavior === 'hang') return new Promise(() => {})
      if (behavior instanceof Error) return Promise.reject(behavior)
      return Promise.resolve(behavior)
    }
  }
}

function service(
  transports: DecisionTransport[],
  config: Partial<DecisionServiceConfig> = {}
): DecisionService {
  return new DecisionService({
    transports,
    getConfig: () => ({
      transports: ['typesafe', 'vercel-gateway', 'openrouter'],
      model: 'jev-latest',
      timeoutMs: 1500,
      ...config
    })
  })
}

afterEach(() => {
  vi.useRealTimers()
})

describe('DecisionService', () => {
  it('returns validated answers from the first transport in order', async () => {
    const vercel = fakeTransport('vercel-gateway', GOOD)
    const typesafe = fakeTransport('typesafe', GOOD)
    const svc = service([typesafe, vercel], { transports: ['vercel-gateway', 'typesafe'] })

    const result = await svc.decide({ state: 'task', questions: QUESTIONS })

    expect(result.transport).toBe('vercel-gateway')
    expect(result.model).toBe('jev-1.13.0')
    expect(result.answers.complexity).toEqual({ type: 'score', score: 1.2, level: 1 })
    expect(result.usage).toEqual({ inputTokens: 100, outputTokens: 10 })
    expect(result.costUsd).toBeCloseTo(0.0000042)
    expect(typesafe.calls).toHaveLength(0)
    expect(vercel.calls[0]).toMatchObject({ state: 'task', model: 'jev-latest' })
  })

  it('skips unconfigured and unregistered transports', async () => {
    const typesafe = fakeTransport('typesafe', GOOD, false)
    const openrouter = fakeTransport('openrouter', GOOD)
    const svc = service([typesafe, openrouter])

    expect(svc.availableTransports()).toEqual(['openrouter'])
    const result = await svc.decide({ state: 'x', questions: QUESTIONS })
    expect(result.transport).toBe('openrouter')
    expect(typesafe.calls).toHaveLength(0)
  })

  it('falls through failures and invalid answers to the next transport', async () => {
    const bad = fakeTransport(
      'typesafe',
      new DecisionError('http', 'boom', { transport: 'typesafe', status: 500 })
    )
    const invalid = fakeTransport('vercel-gateway', {
      ...GOOD,
      answers: { ...GOOD.answers, taskClass: { type: 'choice', choice: 'zzz', confidence: 1 } }
    })
    const good = fakeTransport('openrouter', GOOD)
    const result = await service([bad, invalid, good]).decide({ state: 'x', questions: QUESTIONS })
    expect(result.transport).toBe('openrouter')
  })

  it('throws DecisionUnavailableError carrying every cause when all fail', async () => {
    const svc = service([
      fakeTransport('typesafe', new DecisionError('auth', 'bad key', { transport: 'typesafe' })),
      fakeTransport('vercel-gateway', new TypeError('fetch failed')),
      fakeTransport('openrouter', { ...GOOD, answers: {} })
    ])

    const err = await svc.decide({ state: 'x', questions: QUESTIONS }).catch((e) => e)
    expect(err).toBeInstanceOf(DecisionUnavailableError)
    const causes = (err as DecisionUnavailableError).causes
    expect(causes.map((c) => [c.transport, c.error.code])).toEqual([
      ['typesafe', 'auth'],
      ['vercel-gateway', 'http'],
      ['openrouter', 'invalid-answer']
    ])
  })

  it('reports unavailable with no causes when nothing is configured', async () => {
    const svc = service([fakeTransport('typesafe', GOOD, false)])
    expect(svc.isAvailable()).toBe(false)
    const err = await svc.decide({ state: 'x', questions: QUESTIONS }).catch((e) => e)
    expect(err).toBeInstanceOf(DecisionUnavailableError)
    expect((err as DecisionUnavailableError).causes).toEqual([])
  })

  it('times out a hung transport and moves on', async () => {
    vi.useFakeTimers()
    const hung = fakeTransport('typesafe', 'hang')
    const good = fakeTransport('vercel-gateway', GOOD)
    const pending = service([hung, good], { timeoutMs: 1000 }).decide({
      state: 'x',
      questions: QUESTIONS
    })

    await vi.advanceTimersByTimeAsync(1000)
    const result = await pending
    expect(result.transport).toBe('vercel-gateway')
    expect(hung.calls[0].signal.aborted).toBe(true)
  })

  it('records a timeout cause and honors a per-request timeout override', async () => {
    vi.useFakeTimers()
    const pending = service([fakeTransport('typesafe', 'hang')], { timeoutMs: 60_000 })
      .decide({ state: 'x', questions: QUESTIONS, timeoutMs: 200 })
      .catch((e) => e)

    await vi.advanceTimersByTimeAsync(200)
    const err = (await pending) as DecisionUnavailableError
    expect(err).toBeInstanceOf(DecisionUnavailableError)
    expect(err.causes[0].error.code).toBe('timeout')
  })

  it('aborts immediately on the caller signal without trying further transports', async () => {
    const controller = new AbortController()
    const hung = fakeTransport('typesafe', 'hang')
    const next = fakeTransport('vercel-gateway', GOOD)
    const pending = service([hung, next])
      .decide({ state: 'x', questions: QUESTIONS, signal: controller.signal })
      .catch((e) => e)

    controller.abort()
    const err = await pending
    expect(err).toBeInstanceOf(DecisionError)
    expect((err as DecisionError).code).toBe('aborted')
    expect(hung.calls[0].signal.aborted).toBe(true)
    expect(next.calls).toHaveLength(0)
  })

  it('rejects an already-aborted signal before any call', async () => {
    const t = fakeTransport('typesafe', GOOD)
    const err = await service([t])
      .decide({ state: 'x', questions: QUESTIONS, signal: AbortSignal.abort() })
      .catch((e) => e)
    expect((err as DecisionError).code).toBe('aborted')
    expect(t.calls).toHaveLength(0)
  })

  it('serializes object state to JSON', async () => {
    const t = fakeTransport('typesafe', GOOD)
    await service([t]).decide({ state: { task: 'hi' }, questions: QUESTIONS })
    expect(JSON.parse(t.calls[0].state)).toEqual({ task: 'hi' })
  })

  it('refuses oversize state client-side instead of sending it', async () => {
    const t = fakeTransport('typesafe', GOOD)
    const state = 'x'.repeat(DECISION_STATE_TOKEN_BUDGET * 4 + 100)
    const err = await service([t])
      .decide({ state, questions: QUESTIONS })
      .catch((e) => e)
    expect((err as DecisionError).code).toBe('oversize')
    expect(t.calls).toHaveLength(0)
  })

  it('throws on malformed questions before any call', async () => {
    const t = fakeTransport('typesafe', GOOD)
    const svc = service([t])
    const tooManyOptions = Object.fromEntries(Array.from({ length: 256 }, (_, i) => [`o${i}`, 'x']))
    await expect(
      svc.decide({
        state: 'x',
        questions: { q: { type: 'choice', instructions: 'pick', criteria: tooManyOptions } }
      })
    ).rejects.toBeInstanceOf(RangeError)
    await expect(
      svc.decide({
        state: 'x',
        questions: { q: { type: 'score', instructions: 's', levels: ['one'] } }
      })
    ).rejects.toBeInstanceOf(RangeError)
    await expect(
      svc.decide({
        state: 'x',
        questions: {
          q: { type: 'score', instructions: 's', levels: Array.from({ length: 11 }, () => 'l') }
        }
      })
    ).rejects.toBeInstanceOf(RangeError)
    await expect(svc.decide({ state: 'x', questions: {} })).rejects.toBeInstanceOf(RangeError)
    expect(t.calls).toHaveLength(0)
  })

  it('reports the transports that failed before the winner', async () => {
    const typesafe = fakeTransport('typesafe', new DecisionError('auth', 'bad key'))
    const vercel = fakeTransport('vercel-gateway', GOOD)
    const result = await service([typesafe, vercel]).decide({ state: 's', questions: QUESTIONS })

    expect(result.transport).toBe('vercel-gateway')
    expect(result.failed).toEqual([{ transport: 'typesafe', code: 'auth', message: 'bad key' }])
  })

  it('honors a per-call transport order override', async () => {
    const typesafe = fakeTransport('typesafe', GOOD)
    const openrouter = fakeTransport('openrouter', GOOD)
    const result = await service([typesafe, openrouter]).decide(
      { state: 's', questions: QUESTIONS },
      { transports: ['openrouter'] }
    )

    expect(result.transport).toBe('openrouter')
    expect(result.failed).toBeUndefined()
    expect(typesafe.calls).toHaveLength(0)
  })
})

describe('truncateState', () => {
  it('returns text that fits unchanged', () => {
    expect(truncateState('short', 100)).toBe('short')
  })

  it('keeps head and tail within the budget', () => {
    const text = 'H'.repeat(1000) + 'M'.repeat(5000) + 'T'.repeat(1000)
    const out = truncateState(text, 500)
    expect(estimateTokens(out)).toBeLessThanOrEqual(500)
    expect(out.startsWith('HHHH')).toBe(true)
    expect(out.endsWith('TTTT')).toBe(true)
    expect(out).toContain('truncated')
  })
})
