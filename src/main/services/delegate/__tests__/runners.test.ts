import { afterEach, describe, expect, it, vi } from 'vitest'
import { OpenAiCompatProvider } from '../../../adapters/http-agentic/providers/openaiCompat'
import type { ToolCall } from '../../../adapters/http-agentic/request'
import type { SubagentStep } from '../../../../shared/streamEvents'

// `runners.ts` pulls in the Antigravity runner's `applyAntigravityServerConfig`
// helper, which (like `AntigravitySession`) reads the real `settingsService`
// singleton -- constructing it touches `app.getPath()`, which has no stub in
// this electron-free vitest run. None of the
// KRA-runner tests below exercise the Antigravity path, so the whole helper
// module is stubbed out rather than pulling SettingsService's mock in here too.
vi.mock('../../../adapters/antigravity/serverConfig', () => ({
  applyAntigravityServerConfig: vi.fn()
}))

import { delegateSystemPrompt, formatPreload, resolveTimeoutMs, runKraDelegate } from '../runners'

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
const noTools: ToolCall[] = []

afterEach(() => vi.unstubAllGlobals())

describe('runKraDelegate', () => {
  it('runs a read tool, returns the final answer, and sums token usage', async () => {
    stubFetchSequence([
      // Turn 1: request read_file + usage.
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\":\\"a\\"}"}}]}}]}\n' +
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":10,"completion_tokens":5}}\n',
      // Turn 2: final text + usage.
      'data: {"choices":[{"delta":{"content":"the digest"}}]}\n' +
        'data: {"usage":{"prompt_tokens":20,"completion_tokens":8}}\ndata: [DONE]\n'
    ])

    const called: ToolCall[] = []
    const result = await runKraDelegate({
      provider,
      model: 'qwen3:8b',
      prompt: 'summarize a',
      tools: [],
      runTool: async (call) => {
        called.push(call)
        return { content: 'file body', isError: false }
      }
    })

    expect(result.success).toBe(true)
    expect(result.text).toBe('the digest')
    expect(result.model).toBe('qwen3:8b')
    expect(result.inputTokens).toBe(30)
    expect(result.outputTokens).toBe(13)
    expect(result.costUsd).toBeUndefined() // Ollama: tokens only, no synthetic $
    expect(called).toHaveLength(1)
    expect(called[0].function.name).toBe('read_file')
  })

  it('fails cleanly with a timeout when the provider hangs', async () => {
    // fetch that only settles when the run's own abort signal fires.
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError'))
            )
          })
      )
    )

    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'hang',
      tools: [],
      runTool: async () => ({ content: '', isError: false }),
      timeoutMs: 20
    })

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/timed out/)
    expect(result.text).toBe('')
  })

  it('stops at the iteration cap and reports the limit marker as its text', async () => {
    const toolTurn =
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c","type":"function","function":{"name":"grep","arguments":"{}"}}]}}]}\n' +
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n'
    stubFetchSequence(Array(10).fill(toolTurn))

    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'loop',
      tools: [],
      runTool: async () => ({ content: 'ok', isError: false }),
      maxIterations: 2
    })

    expect(result.success).toBe(true)
    expect(result.text).toMatch(/2-iteration tool limit/)
  })

  it('fails cleanly when the external signal is already aborted', async () => {
    stubFetchSequence(['data: {"choices":[{"delta":{"content":"hi"}}]}\ndata: [DONE]\n'])
    const controller = new AbortController()
    controller.abort()

    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'x',
      tools: [],
      runTool: async () => ({ content: '', isError: false }),
      signal: controller.signal
    })

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/cancelled/i)
  })

  it('ignores the tool calls array when the model needs no tools', async () => {
    stubFetchSequence(['data: {"choices":[{"delta":{"content":"direct answer"}}]}\ndata: [DONE]\n'])
    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'x',
      tools: [],
      runTool: async () => {
        throw new Error('should not run any tool')
      }
    })
    expect(result.success).toBe(true)
    expect(result.text).toBe('direct answer')
    expect(noTools).toHaveLength(0)
  })
})

describe('delegateSystemPrompt', () => {
  it('tells the delegate it may write inside the project, and never claims read-only', () => {
    const prompt = delegateSystemPrompt(false)
    expect(prompt).toMatch(/read, create and edit files/)
    expect(prompt).not.toMatch(/read-only/)
    expect(prompt).toMatch(/cannot run shell commands/)
  })

  it('grants shell commands when allowBash is on', () => {
    expect(delegateSystemPrompt(true)).toMatch(/may run shell commands/)
  })
})

describe('formatPreload', () => {
  it('returns empty string for no docs', () => {
    expect(formatPreload(undefined)).toBe('')
    expect(formatPreload([])).toBe('')
  })

  it('labels each doc and wraps them in a reference block', () => {
    const out = formatPreload([{ label: 'a.ts', content: 'const x = 1' }])
    expect(out).toContain('--- a.ts ---')
    expect(out).toContain('const x = 1')
    expect(out.startsWith('Reference material')).toBe(true)
    expect(out.endsWith('\n\n')).toBe(true)
  })

  it('truncates once the byte budget is exhausted', () => {
    const out = formatPreload([{ label: 'big', content: 'x'.repeat(1000) }], 100)
    expect(out).toContain('…(truncated)')
    expect(out.length).toBeLessThan(300)
  })

  it('drops later docs when the budget is already spent', () => {
    const out = formatPreload(
      [
        { label: 'first', content: 'x'.repeat(90) },
        { label: 'second', content: 'y'.repeat(90) }
      ],
      100
    )
    expect(out).toContain('first')
    expect(out).not.toContain('second')
  })
})

