import { describe, expect, it } from 'vitest'
import { DecisionService } from '../DecisionService'
import { VercelGatewayTransport } from '../transports/vercelGateway'
import { DecisionError, type TransportRequest } from '../types'
import { fetchReturning, questionsFromWire } from './fixtureQuestions'
import fixture from './fixtures/vercel-gateway.json'

const QUESTIONS = questionsFromWire(
  fixture.request.body.questions as Record<string, Record<string, unknown>>
)

// The brand's chat base URL; the evaluation route hangs off its host.
const CONFIG = { baseUrl: 'https://ai-gateway.vercel.sh/v1', apiKey: '<key>' }

function transport(fetch: typeof globalThis.fetch, apiKey = CONFIG.apiKey): VercelGatewayTransport {
  return new VercelGatewayTransport({ getConfig: () => ({ ...CONFIG, apiKey }), fetch })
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

type Body = {
  answers: Record<string, Record<string, unknown>>
  providerMetadata: { typesafe?: unknown; gateway: Record<string, unknown> }
}

describe('VercelGatewayTransport', () => {
  it('is configured only when a key is present', () => {
    expect(transport(fetchReturning(200, {}), '').isConfigured()).toBe(false)
    expect(transport(fetchReturning(200, {})).isConfigured()).toBe(true)
  })

  it('POSTs the verified AI SDK v4 body and headers to the host evaluation route', async () => {
    const fetch = fetchReturning(200, fixture.success.body)
    await transport(fetch).decide(request())

    const [url, init] = fetch.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(fixture.request.url)
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject(fixture.request.headers)
    expect(JSON.parse(init.body as string)).toEqual(fixture.request.body)
  })

  it('normalizes the live fixture, lifting confidence and billing on marketCost', async () => {
    const svc = new DecisionService({
      transports: [transport(fetchReturning(200, fixture.success.body))],
      getConfig: () => ({ transports: ['vercel-gateway'], model: 'jev-latest', timeoutMs: 1500 })
    })

    const result = await svc.decide({ state: fixture.request.body.state, questions: QUESTIONS })

    expect(result.transport).toBe('vercel-gateway')
    expect(result.model).toBe('typesafe-ai/jev')
    expect(result.answers.taskClass).toMatchObject({
      type: 'choice',
      choice: 'read-digest',
      confidence: 1
    })
    expect(result.answers.complexity).toMatchObject({
      type: 'score',
      score: 1.03,
      level: 1,
      confidence: 0.91
    })
    expect(result.answers.needsWrite).toEqual({ type: 'noul', probability: 0.03 })
    expect(result.answers.needsVision).toEqual({ type: 'noul', probability: 0.02 })
    expect(result.usage).toEqual({ inputTokens: 584, outputTokens: 120 })
    // `cost` is "0" in the probe; the market price is the honest number.
    expect(result.costUsd).toBeCloseTo(0.000024528, 12)
  })

  it('prefers a non-zero billed cost and falls back to max(probabilities) for confidence', async () => {
    const body = structuredClone(fixture.success.body) as Body
    body.providerMetadata.gateway.cost = '0.00001'
    delete body.providerMetadata.typesafe
    const res = await transport(fetchReturning(200, body)).decide(request())
    expect(res.costUsd).toBe(0.00001)
    expect(res.answers.taskClass).toMatchObject({ confidence: 1 })
  })

  it.each([
    ['badKey', 'auth'],
    // The gateway masks oversize as a 503; the service's client-side budget
    // keeps real oversize state off the wire, so this reads as an outage.
    ['oversizeState', 'http'],
    ['unknownModel', 'http']
  ] as const)('maps the %s error fixture to DecisionError(%s)', async (name, code) => {
    const e = fixture.errors[name]
    const err = await transport(fetchReturning(e.status, e.body))
      .decide(request())
      .catch((x) => x)
    expect(err).toBeInstanceOf(DecisionError)
    expect(err).toMatchObject({ code, status: e.status, transport: 'vercel-gateway' })
  })
})
