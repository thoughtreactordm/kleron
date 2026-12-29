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

  it('reports an error sent inside the stream', () => {
    const parse = (line: string): string | undefined =>
      parseOpenAiCompatChunk(`data: ${line}\n`, createStreamState()).error
    expect(
      parse(
        '{"error":{"code":502,"message":"Provider disconnected"},"choices":[{"delta":{"content":""},"finish_reason":"error"}]}'
      )
    ).toBe('Provider disconnected')
    expect(parse('{"choices":[{"delta":{},"finish_reason":"error"}]}')).toBeTruthy()
    expect(parse('{"error":null,"choices":[{"delta":{"content":"x"}}]}')).toBeUndefined()
  })
})

describe('parseOpenAiCompatChunk — tool_calls', () => {
  it('accumulates streamed argument fragments and assembles on finish_reason', () => {
    const state = createStreamState()
    parseOpenAiCompatChunk(
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"read_file","arguments":""}}]}}]}\n',
      state
    )
    parseOpenAiCompatChunk(
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"pa"}}]}}]}\n',
      state
    )
    const last = parseOpenAiCompatChunk(
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"th\\":\\"x.ts\\"}"}}]}}]}\n' +
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n',
      state
    )
    expect(last.toolCalls).toEqual([
      {
        id: 'call_1',
        type: 'function',
        function: { name: 'read_file', arguments: '{"path":"x.ts"}' }
      }
    ])
    expect(state.toolCallParts.size).toBe(0) // drained
  })

  it('assembles on [DONE] when no finish_reason chunk arrives', () => {
    const state = createStreamState()
    const delta = parseOpenAiCompatChunk(
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c","type":"function","function":{"name":"bash","arguments":"{}"}}]}}]}\n' +
        'data: [DONE]\n',
      state
    )
    expect(delta.toolCalls).toEqual([
      { id: 'c', type: 'function', function: { name: 'bash', arguments: '{}' } }
    ])
    expect(delta.done).toBe(true)
  })
})

describe('parseOllamaNdjsonChunk (native fallback)', () => {
  it('reports an error sent inside the stream', () => {
    const delta = parseOllamaNdjsonChunk('{"error":"model runner stopped"}\n', createStreamState())
    expect(delta.error).toBe('model runner stopped')
  })

  it('normalizes native object-valued tool_calls to the OpenAI string shape', () => {
    const state = createStreamState()
    const delta = parseOllamaNdjsonChunk(
      '{"message":{"content":"","tool_calls":[{"function":{"name":"list_dir","arguments":{"path":"src"}}}]}}\n',
      state
    )
    expect(delta.toolCalls).toEqual([
      {
        id: 'call_0',
        type: 'function',
        function: { name: 'list_dir', arguments: '{"path":"src"}' }
      }
    ])
  })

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

  it('keeps thinking-model reasoning separate from the answer text', () => {
    const state = createStreamState()
    const delta = parseOllamaNdjsonChunk(
      '{"message":{"content":"","thinking":"17*23 is "}}\n' +
        '{"message":{"content":"","thinking":"391."}}\n' +
        '{"message":{"content":"391"}}\n',
      state
    )
    expect(delta.thinkingDelta).toBe('17*23 is 391.')
    expect(delta.textDelta).toBe('391')
  })

  it('keeps a native tool-call id and falls back to call_<index>', () => {
    const withId = parseOllamaNdjsonChunk(
      '{"message":{"content":"","tool_calls":[{"id":"call_abc","function":{"name":"read_file","arguments":{"path":"a.ts"}}}]}}\n',
      createStreamState()
    )
    expect(withId.toolCalls?.[0].id).toBe('call_abc')
    const withoutId = parseOllamaNdjsonChunk(
      '{"message":{"content":"","tool_calls":[{"function":{"name":"read_file","arguments":{}}}]}}\n',
      createStreamState()
    )
    expect(withoutId.toolCalls?.[0].id).toBe('call_0')
  })

  it('reports cached prompt tokens from the final chunk', () => {
    const delta = parseOllamaNdjsonChunk(
      '{"message":{"content":""},"done":true,"prompt_eval_count":860,"eval_count":38,"prompt_eval_cached_count":843}\n',
      createStreamState()
    )
    expect(delta.usage).toEqual({ inputTokens: 860, outputTokens: 38, cachedInputTokens: 843 })
  })

  it('reads timing and done_reason from the terminal Ollama chunk', () => {
    const delta = parseOllamaNdjsonChunk(
      '{"message":{"content":""},"done":true,"done_reason":"length","prompt_eval_count":236,' +
        '"eval_count":6000,"eval_duration":121600000000,"prompt_eval_duration":96882000,' +
        '"load_duration":5996700,"total_duration":121800000000}\n',
      createStreamState()
    )
    expect(delta.usage?.doneReason).toBe('length')
    expect(delta.usage?.timing?.evalMs).toBeCloseTo(121600)
    expect(delta.usage?.outputTokens).toBe(6000)
  })

  it('leaves timing off when the terminal chunk reports none', () => {
    const delta = parseOllamaNdjsonChunk(
      '{"message":{"content":"ok"},"done":true}\n',
      createStreamState()
    )
    expect(delta.usage?.timing).toBeUndefined()
    expect(delta.usage?.doneReason).toBeUndefined()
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

describe('parseOpenAiCompatChunk — gateway reasoning', () => {
  const sse = (delta: unknown): string => `data: ${JSON.stringify({ choices: [{ delta }] })}\n`

  it('streams delta.reasoning as thinking, never as text', () => {
    const state = createStreamState()
    const out = parseOpenAiCompatChunk(
      sse({ reasoning: 'Let me ' }) + sse({ reasoning: 'think' }),
      state
    )
    expect(out.thinkingDelta).toBe('Let me think')
    expect(out.textDelta).toBeUndefined()
  })

  it('merges reasoning_details fragments by index, last signature winning', () => {
    const state = createStreamState()
    parseOpenAiCompatChunk(
      sse({ reasoning_details: [{ type: 'reasoning.text', text: 'Step ', index: 0 }] }) +
        sse({ reasoning_details: [{ type: 'reasoning.text', text: 'one', index: 0 }] }) +
        sse({
          reasoning_details: [
            { type: 'reasoning.text', signature: 'sig', index: 0 },
            { type: 'reasoning.encrypted', data: 'xyz', index: 1 }
          ]
        }),
      state
    )
    expect(state.reasoningDetails).toEqual([
      { type: 'reasoning.text', text: 'Step one', signature: 'sig', index: 0 },
      { type: 'reasoning.encrypted', data: 'xyz', index: 1 }
    ])
  })
})
