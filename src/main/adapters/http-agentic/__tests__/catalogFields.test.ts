import { describe, expect, it } from 'vitest'
import { parseOllamaContextLength } from '../providers/catalogFields'

describe('parseOllamaContextLength', () => {
  it('reads the architecture-prefixed context_length from /api/show model_info', () => {
    const show = {
      capabilities: ['completion', 'tools'],
      model_info: {
        'general.architecture': 'qwen3',
        'qwen3.block_count': 36,
        'qwen3.context_length': 40960,
        'qwen3.embedding_length': 4096
      }
    }
    expect(parseOllamaContextLength(show)).toBe(40960)
    expect(parseOllamaContextLength({ model_info: { 'llama.context_length': 131072 } })).toBe(
      131072
    )
  })

  it('is undefined when model_info or the key is missing', () => {
    expect(parseOllamaContextLength({ capabilities: ['completion'] })).toBeUndefined()
    expect(
      parseOllamaContextLength({ model_info: { 'general.architecture': 'x' } })
    ).toBeUndefined()
    expect(parseOllamaContextLength({ model_info: { 'x.context_length': 0 } })).toBeUndefined()
    expect(parseOllamaContextLength(null)).toBeUndefined()
  })
})
