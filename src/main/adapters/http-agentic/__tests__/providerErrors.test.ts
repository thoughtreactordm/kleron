import { describe, expect, it } from 'vitest'
import { isToolRejection, ProviderHttpError } from '../providerErrors'

describe('isToolRejection', () => {
  it('matches the tool-rejection phrasings seen across upstreams', () => {
    const bodies = [
      '{"error":{"message":"Tool calling is not supported for model: meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8"}}',
      '{"error":"registry.ollama.ai/library/gemma:2b does not support tools"}',
      '{"error":{"message":"No endpoints found that support tool use."}}',
      '{"error":{"message":"tool_choice is not supported"}}'
    ]
    for (const body of bodies) {
      expect(isToolRejection(new ProviderHttpError(405, 'vercel-gateway', body))).toBe(true)
    }
  })

  it('ignores other 4xx errors, 5xx, and non-provider errors', () => {
    expect(isToolRejection(new ProviderHttpError(401, 'openrouter', 'Invalid API key'))).toBe(false)
    expect(
      isToolRejection(new ProviderHttpError(500, 'openrouter', 'Tool calling is not supported'))
    ).toBe(false)
    expect(isToolRejection(new Error('Tool calling is not supported'))).toBe(false)
  })

  it('keeps the full body on detail but a 500-char excerpt in the message', () => {
    const body = 'x'.repeat(2000)
    const err = new ProviderHttpError(405, 'vercel-gateway', body)
    expect(err.message).toBe(`HTTP 405 from vercel-gateway: ${'x'.repeat(500)}`)
    expect(err.detail).toHaveLength(2000)
  })
})
