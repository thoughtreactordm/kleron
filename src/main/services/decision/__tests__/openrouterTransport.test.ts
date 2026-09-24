import { describe, expect, it } from 'vitest'
import { DecisionService } from '../DecisionService'
import { OpenRouterTransport, openRouterDecisionsUrl } from '../transports/openrouter'
import { DecisionError, type TransportRequest } from '../types'
import { fetchReturning, questionsFromWire } from './fixtureQuestions'
import fixture from './fixtures/openrouter.json'

const QUESTIONS = questionsFromWire(
  fixture.request.body.questions as Record<string, Record<string, unknown>>
)

// The probe's scrubbed headers, so the auth/ranking headers compare verbatim.
const CONFIG = {
  baseUrl: 'https://openrouter.ai/api/v1',
  apiKey: '<key>',
  referer: fixture.request.headers['HTTP-Referer'],
  title: fixture.request.headers['X-Title']
}

function transport(fetch: typeof globalThis.fetch, apiKey = CONFIG.apiKey): OpenRouterTransport {
  return new OpenRouterTransport({ getConfig: () => ({ ...CONFIG, apiKey }), fetch })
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

describe('OpenRouterTransport', () => {
  it('is configured only when a key is present', () => {
    expect(transport(fetchReturning(200, {}), '').isConfigured()).toBe(false)
    expect(transport(fetchReturning(200, {})).isConfigured()).toBe(true)
  })

  it('POSTs the verified native body to /api/alpha/decisions with the mapped model id', async () => {
    const fetch = fetchReturning(200, fixture.success.body)
    await transport(fetch).decide(request())

    const [url, init] = fetch.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(fixture.request.url)
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject(fixture.request.headers)
    expect(JSON.parse(init.body as string)).toEqual(fixture.request.body)
  })

  it('derives the decisions route from the configured base URL', () => {
    expect(openRouterDecisionsUrl('https://openrouter.ai/api/v1/')).toBe(
      'https://openrouter.ai/api/alpha/decisions'
    )
    expect(openRouterDecisionsUrl('https://proxy.example/openrouter')).toBe(
      'https://proxy.example/api/alpha/decisions'
    )
  })

  it('normalizes the live success fixture and maps usage.cost to costUsd', async () => {
    const svc = new DecisionService({
      transports: [transport(fetchReturning(200, fixture.success.body))],
      getConfig: () => ({ transports: ['openrouter'], model: 'jev-latest', timeoutMs: 1500 })
    })

    const result = await svc.decide({ state: fixture.request.body.state, questions: QUESTIONS })

    expect(result.transport).toBe('openrouter')
    expect(result.model).toBe('typesafe/jev-1.13-20260917')
    expect(result.answers.taskClass).toMatchObject({
      type: 'choice',
      choice: 'read-digest',
      confidence: 1
    })
    expect(result.answers.complexity).toMatchObject({
      type: 'score',
      score: 1.01,
      level: 1,
      confidence: 0.92
    })
    expect(result.answers.needsWrite).toEqual({ type: 'noul', probability: 0.03 })
    expect(result.answers.needsVision).toEqual({ type: 'noul', probability: 0.02 })
    expect(result.usage).toEqual({ inputTokens: 584, outputTokens: 120 })
    expect(result.costUsd).toBe(fixture.success.body.usage.cost)
  })

  it.each([
    ['badKey', 'auth'],
    ['oversizeState', 'oversize'],
    ['unknownModel', 'http']
  ] as const)('maps the %s error fixture to DecisionError(%s)', async (name, code) => {
    const e = fixture.errors[name]
    const err = await transport(fetchReturning(e.status, e.body))
      .decide(request())
      .catch((x) => x)
    expect(err).toBeInstanceOf(DecisionError)
    expect(err).toMatchObject({ code, status: e.status, transport: 'openrouter' })
    expect((err as Error).message).toContain(e.body.error.message)
  })
})
