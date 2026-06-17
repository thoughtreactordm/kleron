import { describe, expect, it } from 'vitest'
import { createStreamState, parseOllamaNdjsonChunk, parseOpenAiCompatChunk } from '../stream'
import { buildChatBody } from '../request'

describe('parseOpenAiCompatChunk', () => {
  it('extracts text deltas from SSE data lines', () => {
    const state = createStreamState()
    const delta = parseOpenAiCompatChunk(
      'data: {"choices":[{"delta":{"content":"Hel"}}]}\n' +
        'data: {"choices":[{"delta":{"content":"lo"}}]}\n',
      state
    )
    expect(delta.textDelta).toBe('Hello')
    expect(delta.done).toBeUndefined()
  })

  it('buffers a partial line across chunks until newline-terminated', () => {
    const state = createStreamState()
    const first = parseOpenAiCompatChunk('data: {"choices":[{"delta":{"content":"par', state)
    expect(first.textDelta).toBeUndefined() // line not yet complete
    const second = parseOpenAiCompatChunk('tial"}}]}\n', state)
    expect(second.textDelta).toBe('partial')
  })

  it('captures usage and the [DONE] sentinel from the terminal chunk', () => {
    const state = createStreamState()
    const delta = parseOpenAiCompatChunk(
      'data: {"choices":[{"delta":{}}],"usage":{"prompt_tokens":12,"completion_tokens":5}}\n' +
        'data: [DONE]\n',
      state
    )
    expect(delta.usage).toEqual({ inputTokens: 12, outputTokens: 5 })
    expect(delta.done).toBe(true)
  })

  it('ignores blank lines and non-data SSE comments', () => {
    const state = createStreamState()
    const delta = parseOpenAiCompatChunk(
      '\n: keep-alive\ndata: {"choices":[{"delta":{"content":"x"}}]}\n',
      state
    )
    expect(delta.textDelta).toBe('x')
  })
})

describe('parseOllamaNdjsonChunk (native fallback)', () => {
  it('extracts message content and final usage', () => {
    const state = createStreamState()
    const a = parseOllamaNdjsonChunk('{"message":{"content":"hi"}}\n', state)
    expect(a.textDelta).toBe('hi')
    const b = parseOllamaNdjsonChunk(
      '{"message":{"content":""},"done":true,"prompt_eval_count":7,"eval_count":3}\n',
      state
    )
    expect(b.done).toBe(true)
    expect(b.usage).toEqual({ inputTokens: 7, outputTokens: 3 })
  })
})

describe('buildChatBody', () => {
  it('builds a streaming OpenAI-compat body with usage requested', () => {
    const body = buildChatBody({ model: 'llama3.2', messages: [{ role: 'user', content: 'hi' }] })
    expect(body).toMatchObject({
      model: 'llama3.2',
      stream: true,
      stream_options: { include_usage: true }
    })
    expect(body.tools).toBeUndefined() // no-tool single turn
  })

  it('includes tools[] only when the catalog is non-empty', () => {
    const body = buildChatBody({
      model: 'm',
      messages: [],
      tools: [{ type: 'function', function: { name: 'read_file' } }]
    })
    expect(body.tools).toHaveLength(1)
  })
})
