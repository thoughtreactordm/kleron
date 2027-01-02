import { afterEach, describe, expect, it, vi } from 'vitest'
import { runLoop, type LoopOutcome } from '../loop'
import { requestSegments } from '../requestSegments'
import { OllamaProvider } from '../providers/ollama'
import { OpenAiCompatProvider } from '../providers/openaiCompat'
import type { ChatMessage, ToolCall, ToolDefinition } from '../request'
import type { ProviderHttpError } from '../providerErrors'
import type { MarkerDirective } from '../../../../shared/adapters/markerGrammar'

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

  it('fails the turn when the provider reports an error mid-stream', async () => {
    stubFetchSequence([
      'data: {"choices":[{"delta":{"content":"par"}}]}\n' +
        'data: {"error":{"message":"Provider disconnected"},"choices":[{"delta":{},"finish_reason":"error"}]}\n'
    ])
    const text: string[] = []
    await expect(
      runLoop({
        provider,
        model: 'm',
        messages: [{ role: 'user', content: 'hi' }],
        tools: [],
        signal: new AbortController().signal,
        emit: { ...sink, text: (delta) => text.push(delta) },
        runTool: async () => ({ content: '', isError: false })
      })
    ).rejects.toThrow('Provider disconnected')
    expect(text).toEqual(['par'])
  })

  it('gives calls a provider numbered per response ids no earlier call has', async () => {
    // No ids on the wire (Ollama): each response numbers its calls from call_0.
    const noIdTurn =
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"type":"function","function":{"name":"bash","arguments":"{}"}}]}}]}\n' +
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n'
    stubFetchSequence([noIdTurn, noIdTurn, 'data: {"choices":[{"delta":{"content":"ok"}}]}\n'])
    const ids: string[] = []
    const messages: ChatMessage[] = [{ role: 'user', content: 'go' }]
    await runLoop({
      provider,
      model: 'm',
      messages,
      tools: [],
      signal: new AbortController().signal,
      emit: sink,
      runTool: async (call) => {
        ids.push(call.id)
        return { content: '', isError: false }
      }
    })
    expect(new Set(ids).size).toBe(2)
    expect(messages.filter((m) => m.role === 'tool').map((m) => m.tool_call_id)).toEqual(ids)
  })

  describe('owner steers', () => {
    const toolTurn =
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"read_file","arguments":"{}"}}]}}]}\n' +
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n'
    const textTurn = (t: string): string =>
      `data: {"choices":[{"delta":{"content":"${t}"}}]}\ndata: [DONE]\n`

    it('puts a steer that came in during a tool call before the next provider call', async () => {
      stubFetchSequence([toolTurn, textTurn('done')])
      const steers: string[] = []
      const messages: ChatMessage[] = [{ role: 'user', content: 'go' }]
      await runLoop({
        provider,
        model: 'm',
        messages,
        tools: [],
        signal: new AbortController().signal,
        emit: sink,
        runTool: async () => {
          steers.push('use b instead')
          return { content: 'a', isError: false }
        },
        takeSteer: () => steers.splice(0).join('\n\n') || undefined
      })
      expect(messages.map((m) => m.role)).toEqual([
        'user',
        'assistant',
        'tool',
        'user',
        'assistant'
      ])
      expect(messages[3].content).toBe('use b instead')
    })

    it('gives an answer that beat the steer another round in the same turn', async () => {
      stubFetchSequence([textTurn('first'), textTurn('second')])
      // The steer arrives while the first answer streams, after the loop's first look.
      let pending: string | undefined
      let sent = false
      const messages: ChatMessage[] = [{ role: 'user', content: 'go' }]
      await runLoop({
        provider,
        model: 'm',
        messages,
        tools: [],
        signal: new AbortController().signal,
        emit: {
          ...sink,
          text: () => {
            if (!sent) pending = 'and also c'
            sent = true
          }
        },
        runTool: async () => ({ content: '', isError: false }),
        takeSteer: () => {
          const s = pending
          pending = undefined
          return s
        }
      })
      expect(messages.map((m) => [m.role, m.content])).toEqual([
        ['user', 'go'],
        ['assistant', 'first'],
        ['user', 'and also c'],
        ['assistant', 'second']
      ])
    })
  })

  describe('tool-result images', () => {
    const shotTurn = (id: string): string =>
      `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"${id}","type":"function","function":{"name":"kleron_preview_screenshot","arguments":"{}"}}]}}]}\n` +
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n'
    const doneTurn = 'data: {"choices":[{"delta":{"content":"done"}}]}\ndata: [DONE]\n'
    const image = { base64: 'QUJD', mimeType: 'image/png' }
    const runShot = async (): Promise<{
      content: string
      isError: boolean
      images: (typeof image)[]
    }> => ({
      content: '{"url":"http://x"}',
      isError: false,
      images: [image]
    })

    it('feeds images to a vision model as a user turn after the tool replies', async () => {
      stubFetchSequence([shotTurn('c1'), doneTurn])
      const messages: ChatMessage[] = [{ role: 'user', content: 'check it' }]
      await runLoop({
        provider,
        model: 'm',
        messages,
        tools: [],
        signal: new AbortController().signal,
        emit: sink,
        runTool: runShot,
        visionInput: true
      })

      expect(messages.map((m) => m.role)).toEqual([
        'user',
        'assistant',
        'tool',
        'user',
        'assistant'
      ])
      expect(messages[2]).toEqual({
        role: 'tool',
        tool_call_id: 'c1',
        tool_name: 'kleron_preview_screenshot',
        content: '{"url":"http://x"}'
      })
      expect(messages[3]).toEqual({
        role: 'user',
        content: '[Image output from kleron_preview_screenshot]',
        images: [image]
      })
      // The wire body carries the image as an image_url part.
      const secondBody = JSON.parse(
        (vi.mocked(fetch).mock.calls[1][1] as RequestInit).body as string
      ) as { messages: { content: unknown }[] }
      expect(secondBody.messages[3].content).toEqual([
        { type: 'text', text: '[Image output from kleron_preview_screenshot]' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,QUJD' } }
      ])
    })

    it('drops images for a model without vision', async () => {
      stubFetchSequence([shotTurn('c1'), doneTurn])
      const messages: ChatMessage[] = [{ role: 'user', content: 'check it' }]
      await runLoop({
        provider,
        model: 'm',
        messages,
        tools: [],
        signal: new AbortController().signal,
        emit: sink,
        runTool: runShot
      })

      expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant'])
      expect(messages.some((m) => m.images)).toBe(false)
    })

    it('keeps only the latest capture in history', async () => {
      stubFetchSequence([shotTurn('c1'), shotTurn('c2'), doneTurn])
      const messages: ChatMessage[] = [{ role: 'user', content: 'check it' }]
      await runLoop({
        provider,
        model: 'm',
        messages,
        tools: [],
        signal: new AbortController().signal,
        emit: sink,
        runTool: runShot,
        visionInput: true
      })

      const imageTurns = messages.filter((m) => m.content.startsWith('[Image output from'))
      expect(imageTurns).toHaveLength(2)
      expect(imageTurns[0]).toEqual({
        role: 'user',
        content: '[Image output from kleron_preview_screenshot] (image omitted; superseded)'
      })
      expect(imageTurns[1].images).toEqual([image])
    })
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

  it('puts the tool limit note after the last tool call, not in the text before it', async () => {
    stubFetchSequence([
      content('Let me look.') +
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c","type":"function","function":{"name":"bash","arguments":"{}"}}]}}]}\n' +
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n'
    ])
    const segments = new Map<string | undefined, string>()
    await runLoop({
      provider,
      model: 'm',
      messages: [{ role: 'user', content: 'go' }],
      tools: [],
      signal: new AbortController().signal,
      emit: {
        ...requestSegments(
          (e) => segments.set(e.segmentId, (segments.get(e.segmentId) ?? '') + e.content),
          1
        ),
        usage: () => {}
      },
      runTool: async () => ({ content: 'ok', isError: false }),
      maxIterations: 1
    })
    expect([...segments.values()]).toEqual([
      'Let me look.',
      expect.stringContaining('1-iteration tool limit')
    ])
  })
})

/** SSE `content` delta line. */
function content(text: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n`
}

describe('runLoop — marker fallback path', () => {
  it('strips a directive from display, executes it, and injects the result', async () => {
    stubFetchSequence([
      content('Reading ⟦KLERON:read_file {"path":"a.txt"}⟧ now.') + 'data: [DONE]\n',
      content('All done.') + 'data: [DONE]\n'
    ])

    const seen: MarkerDirective[] = []
    let displayed = ''
    const messages: ChatMessage[] = [{ role: 'user', content: 'read a.txt' }]

    await runLoop({
      provider,
      model: 'm',
      messages,
      tools: [],
      signal: new AbortController().signal,
      emit: { text: (d) => (displayed += d), usage: () => {} },
      runTool: async () => ({ content: '', isError: false }),
      runMarkerDirective: async (d) => {
        seen.push(d)
        return { content: 'file body', isError: false }
      }
    })

    expect(seen).toHaveLength(1)
    expect(seen[0].verb).toBe('read_file')
    expect(seen[0].payload).toEqual({ path: 'a.txt' })
    expect(displayed).toBe('Reading  now.All done.') // directive stripped from view
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
    expect(messages[1].content).toContain('⟦KLERON:read_file') // raw markers kept in history
    expect(messages[2].content).toBe(
      '⟦KLERON:result {"verb":"read_file","payload":{"result":"file body","isError":false}}⟧'
    )
    expect(messages[3].content).toBe('All done.')
  })

  it('reassembles a directive split across stream deltas and runs it once', async () => {
    stubFetchSequence([
      content('Hi ⟦KLERON:bash {"comm') + content('and":"ls"}⟧') + 'data: [DONE]\n',
      content('ok') + 'data: [DONE]\n'
    ])
    const seen: MarkerDirective[] = []

    await runLoop({
      provider,
      model: 'm',
      messages: [{ role: 'user', content: 'list' }],
      tools: [],
      signal: new AbortController().signal,
      emit: sink,
      runTool: async () => ({ content: '', isError: false }),
      runMarkerDirective: async (d) => {
        seen.push(d)
        return { content: 'a\nb', isError: false }
      }
    })

    expect(seen).toHaveLength(1)
    expect(seen[0].verb).toBe('bash')
    expect(seen[0].payload).toEqual({ command: 'ls' })
  })

  it('returns without acting when a turn emits no directives', async () => {
    stubFetchSequence([content('Just a plain answer, no tools.') + 'data: [DONE]\n'])
    const runMarkerDirective = vi.fn(async () => ({ content: '', isError: false }))
    const messages: ChatMessage[] = [{ role: 'user', content: 'hi' }]

    await runLoop({
      provider,
      model: 'm',
      messages,
      tools: [],
      signal: new AbortController().signal,
      emit: sink,
      runTool: async () => ({ content: '', isError: false }),
      runMarkerDirective
    })

    expect(runMarkerDirective).not.toHaveBeenCalled()
    expect(messages).toHaveLength(2)
    expect(messages[1]).toEqual({ role: 'assistant', content: 'Just a plain answer, no tools.' })
  })

  it('feeds an isError result back to the model', async () => {
    stubFetchSequence([
      content('⟦KLERON:bash {"command":"nope"}⟧') + 'data: [DONE]\n',
      content('handled') + 'data: [DONE]\n'
    ])
    const messages: ChatMessage[] = [{ role: 'user', content: 'run' }]

    await runLoop({
      provider,
      model: 'm',
      messages,
      tools: [],
      signal: new AbortController().signal,
      emit: sink,
      runTool: async () => ({ content: '', isError: false }),
      runMarkerDirective: async () => ({ content: 'boom', isError: true })
    })

    expect(messages[2].content).toBe(
      '⟦KLERON:result {"verb":"bash","payload":{"result":"boom","isError":true}}⟧'
    )
  })

  it('falls back to native JSON tool-call detection when no markers are found', async () => {
    stubFetchSequence([
      content('{"name":"read_file","arguments":{"path":"a.txt"}}') + 'data: [DONE]\n',
      content('Got it.') + 'data: [DONE]\n'
    ])

    const seen: MarkerDirective[] = []
    const messages: ChatMessage[] = [{ role: 'user', content: 'read a.txt' }]

    await runLoop({
      provider,
      model: 'm',
      messages,
      tools: [],
      signal: new AbortController().signal,
      emit: sink,
      runTool: async () => ({ content: '', isError: false }),
      runMarkerDirective: async (d) => {
        seen.push(d)
        return { content: 'file body', isError: false }
      }
    })

    expect(seen).toHaveLength(1)
    expect(seen[0].verb).toBe('read_file')
    expect(seen[0].payload).toEqual({ path: 'a.txt' })
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
    expect(messages[3].content).toBe('Got it.')
  })
})

describe('runLoop tool-rejection reroute', () => {
  const TOOLS: ToolDefinition[] = [{ type: 'function', function: { name: 'read_file' } }]
  const REJECTION = '{"error":{"message":"Tool calling is not supported for model: x"}}'

  /** First call answers 405 (tool rejection); later calls stream `done`. */
  function stubRejectThenAnswer(): void {
    let i = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        if (i++ === 0) return new Response(REJECTION, { status: 405 })
        return new Response('data: {"choices":[{"delta":{"content":"done"}}]}\ndata: [DONE]\n', {
          status: 200
        })
      })
    )
  }

  class ReroutingProvider extends OpenAiCompatProvider {
    recovered: string[] = []
    constructor(private readonly canRecover: boolean) {
      super({ id: 'vercel-gateway', baseUrl: 'http://x' })
    }
    async recoverToolRejection(model: string, err: ProviderHttpError): Promise<boolean> {
      this.recovered.push(`${model}:${err.status}`)
      return this.canRecover
    }
  }

  const run = (p: OpenAiCompatProvider, messages: ChatMessage[]): Promise<LoopOutcome> =>
    runLoop({
      provider: p,
      model: 'm',
      messages,
      tools: TOOLS,
      signal: new AbortController().signal,
      emit: sink,
      runTool: async () => ({ content: 'ok', isError: false })
    })

  it('re-sends the request when the provider reroutes around the rejection', async () => {
    stubRejectThenAnswer()
    const p = new ReroutingProvider(true)
    const messages: ChatMessage[] = [{ role: 'user', content: 'hi' }]
    await run(p, messages)
    expect(p.recovered).toEqual(['m:405'])
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(messages.at(-1)).toMatchObject({ role: 'assistant', content: 'done' })
  })

  it('propagates the rejection when the provider cannot reroute', async () => {
    stubRejectThenAnswer()
    const p = new ReroutingProvider(false)
    await expect(run(p, [{ role: 'user', content: 'hi' }])).rejects.toThrow(/HTTP 405/)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('replays assistant thinking on tool-call turns and streams thinking deltas to emit.thinking', async () => {
    stubFetchSequence([
      '{"message":{"content":"","thinking":"step 1: ","tool_calls":[{"id":"call_abc","function":{"name":"read_file","arguments":{"path":"a.ts"}}}]}}\n' +
        '{"message":{"content":"","thinking":"read a.ts"},"done":true}\n',
      '{"message":{"content":"all done","thinking":"final check"},"done":true}\n'
    ])
    const ollama = new OllamaProvider('http://localhost:11434')
    const messages: ChatMessage[] = [{ role: 'user', content: 'check a.ts' }]
    const thinkingDeltas: string[] = []
    await runLoop({
      provider: ollama,
      model: 'gpt-oss:20b',
      messages,
      tools: [],
      signal: new AbortController().signal,
      emit: {
        text: () => {},
        thinking: (d) => thinkingDeltas.push(d),
        usage: () => {}
      },
      runTool: async () => ({ content: 'export const x = 1', isError: false })
    })
    expect(thinkingDeltas).toEqual(['step 1: read a.ts', 'final check'])
    expect(messages[1]).toMatchObject({
      role: 'assistant',
      content: '',
      thinking: 'step 1: read a.ts'
    })
    expect(messages[2]).toEqual({
      role: 'tool',
      tool_call_id: 'call_abc',
      tool_name: 'read_file',
      content: 'export const x = 1'
    })
    expect(messages[3]).toEqual({ role: 'assistant', content: 'all done' })
  })
})
