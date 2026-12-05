import { describe, expect, it } from 'vitest'
import { OllamaProvider } from '../providers/ollama'
import type { ChatMessage } from '../request'

const provider = new OllamaProvider('http://localhost:11434/')

describe('OllamaProvider', () => {
  it('sends message images as native raw base64', () => {
    const body = provider.buildBody({
      model: 'llava',
      messages: [
        { role: 'user', content: 'shot', images: [{ base64: 'QUJD', mimeType: 'image/png' }] }
      ]
    }) as { messages: Record<string, unknown>[] }
    expect(body.messages[0]).toEqual({ role: 'user', content: 'shot', images: ['QUJD'] })
  })

  it('targets the native /api/chat endpoint, keyless', () => {
    expect(provider.chatPath).toBe('/api/chat')
    expect(provider.baseUrl()).toBe('http://localhost:11434') // trailing slash trimmed
    expect(provider.authHeaders()).toEqual({})
  })

  it('puts temperature + num_ctx inside native options (not top-level)', () => {
    const body = provider.buildBody({
      model: 'm',
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0.3,
      numCtx: 8192
    }) as Record<string, unknown>
    expect(body.options).toEqual({ temperature: 0.3, num_ctx: 8192 })
    expect(body.temperature).toBeUndefined()
    expect(body.stream).toBe(true)
  })

  it('omits options entirely when no knobs are set', () => {
    const body = provider.buildBody({
      model: 'm',
      messages: [{ role: 'user', content: 'hi' }]
    }) as Record<string, unknown>
    expect('options' in body).toBe(false)
  })

  it('remaps replayed assistant tool_calls to the native shape (object args, no id/type)', () => {
    const messages: ChatMessage[] = [
      { role: 'user', content: 'make a card' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            id: 'call_0',
            type: 'function',
            function: { name: 'kleron_kanban_create_card', arguments: '{"title":"Test"}' }
          }
        ]
      },
      { role: 'tool', tool_call_id: 'call_0', content: '{"taskId":"abc"}' }
    ]
    const body = provider.buildBody({ model: 'm', messages }) as {
      messages: Array<Record<string, unknown>>
    }
    const assistant = body.messages[1] as {
      tool_calls: Array<{
        id?: string
        type?: string
        function: { name: string; arguments: unknown }
      }>
    }
    expect(assistant.tool_calls[0]).toEqual({
      function: { name: 'kleron_kanban_create_card', arguments: { title: 'Test' } }
    })
    // tool result message keeps role + content, drops tool_call_id
    expect(body.messages[2]).toEqual({ role: 'tool', content: '{"taskId":"abc"}' })
  })

  it('includes tool_name on role: tool messages when present', () => {
    const messages: ChatMessage[] = [
      { role: 'tool', tool_name: 'read_file', content: 'file content' }
    ]
    const body = provider.buildBody({ model: 'm', messages }) as {
      messages: Array<Record<string, unknown>>
    }
    const toolMessage = body.messages[0]
    expect(toolMessage).toEqual({ role: 'tool', tool_name: 'read_file', content: 'file content' })
  })

  it('replays thinking on role: assistant messages after lastUserIdx and omits stale thinking before lastUserIdx', () => {
    const messages: ChatMessage[] = [
      { role: 'user', content: 'turn 1' },
      {
        role: 'assistant',
        content: '',
        thinking: 'stale thinking from turn 1',
        tool_calls: [{ id: '1', type: 'function', function: { name: 'foo', arguments: '{}' } }]
      },
      { role: 'tool', tool_call_id: '1', tool_name: 'foo', content: '{}' },
      { role: 'assistant', content: 'turn 1 answer' },
      { role: 'user', content: 'turn 2' },
      {
        role: 'assistant',
        content: '',
        thinking: 'active thinking from turn 2',
        tool_calls: [{ id: '2', type: 'function', function: { name: 'bar', arguments: '{}' } }]
      },
      { role: 'tool', tool_call_id: '2', tool_name: 'bar', content: '{}' }
    ]
    const body = provider.buildBody({ model: 'm', messages }) as {
      messages: Array<Record<string, unknown>>
    }
    expect(body.messages[1]).not.toHaveProperty('thinking')
    expect(body.messages[5]).toHaveProperty('thinking', 'active thinking from turn 2')
  })

  it('places think and keepAlive at top level of request body', () => {
    const body = provider.buildBody({
      model: 'm',
      messages: [{ role: 'user', content: 'hi' }],
      think: 'high',
      keepAlive: '30m'
    }) as Record<string, unknown>
    expect(body).toHaveProperty('think', 'high')
    expect(body).toHaveProperty('keep_alive', '30m')
    expect('options' in body).toBe(false)
  })

  it('sends a numeric keepAlive as a number and leaves keep_alive off when unset', () => {
    const build = (keepAlive?: string | number): Record<string, unknown> =>
      provider.buildBody({
        model: 'm',
        messages: [{ role: 'user', content: 'hi' }],
        keepAlive
      }) as Record<string, unknown>
    expect(build(0)).toHaveProperty('keep_alive', 0)
    expect(build(-1)).toHaveProperty('keep_alive', -1)
    expect(build()).not.toHaveProperty('keep_alive')
  })

  it('applies a resolved runtime: options, top-level think and keep_alive', () => {
    const body = provider.buildBody({
      model: 'qwen3.6:27b',
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0.3,
      numCtx: 8192,
      think: true,
      ollamaRuntime: {
        numCtx: 16384,
        numGpu: 66,
        numPredict: 6000,
        think: false,
        keepAlive: '30m'
      }
    }) as Record<string, unknown>
    expect(body.options).toEqual({ num_ctx: 16384, num_gpu: 66, num_predict: 6000 })
    expect(body.think).toBe(false)
    expect(body.keep_alive).toBe('30m')
  })

  it('keeps the loose knobs when no runtime is supplied', () => {
    const body = provider.buildBody({
      model: 'm',
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0.3,
      numCtx: 8192
    }) as Record<string, unknown>
    expect(body.options).toEqual({ temperature: 0.3, num_ctx: 8192 })
    expect('think' in body).toBe(false)
  })
})
