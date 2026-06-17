import { describe, expect, it } from 'vitest'
import { buildChatBody } from '../request'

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
