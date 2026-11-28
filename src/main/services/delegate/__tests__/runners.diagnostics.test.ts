import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { OpenAiCompatProvider } from '../../../adapters/http-agentic/providers/openaiCompat'
import { runKraDelegate } from '../runners'

// What a KRA (Ollama, OpenRouter, ...) delegate run leaves in diagnostics.jsonl:
// main tees console output there, so these assert on the `[delegate-runner]`
// lines themselves.

const provider = new OpenAiCompatProvider({ id: 'ollama', baseUrl: 'http://x' })
const PREFIX = '[delegate-runner] '
const SECRET_PROMPT = 'PROMPT-BODY-must-not-be-logged'
const SECRET_FILE = 'FILE-BODY-must-not-be-logged'
const SECRET_REPLY = 'REPLY-BODY-must-not-be-logged'

type Line = Record<string, unknown>

const sse = (o: unknown): string => `data: ${JSON.stringify(o)}\n`

function toolTurn(name: string, args: Line, usage?: Line): string {
  const call = {
    index: 0,
    id: 'c1',
    type: 'function',
    function: { name, arguments: JSON.stringify(args) }
  }
  return (
    sse({ choices: [{ delta: { tool_calls: [call] } }] }) +
    sse({ choices: [{ delta: {}, finish_reason: 'tool_calls' }], ...(usage && { usage }) })
  )
}

function textTurn(content: string, usage: Line): string {
  return sse({ choices: [{ delta: { content } }] }) + sse({ usage }) + 'data: [DONE]\n'
}

/** A fetch that returns each queued SSE body once, in order. */
function stubFetchSequence(bodies: string[]): void {
  let i = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(bodies[i++] ?? '', { status: 200 }))
  )
}

describe('runKraDelegate diagnostics', () => {
  let log: MockInstance

  const raw = (): string[] =>
    log.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith(PREFIX))
  const lines = (): Line[] => raw().map((l) => JSON.parse(l.slice(PREFIX.length)) as Line)
  const event = (name: string): Line[] => lines().filter((l) => l.event === name)

  beforeEach(() => {
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('logs start, each tool call and the end of a successful run', async () => {
    stubFetchSequence([
      toolTurn('read_file', { path: 'a.md' }, { prompt_tokens: 10, completion_tokens: 5 }),
      textTurn(SECRET_REPLY, { prompt_tokens: 20, completion_tokens: 8 })
    ])

    const result = await runKraDelegate({
      provider,
      model: 'gpt-oss:20b',
      jobId: 'dlg-k3f9-1',
      prompt: SECRET_PROMPT,
      tools: [],
      preload: [{ label: 'notes.md', content: SECRET_FILE }],
      numCtx: 16384,
      think: 'low',
      maxIterations: 6,
      runTool: async () => ({ content: SECRET_FILE, isError: false })
    })

    expect(result.success).toBe(true)
    expect(lines().map((l) => l.event)).toEqual(['start', 'tool', 'end'])
    for (const l of lines()) {
      expect(l).toMatchObject({ brand: 'ollama', model: 'gpt-oss:20b', jobId: 'dlg-k3f9-1' })
      expect(typeof l.ms).toBe('number')
    }
    expect(event('start')[0]).toMatchObject({
      numCtx: 16384,
      think: 'low',
      maxIterations: 6,
      preloadDocs: 1,
      preloadBytes: SECRET_FILE.length,
      promptChars: SECRET_PROMPT.length,
      toolless: false,
      writable: false
    })
    expect(event('start')[0].timeoutMs).toBeGreaterThan(0)
    expect(event('start')[0].idleTimeoutMs).toBeGreaterThanOrEqual(0)
    expect(event('tool')[0]).toMatchObject({ name: 'read_file', target: 'a.md' })
    expect(event('end')[0]).toMatchObject({
      ok: true,
      stop: 'answered',
      iterations: 2,
      toolCalls: 1,
      toolErrors: 0,
      inputTokens: 30,
      outputTokens: 13,
      cachedInputTokens: 0,
      writtenFiles: [],
      textChars: SECRET_REPLY.length
    })
    expect(event('end')[0]).not.toHaveProperty('error')
  })

  it('never logs the prompt, a preloaded or read file, or the reply', async () => {
    stubFetchSequence([
      toolTurn('read_file', { path: 'a.md' }),
      textTurn(SECRET_REPLY, { prompt_tokens: 1, completion_tokens: 1 })
    ])

    await runKraDelegate({
      provider,
      model: 'm',
      prompt: SECRET_PROMPT,
      tools: [],
      preload: [{ label: 'notes.md', content: SECRET_FILE }],
      runTool: async () => ({ content: SECRET_FILE, isError: false })
    })

    const all = raw().join('\n')
    expect(all).not.toContain(SECRET_PROMPT)
    expect(all).not.toContain(SECRET_FILE)
    expect(all).not.toContain(SECRET_REPLY)
  })

  it('counts a failed tool call', async () => {
    stubFetchSequence([
      toolTurn('read_file', { path: 'missing.md' }),
      textTurn('done', { prompt_tokens: 1, completion_tokens: 1 })
    ])

    await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'p',
      tools: [],
      runTool: async () => ({ content: 'no such file', isError: true })
    })

    expect(event('end')[0]).toMatchObject({ ok: true, toolCalls: 1, toolErrors: 1 })
  })

  it('logs a timed-out run as a failed end', async () => {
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

    await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'hang',
      tools: [],
      runTool: async () => ({ content: '', isError: false }),
      timeoutMs: 20
    })

    const end = event('end')[0]
    expect(end).toMatchObject({ ok: false, stop: 'timeout', toolCalls: 0 })
    expect(String(end.error)).toMatch(/timed out/)
  })

  it('logs a run stopped at the iteration cap', async () => {
    stubFetchSequence(Array(5).fill(toolTurn('grep', {})))

    await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'p',
      tools: [],
      maxIterations: 2,
      runTool: async () => ({ content: 'x', isError: false })
    })

    expect(event('tool')).toHaveLength(2)
    expect(event('end')[0]).toMatchObject({
      ok: false,
      stop: 'iteration-limit',
      iterations: 2,
      toolCalls: 2
    })
  })

  it('caps a long upstream error in the log', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('E'.repeat(4000), { status: 500 }))
    )

    const result = await runKraDelegate({
      provider,
      model: 'm',
      prompt: 'p',
      tools: [],
      runTool: async () => ({ content: '', isError: false })
    })

    const end = event('end')[0]
    expect(result.success).toBe(false)
    expect(end).toMatchObject({ ok: false, stop: 'error' })
    expect(String(end.error).length).toBeGreaterThan(0)
    expect(String(end.error).length).toBeLessThanOrEqual(500)
  })
})
