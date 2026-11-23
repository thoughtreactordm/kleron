import { afterEach, describe, expect, it, vi } from 'vitest'
import { runLoop, type LoopOutcome } from '../loop'
import { OpenAiCompatProvider } from '../providers/openaiCompat'
import type { ChatMessage } from '../request'

// WS2-25: a loop that hits its tool-round limit may get one tool-less turn to
// answer from the work it has done.

const provider = new OpenAiCompatProvider({ id: 'ollama', baseUrl: 'http://x' })

const sse = (o: unknown): string => `data: ${JSON.stringify(o)}
`
const TOOL_TURN =
  sse({
    choices: [
      {
        delta: {
          tool_calls: [
            { index: 0, id: 'c1', type: 'function', function: { name: 'grep', arguments: '{}' } }
          ]
        }
      }
    ]
  }) + sse({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })
const SUMMARY_TURN = sse({ choices: [{ delta: { content: 'what I found so far' } }] })

/** A fetch that plays `turns` in order and records each request body. */
function stubTurns(turns: string[]): Array<Record<string, unknown>> {
  const bodies: Array<Record<string, unknown>> = []
  let i = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>)
      return new Response(turns[Math.min(i++, turns.length - 1)], { status: 200 })
    })
  )
  return bodies
}

function run(messages: ChatMessage[], wrapUpAtLimit?: boolean): Promise<LoopOutcome> {
  return runLoop({
    provider,
    model: 'm',
    messages,
    tools: [{ type: 'function', function: { name: 'grep', description: '', parameters: {} } }],
    signal: new AbortController().signal,
    emit: { text: () => {}, usage: () => {} },
    runTool: async () => ({ content: 'match', isError: false }),
    maxIterations: 2,
    ...(wrapUpAtLimit && { wrapUpAtLimit })
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('runLoop: wrap-up turn at the tool-round limit', () => {
  it('asks for an answer without tools and returns it', async () => {
    const bodies = stubTurns([TOOL_TURN, TOOL_TURN, SUMMARY_TURN])
    const messages: ChatMessage[] = [{ role: 'user', content: 'find it' }]

    const outcome = await run(messages, true)

    expect(outcome).toEqual({ stop: 'iteration-limit', maxIterations: 2, wrappedUp: true })
    expect(bodies).toHaveLength(3)
    expect((bodies[2].tools as unknown[] | undefined) ?? []).toHaveLength(0)
    expect(JSON.stringify(bodies[2].messages)).toContain('tool-call limit')
    expect(messages[messages.length - 1]).toMatchObject({
      role: 'assistant',
      content: 'what I found so far'
    })
  })

  it('stops plainly when the wrap-up turn says nothing', async () => {
    stubTurns([TOOL_TURN])

    const outcome = await run([{ role: 'user', content: 'find it' }], true)

    expect(outcome).toEqual({ stop: 'iteration-limit', maxIterations: 2 })
  })

  it('makes no extra call unless asked to wrap up', async () => {
    const bodies = stubTurns([TOOL_TURN])

    const outcome = await run([{ role: 'user', content: 'find it' }])

    expect(outcome).toEqual({ stop: 'iteration-limit', maxIterations: 2 })
    expect(bodies).toHaveLength(2)
  })
})
