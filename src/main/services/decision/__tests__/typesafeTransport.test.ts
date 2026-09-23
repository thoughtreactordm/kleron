import { describe, expect, it, vi } from 'vitest'
import type { DecisionQuestion } from '../../../../shared/decision/types'
import { DecisionService } from '../DecisionService'
import { JEV_INPUT_USD_PER_TOKEN } from '../transports/native'
import { TypesafeTransport } from '../transports/typesafe'
import { DecisionError, type TransportRequest } from '../types'
import fixture from './fixtures/typesafe.json'

// The WS23-1 probe sent native wire questions; rebuild them as DecisionQuestions
// (score `criteria: [...]` → `levels`) so serialization must round-trip exactly.
const wireQuestions = fixture.request.body.questions as Record<string, Record<string, unknown>>
const QUESTIONS: Record<string, DecisionQuestion> = Object.fromEntries(
  Object.entries(wireQuestions).map(([id, q]) => [
    id,
    q.type === 'score'
      ? { type: 'score', instructions: q.instructions as string, levels: q.criteria as string[] }
      : (q as unknown as DecisionQuestion)
  ])
)

function fetchReturning(status: number, body: unknown): ReturnType<typeof vi.fn> {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }))
}

function request(overrides: Partial<TransportRequest> = {}): TransportRequest {
  return {
    state: fixture.request.body.state,
    questions: QUESTIONS,
    model: 'jev-latest',
    signal: new AbortController().signal,
    ...overrides
  }
}

describe('TypesafeTransport', () => {
  it('is configured only when a key is present', () => {
    expect(new TypesafeTransport({ getApiKey: () => '' }).isConfigured()).toBe(false)
    expect(new TypesafeTransport({ getApiKey: () => 'k' }).isConfigured()).toBe(true)
  })

  it('POSTs the verified wire body with bearer auth', async () => {
    const fetch = fetchReturning(200, fixture.success.body)
    await new TypesafeTransport({ getApiKey: () => 'secret', fetch }).decide(request())

    const [url, init] = fetch.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(fixture.request.url)
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer secret')
    expect(JSON.parse(init.body as string)).toEqual(fixture.request.body)
  })

  it('normalizes the live success fixture into answers the service accepts', async () => {
    const transport = new TypesafeTransport({
      getApiKey: () => 'k',
      fetch: fetchReturning(200, fixture.success.body)
    })
    const svc = new DecisionService({
      transports: [transport],
      getConfig: () => ({ transports: ['typesafe'], model: 'jev-latest', timeoutMs: 1500 })
    })

    const result = await svc.decide({ state: fixture.request.body.state, questions: QUESTIONS })

    expect(result.transport).toBe('typesafe')
    expect(result.model).toBe('jev-1.13.0')
    expect(result.answers.taskClass).toMatchObject({
      type: 'choice',
      choice: 'read-digest',
      confidence: 1
    })
    expect(result.answers.complexity).toMatchObject({
      type: 'score',
      score: 1,
      level: 1,
      confidence: 0.92
    })
    expect(result.answers.needsWrite).toEqual({ type: 'noul', probability: 0.03 })
    expect(result.answers.needsVision).toEqual({ type: 'noul', probability: 0.02 })
    expect(result.usage).toEqual({ inputTokens: 584, outputTokens: 120 })
    expect(result.costUsd).toBeCloseTo(584 * JEV_INPUT_USD_PER_TOKEN, 12)
  })

  it('falls back to max(probabilities) when choice confidence is absent', async () => {
    const body = structuredClone(fixture.success.body) as {
      answers: Record<string, Record<string, unknown>>
    }
    delete body.answers.taskClass.confidence
    const res = await new TypesafeTransport({
      getApiKey: () => 'k',
      fetch: fetchReturning(200, body)
    }).decide(request())
    expect(res.answers.taskClass).toMatchObject({ confidence: 1 })
  })

  it.each([
    ['badKey', 'auth'],
    ['oversizeState', 'oversize'],
    ['unknownModel', 'http']
  ] as const)('maps the %s error fixture to DecisionError(%s)', async (name, code) => {
    const e = fixture.errors[name]
    const err = await new TypesafeTransport({
      getApiKey: () => 'k',
      fetch: fetchReturning(e.status, e.body)
    })
      .decide(request())
      .catch((x) => x)
    expect(err).toBeInstanceOf(DecisionError)
    expect(err).toMatchObject({ code, status: e.status, transport: 'typesafe' })
  })

  it('surfaces the server message for usage errors', async () => {
    const e = fixture.errors.unknownModel
    const err = await new TypesafeTransport({
      getApiKey: () => 'k',
      fetch: fetchReturning(e.status, e.body)
    })
      .decide(request())
      .catch((x) => x)
    expect((err as Error).message).toContain('Unknown model')
  })

  it('treats a non-JSON error body as an http failure', async () => {
    const fetch = vi.fn(async () => new Response('<html>bad gateway</html>', { status: 502 }))
    const err = await new TypesafeTransport({ getApiKey: () => 'k', fetch })
      .decide(request())
      .catch((x) => x)
    expect(err).toMatchObject({ code: 'http', status: 502 })
  })
})
