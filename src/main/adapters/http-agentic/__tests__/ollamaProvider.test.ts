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
})
