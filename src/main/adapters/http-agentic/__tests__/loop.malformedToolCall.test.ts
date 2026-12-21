import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const diag = vi.hoisted(() => ({ records: [] as Array<{ level: string; tag: string }> }))
vi.mock('../../../diagnostics/record', () => ({
  recordDiagnostic: (r: { level: string; tag: string }) => {
    diag.records.push(r)
    return true
  }
}))

import { runLoop, type LoopOutcome } from '../loop'
import { OpenAiCompatProvider } from '../providers/openaiCompat'
import { isMalformedToolCall, ProviderHttpError } from '../providerErrors'
import type { ChatMessage } from '../request'

// WS2-29: the server could not parse the tool call the model emitted.

const provider = new OpenAiCompatProvider({ id: 'ollama', baseUrl: 'http://x' })
const PARSE_ERROR = 'error parsing tool call: unexpected end of JSON input'
const ANSWER = `data: ${JSON.stringify({ choices: [{ delta: { content: 'done' } }] })}
data: [DONE]
`

const parseFailure = (): Response => new Response(PARSE_ERROR, { status: 500 })
const answer = (): Response => new Response(ANSWER, { status: 200 })

/** A fetch that plays `responses` in order and records each request body. */
function stubResponses(responses: Array<() => Response>): string[] {
  const bodies: string[] = []
  let i = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { body: string }) => {
      bodies.push(String(init.body))
      return responses[Math.min(i++, responses.length - 1)]()
    })
  )
  return bodies
}

function run(messages: ChatMessage[]): Promise<LoopOutcome> {
  return runLoop({
    provider,
    model: 'gpt-oss:20b',
    messages,
    tools: [],
    signal: new AbortController().signal,
    emit: { text: () => {}, usage: () => {} },
    runTool: async () => ({ content: '', isError: false })
  })
}

describe('runLoop: malformed tool call', () => {
  beforeEach(() => {
    diag.records.length = 0
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('retries once with a correction and keeps it out of the history', async () => {
    const bodies = stubResponses([parseFailure, answer])
    const messages: ChatMessage[] = [{ role: 'user', content: 'edit the file' }]

    const outcome = await run(messages)

    expect(outcome.stop).toBe('answered')
    expect(bodies).toHaveLength(2)
    expect(bodies[0]).not.toContain('could not be parsed')
    expect(bodies[1]).toContain('could not be parsed')
    expect(messages.map((m) => m.content).join(' ')).not.toContain('could not be parsed')
    expect(diag.records.filter((r) => r.tag === 'http-agentic:tool-call-parse')).toEqual([
      expect.objectContaining({ level: 'warn' })
    ])
  })

  it('stops with a readable message when the retry fails the same way', async () => {
    const bodies = stubResponses([parseFailure, parseFailure])

    await expect(run([{ role: 'user', content: 'edit the file' }])).rejects.toThrow(
      /malformed tool call twice in a row/
    )
    expect(bodies).toHaveLength(2)
  })
})

describe('isMalformedToolCall', () => {
  it('matches only a 500 that names the parse failure', () => {
    expect(isMalformedToolCall(new ProviderHttpError(500, 'ollama', PARSE_ERROR))).toBe(true)
    expect(isMalformedToolCall(new ProviderHttpError(500, 'ollama', 'out of memory'))).toBe(false)
    expect(isMalformedToolCall(new ProviderHttpError(400, 'ollama', PARSE_ERROR))).toBe(false)
    expect(isMalformedToolCall(new Error(PARSE_ERROR))).toBe(false)
  })
})
