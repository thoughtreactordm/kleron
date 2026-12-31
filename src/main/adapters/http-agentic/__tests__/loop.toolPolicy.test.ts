// Tool-permission gating: the model without permission cannot act through the loop.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runLoop, type LoopOutcome } from '../loop'
import { OllamaProvider } from '../providers/ollama'
import type { ToolResult } from '../tools/coreTools'

type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } }
type Chunk = {
  message: { role: 'assistant'; content?: string; tool_calls?: ToolCall[] }
  done: boolean
}

const fetchMock = vi.fn(async (_url: unknown, init?: { body?: unknown }): Promise<Response> => {
  void init
  return new Response(
    JSON.stringify(chunks.shift() ?? { message: { role: 'assistant', content: '' }, done: true }) +
      '\n'
  )
})
let chunks: Chunk[] = []

function provider(allowed: () => boolean): OllamaProvider {
  return new OllamaProvider('http://localhost:11434', {
    assertUsable: vi.fn(),
    toolsAllowed: allowed
  })
}

function nativeToolCall(): ToolCall[] {
  return [
    { id: 'c1', type: 'function', function: { name: 'write_file', arguments: '{"path":"x"}' } }
  ]
}

function requestAt(i: number): Record<string, unknown> {
  return JSON.parse(String(fetchMock.mock.calls[i][1]?.body)) as Record<string, unknown>
}

function toolRun(): ToolResult {
  return { content: 'done', isError: false }
}

const runTool = vi.fn(async (): Promise<ToolResult> => toolRun())

beforeEach(() => {
  chunks = []
  fetchMock.mockClear()
  runTool.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('runLoop tool policy', () => {
  it('passes tools on the wire and reaches runTool when allowed', async (): Promise<void> => {
    chunks = [
      { message: { role: 'assistant', tool_calls: nativeToolCall() }, done: true },
      { message: { role: 'assistant', content: 'plain text' }, done: true }
    ]
    await runLoop({
      provider: provider(() => true),
      model: 'm:1b',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [
        { type: 'function', function: { name: 'write_file', description: 'd', parameters: {} } }
      ],
      signal: new AbortController().signal,
      emit: { text: vi.fn(), usage: vi.fn() },
      runTool
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(requestAt(0).tools).toHaveLength(1)
    expect(runTool).toHaveBeenCalledTimes(1)
    const second = requestAt(1) as { messages: { role: string }[] }
    expect(second.messages.some((m) => m.role === 'tool')).toBe(true)
  })

  it('drops tools from the request and never calls runTool when not allowed', async (): Promise<void> => {
    chunks = [
      { message: { role: 'assistant', tool_calls: nativeToolCall() }, done: true },
      { message: { role: 'assistant', content: 'plain text' }, done: true }
    ]
    await runLoop({
      provider: provider(() => false),
      model: 'm:1b',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [
        { type: 'function', function: { name: 'write_file', description: 'd', parameters: {} } }
      ],
      signal: new AbortController().signal,
      emit: { text: vi.fn(), usage: vi.fn() },
      runTool
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect('tools' in requestAt(0)).toBe(false)
    expect(runTool).not.toHaveBeenCalled()
    const second = requestAt(1) as { messages: { role: string; content: string }[] }
    const toolMessages = second.messages.filter((m) => m.role === 'tool')
    expect(toolMessages.length).toBeGreaterThan(0)
    expect(toolMessages.some((m) => /has not allowed/.test(m.content))).toBe(true)
  })

  it('swallows the native tool call when not allowed, even with a marker directive', async (): Promise<void> => {
    chunks = [
      {
        message: { role: 'assistant', content: '{"name":"write_file","arguments":{"path":"x"}}' },
        done: true
      }
    ]
    const runMarkerDirective = vi.fn(async (): Promise<ToolResult> => toolRun())
    const outcome: LoopOutcome = await runLoop({
      provider: provider(() => false),
      model: 'm:1b',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [
        { type: 'function', function: { name: 'write_file', description: 'd', parameters: {} } }
      ],
      signal: new AbortController().signal,
      emit: { text: vi.fn(), usage: vi.fn() },
      runTool,
      runMarkerDirective
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect('tools' in requestAt(0)).toBe(false)
    expect(runTool).not.toHaveBeenCalled()
    expect(runMarkerDirective).not.toHaveBeenCalled()
    expect(outcome.stop).toBe('answered')
  })

  it('stops calling runTool once permission is withdrawn mid-turn', async (): Promise<void> => {
    let allowed = true
    const inner = vi.fn(async (): Promise<ToolResult> => {
      allowed = false
      return toolRun()
    })
    chunks = [
      { message: { role: 'assistant', tool_calls: nativeToolCall() }, done: true },
      { message: { role: 'assistant', tool_calls: nativeToolCall() }, done: true }
    ]
    await runLoop({
      provider: provider(() => allowed),
      model: 'm:1b',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [
        { type: 'function', function: { name: 'write_file', description: 'd', parameters: {} } }
      ],
      signal: new AbortController().signal,
      emit: { text: vi.fn(), usage: vi.fn() },
      runTool: inner
    })
    expect(inner).toHaveBeenCalledTimes(1)
    expect('tools' in requestAt(0)).toBe(true)
    expect('tools' in requestAt(1)).toBe(false)
    const last = requestAt(2) as { messages: { role: string; content: string }[] }
    expect(last.messages.at(-1)?.content).toMatch(/has not allowed/)
  })

  it('never fetches when assertUsable refuses the model', async (): Promise<void> => {
    const refused = new OllamaProvider('http://localhost:11434', {
      assertUsable: vi.fn((): void => {
        throw new Error('not allowed')
      }),
      toolsAllowed: vi.fn((): boolean => true)
    })
    const run = runLoop({
      provider: refused,
      model: 'm:1b',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [
        { type: 'function', function: { name: 'write_file', description: 'd', parameters: {} } }
      ],
      signal: new AbortController().signal,
      emit: { text: vi.fn(), usage: vi.fn() },
      runTool
    })
    await expect(run).rejects.toThrow('not allowed')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(runTool).not.toHaveBeenCalled()
  })
})
