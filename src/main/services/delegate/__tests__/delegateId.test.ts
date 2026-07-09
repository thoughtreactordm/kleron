import { describe, expect, it } from 'vitest'
import { DelegateIdError, parseDelegateId } from '../delegateId'

describe('parseDelegateId', () => {
  it('splits on the first colon, preserving colons in the model id', () => {
    expect(parseDelegateId('ollama:qwen3:8b')).toEqual({ brand: 'ollama', model: 'qwen3:8b' })
    expect(parseDelegateId('claude:haiku')).toEqual({ brand: 'claude', model: 'haiku' })
  })

  it('trims surrounding whitespace', () => {
    expect(parseDelegateId('  ollama:llama3  ')).toEqual({ brand: 'ollama', model: 'llama3' })
  })

  it('rejects a missing colon as malformed', () => {
    expect(() => parseDelegateId('qwen3')).toThrow(DelegateIdError)
    try {
      parseDelegateId('qwen3')
    } catch (err) {
      expect((err as DelegateIdError).kind).toBe('malformed')
    }
  })

  it('rejects an unknown brand', () => {
    try {
      parseDelegateId('gpt:4o')
    } catch (err) {
      expect((err as DelegateIdError).kind).toBe('unknown-brand')
      expect((err as Error).message).toMatch(/ollama, claude/)
    }
  })

  it('rejects an empty model', () => {
    try {
      parseDelegateId('claude:')
    } catch (err) {
      expect((err as DelegateIdError).kind).toBe('empty-model')
    }
  })

  it('rejects a leading colon (empty brand) as malformed', () => {
    try {
      parseDelegateId(':haiku')
    } catch (err) {
      expect((err as DelegateIdError).kind).toBe('malformed')
    }
  })
})
