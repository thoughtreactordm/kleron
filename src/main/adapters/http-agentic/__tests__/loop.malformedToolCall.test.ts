import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const diag = vi.hoisted(() => ({ records: [] as Array<{ level: string; tag: string }> }))
vi.mock('../../../diagnostics/record', () => ({
  recordDiagnostic: (r: { level: string; tag: string }) => {
    diag.records.push(r)
    return true
  }
}))

import { runLoop, type LoopOutcome, type TurnEmitter } from '../loop'
import { OpenAiCompatProvider } from '../providers/openaiCompat'
import { OllamaProvider } from '../providers/ollama'
import { requestSegments } from '../requestSegments'
import type { StreamEvent } from '../../../../shared/streamEvents'
import { malformedToolCallError, ProviderHttpError, ProviderStreamError } from '../providerErrors'
import type { ChatMessage, ToolDefinition } from '../request'

// The server could not parse the tool call the model emitted.

const provider = new OpenAiCompatProvider({ id: 'ollama', baseUrl: 'http://x' })
const PARSE_ERROR = "error parsing tool call: invalid character 'x' in string escape code"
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

const QWEN_ERROR = 'XML syntax error on line 6: element <parameter> closed by </function>'

/** An Ollama reply that streams `lines` and then ends. */
const ollamaReply =
  (...lines: object[]) =>
  (): Response =>
    new Response(lines.map((l) => `${JSON.stringify(l)}\n`).join(''), { status: 200 })
const failsMidReply = (error: string): (() => Response) =>
  ollamaReply(
    { message: { thinking: 'first thought' } },
    { message: { content: 'first text' } },
    { error }
  )
const ollamaAnswer = ollamaReply(
  { message: { thinking: 'second thought' } },
  { message: { content: 'done' } },
  { done: true, done_reason: 'stop' }
)

function runOllama(emit: TurnEmitter, tools: ToolDefinition[] = []): Promise<LoopOutcome> {
  return runLoop({
    provider: new OllamaProvider('http://x'),
    model: 'qwen4:35b',
    messages: [{ role: 'user', content: 'edit the file' }],
    tools,
    signal: new AbortController().signal,
    emit,
    runTool: async () => ({ content: '', isError: false })
  })
}

describe('runLoop: malformed tool call after the reply started', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([PARSE_ERROR, QWEN_ERROR])('retries once and quotes the server: %s', async (error) => {
    const bodies = stubResponses([failsMidReply(error), ollamaAnswer])

    const outcome = await runOllama({ text: () => {}, usage: () => {} })

    expect(outcome.stop).toBe('answered')
    expect(bodies).toHaveLength(2)
    expect(JSON.parse(bodies[1]).messages.at(-1).content).toContain(error)
  })

  it('takes back what the failed attempt showed in the chat', async () => {
    stubResponses([failsMidReply(QWEN_ERROR), ollamaAnswer])
    const parts = new Map<string, string>()
    const onEvent = (e: Omit<StreamEvent, 'agentId' | 'timestamp'>): void => {
      const key = `${e.type} ${e.segmentId}`
      parts.set(key, (e.replaceSegment ? '' : (parts.get(key) ?? '')) + e.content)
    }

    await runOllama({ ...requestSegments(onEvent, 1), usage: () => {} })

    expect([...parts.values()].filter(Boolean)).toEqual(['second thought', 'done'])
  })

  it('does not retry another error, and stops after a second one', async () => {
    const other = stubResponses([failsMidReply('out of memory'), ollamaAnswer])
    await expect(runOllama({ text: () => {}, usage: () => {} })).rejects.toThrow('out of memory')
    expect(other).toHaveLength(1)

    const twice = stubResponses([failsMidReply(QWEN_ERROR), failsMidReply(QWEN_ERROR)])
    await expect(runOllama({ text: () => {}, usage: () => {} })).rejects.toThrow(
      /malformed tool call twice in a row/
    )
    expect(twice).toHaveLength(2)
  })
})

describe('runLoop: tool call cut off by the output limit', () => {
  afterEach(() => vi.unstubAllGlobals())

  const cutOff = ollamaReply(
    { message: { content: '<tool_call>\n<function=write_file>\n<parameter=content>\nhalf a fi' } },
    { done: true, done_reason: 'length', prompt_eval_count: 10, eval_count: 5 }
  )
  const TOOL = {
    type: 'function' as const,
    function: { name: 'write_file', description: '', parameters: {} }
  }

  it('asks for a smaller call instead of passing the raw call off as the answer', async () => {
    const bodies = stubResponses([cutOff, ollamaAnswer])
    const outputTokens: Array<number | undefined> = []

    const outcome = await runOllama(
      { text: () => {}, usage: (u) => outputTokens.push(u.outputTokens) },
      [TOOL]
    )

    expect(outcome.stop).toBe('answered')
    expect(JSON.parse(bodies[1]).messages.at(-1).content).toMatch(/cut off.*smaller/s)
    expect(outputTokens).toContain(5)
  })

  it('fails when the second attempt is cut off too', async () => {
    const bodies = stubResponses([cutOff, cutOff])
    await expect(runOllama({ text: () => {}, usage: () => {} }, [TOOL])).rejects.toThrow(
      /middle of a tool call twice in a row/
    )
    expect(bodies).toHaveLength(2)
  })

  it('asks for a smaller call when the JSON arguments stop short', async () => {
    const error = `error parsing tool call: raw='{"path":"${'a'.repeat(400)}', err=unexpected end of JSON input`
    const bodies = stubResponses([failsMidReply(error), ollamaAnswer])
    await runOllama({ text: () => {}, usage: () => {} }, [TOOL])
    expect(JSON.parse(bodies[1]).messages.at(-1).content).toMatch(/cut off.*smaller/s)
  })

  it('leaves a reply alone that was cut off outside a tool call, or only mentions one', async () => {
    const reply = (content: string, reason: string): (() => Response) =>
      ollamaReply({ message: { content } }, { done: true, done_reason: reason })
    for (const kept of [
      reply('a long answer that sto', 'length'),
      reply('<tool_call>x</tool_call> and then some', 'length'),
      reply('Qwen opens a call with <tool_call>', 'stop')
    ]) {
      const bodies = stubResponses([kept])
      await runOllama({ text: () => {}, usage: () => {} }, [TOOL])
      expect(bodies).toHaveLength(1)
    }
  })
})

describe('malformedToolCallError', () => {
  it('reads only a 500 or a mid-reply error that names the parse failure', () => {
    const http = (status: number, detail: string): string | undefined =>
      malformedToolCallError(new ProviderHttpError(status, 'ollama', detail))
    expect(http(500, PARSE_ERROR)).toBe(PARSE_ERROR)
    expect(http(500, JSON.stringify({ error: QWEN_ERROR }))).toBe(QWEN_ERROR)
    expect(http(500, `error parsing tool call: raw='${'x'.repeat(900)}', err=bad escape`)).toBe(
      'error parsing tool call: bad escape'
    )
    expect(http(500, 'out of memory')).toBeUndefined()
    expect(http(400, PARSE_ERROR)).toBeUndefined()
    expect(malformedToolCallError(new ProviderStreamError('ollama', QWEN_ERROR))).toBe(QWEN_ERROR)
    expect(malformedToolCallError(new Error(PARSE_ERROR))).toBeUndefined()
  })
})
