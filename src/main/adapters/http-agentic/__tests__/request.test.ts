import { describe, expect, it } from 'vitest'
import { buildChatBody, closeOpenToolCalls, flattenToolHistory, type ChatMessage } from '../request'

const base = { model: 'm', messages: [{ role: 'user' as const, content: 'hi' }] }

describe('buildChatBody', () => {
  it('always streams with usage and omits an empty tool catalog', () => {
    const body = buildChatBody(base)
    expect(body.stream).toBe(true)
    expect(body.stream_options).toEqual({ include_usage: true })
    expect('tools' in body).toBe(false)
    expect('temperature' in body).toBe(false)
  })

  it('sends temperature only when a finite number is provided', () => {
    expect(buildChatBody({ ...base, temperature: 0.3 }).temperature).toBe(0.3)
    expect(buildChatBody({ ...base, temperature: 0 }).temperature).toBe(0)
    // unset / non-finite must NOT override the provider/model default
    expect('temperature' in buildChatBody({ ...base, temperature: undefined })).toBe(false)
    expect('temperature' in buildChatBody({ ...base, temperature: NaN })).toBe(false)
  })
})

describe('buildChatBody images', () => {
  it('maps message images to image_url content parts and never sends the images field', () => {
    const body = buildChatBody({
      model: 'm',
      messages: [
        { role: 'user', content: 'hi' },
        { role: 'user', content: 'shot', images: [{ base64: 'QUJD', mimeType: 'image/png' }] }
      ]
    })
    const messages = body.messages as Record<string, unknown>[]
    expect(messages[0]).toEqual({ role: 'user', content: 'hi' })
    expect(messages[1]).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: 'shot' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,QUJD' } }
      ]
    })
    expect('images' in messages[1]).toBe(false)
  })
})

describe('flattenToolHistory', () => {
  it('rewrites tool exchanges as plain text and leaves other turns alone', () => {
    const messages: ChatMessage[] = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'read a' },
      {
        role: 'assistant',
        content: 'Reading.',
        tool_calls: [
          { id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a"}' } }
        ]
      },
      { role: 'tool', tool_call_id: 'c1', content: 'file body' },
      { role: 'assistant', content: 'Done.' }
    ]
    const ref = messages
    flattenToolHistory(messages)
    expect(messages).toBe(ref) // in place — the loop holds this array
    expect(messages).toEqual([
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'read a' },
      { role: 'assistant', content: 'Reading.\n[called read_file {"path":"a"}]' },
      { role: 'user', content: '[read_file result]\nfile body' },
      { role: 'assistant', content: 'Done.' }
    ])
  })
})

describe('closeOpenToolCalls', () => {
  const call = (id: string): ChatMessage['tool_calls'] => [
    { id, type: 'function', function: { name: 'run_shell', arguments: '{}' } }
  ]

  it('answers the calls an interrupted turn left open, and only those', () => {
    const messages: ChatMessage[] = [
      { role: 'user', content: 'go' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [...call('a')!, ...call('b')!]
      },
      { role: 'tool', tool_call_id: 'a', content: 'ok' }
    ]
    closeOpenToolCalls(messages)
    expect(messages.slice(2)).toEqual([
      { role: 'tool', tool_call_id: 'a', content: 'ok' },
      {
        role: 'tool',
        tool_call_id: 'b',
        tool_name: 'run_shell',
        content: 'Interrupted before it finished.'
      }
    ])
  })

  it('leaves a finished history alone', () => {
    const messages: ChatMessage[] = [
      { role: 'assistant', content: '', tool_calls: call('a') },
      { role: 'tool', tool_call_id: 'a', content: 'ok' },
      { role: 'assistant', content: 'done' }
    ]
    closeOpenToolCalls(messages)
    expect(messages).toHaveLength(3)
  })
})

describe('buildChatBody reasoning', () => {
  it('sends reasoning.effort only when set', () => {
    const messages = [{ role: 'user' as const, content: 'hi' }]
    expect(buildChatBody({ model: 'm', messages, reasoningEffort: 'high' }).reasoning).toEqual({
      effort: 'high'
    })
    expect(buildChatBody({ model: 'm', messages })).not.toHaveProperty('reasoning')
  })

  it('echoes reasoning_details on an assistant tool turn', () => {
    const details = [{ type: 'reasoning.text', text: 't', signature: 's', index: 0 }]
    const body = buildChatBody({
      model: 'm',
      messages: [
        {
          role: 'assistant',
          content: '',
          thinking: 't',
          reasoning_details: details,
          tool_calls: [{ id: 'c', type: 'function', function: { name: 'x', arguments: '{}' } }]
        }
      ]
    })
    const [msg] = body.messages as Record<string, unknown>[]
    expect(msg.reasoning_details).toEqual(details)
    expect(msg).not.toHaveProperty('thinking')
  })
})
