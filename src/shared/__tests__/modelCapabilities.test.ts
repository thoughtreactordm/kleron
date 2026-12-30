import { describe, expect, it } from 'vitest'
import { contextWindowFor } from '../modelCapabilities'

describe('contextWindowFor', () => {
  it.each([
    'claude-opus-5-6',
    'claude-opus-4-8',
    'claude-opus-4-7',
    'claude-sonnet-5',
    'us.anthropic.claude-sonnet-5-6-v1:0',
    'claude-haiku-5-5-20261001',
    'claude-fable-5-2',
    'opus',
    'haiku'
  ])('knows that %s has a 1M window', (model) => {
    expect(contextWindowFor('claude', model)).toBe(1_000_000)
  })

  it('leaves the Claude models with a 200k default out', () => {
    expect(contextWindowFor('claude', 'claude-opus-4-6')).toBeUndefined()
    expect(contextWindowFor('claude', 'claude-sonnet-4-6')).toBeUndefined()
  })

  it('knows the Kimi models that its documentation lists, and no others', () => {
    expect(contextWindowFor('kimi', 'kimi-k3.1-pro')).toBe(1_048_576)
    expect(contextWindowFor('kimi', 'kimi-k2.7-code')).toBe(262_144)
    expect(contextWindowFor('kimi', 'kimi-k2-0711-preview')).toBeUndefined()
    expect(contextWindowFor('openrouter', 'moonshotai/kimi-k3')).toBeUndefined()
  })

  it('reads the OpenAI windows from their own table', () => {
    expect(contextWindowFor('openai', 'gpt-5.4-mini')).toBe(400_000)
  })
})
