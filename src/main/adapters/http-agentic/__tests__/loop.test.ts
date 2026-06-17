import { afterEach, describe, expect, it, vi } from 'vitest'
import { runLoop } from '../loop'
import { OpenAiCompatProvider } from '../providers/openaiCompat'
import type { ChatMessage, ToolCall } from '../request'

/** A fetch that returns each queued SSE body once, in order. */
function stubFetchSequence(bodies: string[]): void {
  let i = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      const body = bodies[i++] ?? ''
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(body))
          controller.close()
        }
      })
      return new Response(stream, { status: 200 })
    })
  )
}

const provider = new OpenAiCompatProvider({ id: 'ollama', baseUrl: 'http://x' })
const sink = { text: () => {}, usage: () => {} }

afterEach(() => vi.unstubAllGlobals())

describe('runLoop', () => {
  it('dispatches a tool call, feeds the result back, and re-calls until text', async () => {
    stubFetchSequence([
      // Turn 1: request a tool.
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\":\\"a\\"}"}}]}}]}\n' +
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n',
      // Turn 2: final text answer.
      'data: {"choices":[{"delta":{"content":"done"}}]}\ndata: [DONE]\n'
    ])

    const messages: ChatMessage[] = [{ role: 'user', content: 'hi' }]
    const called: ToolCall[] = []
    await runLoop({
      provider,
      model: 'm',
      messages,
      tools: [],
      signal: new AbortController().signal,
      emit: sink,
      runTool: async (call) => {
        called.push(call)
        return { content: 'file body', isError: false }
      }
    })

    expect(called).toHaveLength(1)
    expect(called[0].function.name).toBe('read_file')
    // history: user, assistant(tool_calls), tool result, assistant(final text)
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant'])
    expect(messages[2]).toMatchObject({ tool_call_id: 'c1', content: 'file body' })
    expect(messages[3]).toMatchObject({ role: 'assistant', content: 'done' })
  })

  it('stops at the max-iterations guard instead of looping forever', async () => {
    // Every call requests a tool → would loop forever without the guard.
    const toolTurn =
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c","type":"function","function":{"name":"bash","arguments":"{}"}}]}}]}\n' +
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n'
    stubFetchSequence(Array(10).fill(toolTurn))

    const messages: ChatMessage[] = [{ role: 'user', content: 'go' }]
    await runLoop({
      provider,
      model: 'm',
      messages,
      tools: [],
      signal: new AbortController().signal,
      emit: sink,
      runTool: async () => ({ content: 'ok', isError: false }),
      maxIterations: 3
    })

    const toolCalls = messages.filter((m) => m.role === 'tool')
    expect(toolCalls).toHaveLength(3) // exactly the guard count, then stop
    expect(messages[messages.length - 1].content).toContain('3-iteration tool limit')
  })
})