describe('resolveTimeoutMs', () => {
  it('defaults when unset or non-positive', () => {
    expect(resolveTimeoutMs()).toBe(120_000)
    expect(resolveTimeoutMs(0)).toBe(120_000)
    expect(resolveTimeoutMs(-5)).toBe(120_000)
    expect(resolveTimeoutMs(Number.NaN)).toBe(120_000)
  })

  it('passes through a valid value and clamps to the cap', () => {
    expect(resolveTimeoutMs(30_000)).toBe(30_000)
    expect(resolveTimeoutMs(999_999_999)).toBe(600_000)
  })
})

// ---------------------------------------------------------------------------
// `onStep` — a delegate's own activity, forwarded as the same `SubagentStep`
// shape Claude-native and Antigravity children emit, so its card fills the
// Activity section through the existing store/components rather than a second
// pipeline. See `DelegateJobService.run()` for the emit side.
// ---------------------------------------------------------------------------

describe('runKraDelegate — onStep activity forwarding', () => {
  /** Text, then a tool call, then the final answer. */
  function textThenToolThenAnswer(): void {
    stubFetchSequence([
      'data: {"choices":[{"delta":{"content":"Let me "}}]}\n' +
        'data: {"choices":[{"delta":{"content":"check the file."}}]}\n' +
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\":\\"a.ts\\"}"}}]}}]}\n' +
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n',
      'data: {"choices":[{"delta":{"content":"the digest"}}]}\ndata: [DONE]\n'
    ])
  }

  it('emits coalesced text, then a paired tool-use/tool-result', async () => {
    textThenToolThenAnswer()
    const steps: SubagentStep[] = []

    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'p',
      tools: [],
      runTool: async () => ({ content: 'file body', isError: false }),
      onStep: (s) => steps.push(s)
    })

    expect(result.success).toBe(true)
    expect(steps.map((s) => s.kind)).toEqual(['text', 'tool-use', 'tool-result'])

    // Per-token deltas coalesce into ONE logical step, not one step per token.
    expect(steps[0].text).toBe('Let me check the file.')

    expect(steps[1]).toMatchObject({
      kind: 'tool-use',
      toolName: 'read_file',
      callId: 'c1',
      toolInput: { path: 'a.ts' }
    })
    // Same callId on both halves, so the renderer joins them into one card.
    expect(steps[2]).toMatchObject({ kind: 'tool-result', callId: 'c1', text: 'file body' })
    expect(steps.every((s) => typeof s.timestamp === 'number')).toBe(true)
  })

  // The final prose is the run's `text`, which the card renders under "Result".
  // Emitting it as a step too would print the delegate's answer twice.
  it('never emits the final answer as an activity step', async () => {
    textThenToolThenAnswer()
    const steps: SubagentStep[] = []

    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'p',
      tools: [],
      runTool: async () => ({ content: 'file body', isError: false }),
      onStep: (s) => steps.push(s)
    })

    expect(result.text).toBe('the digest')
    expect(steps.some((s) => s.kind === 'text' && s.text === 'the digest')).toBe(false)
  })

  it('emits nothing for an answer-only run that used no tools', async () => {
    stubFetchSequence([
      'data: {"choices":[{"delta":{"content":"just an answer"}}]}\ndata: [DONE]\n'
    ])
    const steps: SubagentStep[] = []

    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'p',
      tools: [],
      runTool: async () => ({ content: '', isError: false }),
      onStep: (s) => steps.push(s)
    })

    expect(result.text).toBe('just an answer')
    expect(steps).toEqual([])
  })

  it('marks a failing tool result as an error', async () => {
    stubFetchSequence([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"bash","arguments":"{}"}}]}}]}\n' +
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n',
      'data: {"choices":[{"delta":{"content":"done"}}]}\ndata: [DONE]\n'
    ])
    const steps: SubagentStep[] = []

    await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'p',
      tools: [],
      runTool: async () => ({ content: 'refused', isError: true }),
      onStep: (s) => steps.push(s)
    })

    expect(steps.find((s) => s.kind === 'tool-result')).toMatchObject({
      isError: true,
      text: 'refused'
    })
  })

  it('omits toolInput rather than dropping the step when arguments are unparseable', async () => {
    stubFetchSequence([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"grep","arguments":"{not json"}}]}}]}\n' +
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n',
      'data: {"choices":[{"delta":{"content":"done"}}]}\ndata: [DONE]\n'
    ])
    const steps: SubagentStep[] = []

    await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'p',
      tools: [],
      runTool: async () => ({ content: 'ok', isError: false }),
      onStep: (s) => steps.push(s)
    })

    const use = steps.find((s) => s.kind === 'tool-use')
    expect(use).toMatchObject({ toolName: 'grep', callId: 'c1' })
    expect(use?.toolInput).toBeUndefined()
  })

  it('caps a large tool result so one noisy call cannot bloat the step history', async () => {
    stubFetchSequence([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"read_file","arguments":"{}"}}]}}]}\n' +
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n',
      'data: {"choices":[{"delta":{"content":"done"}}]}\ndata: [DONE]\n'
    ])
    const steps: SubagentStep[] = []

    await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'p',
      tools: [],
      runTool: async () => ({ content: 'x'.repeat(5000), isError: false }),
      onStep: (s) => steps.push(s)
    })

    expect(steps.find((s) => s.kind === 'tool-result')?.text).toHaveLength(2000)
  })

  it('runs identically when no onStep is supplied', async () => {
    textThenToolThenAnswer()
    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'p',
      tools: [],
      runTool: async () => ({ content: 'file body', isError: false })
    })
    expect(result.success).toBe(true)
    expect(result.text).toBe('the digest')
  })
})
