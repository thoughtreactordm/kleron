import { describe, expect, it } from 'vitest'
import { knownModelTier } from '../orchestratorTier'

describe('knownModelTier', () => {
  it('classifies GPT-6 flagship models as strong', () => {
    expect(knownModelTier('openai:gpt-6-astra')).toBe('strong')
    expect(knownModelTier('openai:gpt-6-astra-pro')).toBe('strong')
    expect(knownModelTier('openai:gpt-6.1-sol')).toBe('strong')
    expect(knownModelTier('openai:gpt-6-sol')).toBe('strong')
  })

  it('classifies cost-sensitive gpt-5.6-luna as cheap rather than strong', () => {
    expect(knownModelTier('openai:gpt-5.6-luna')).toBe('cheap')
    expect(knownModelTier('gpt-5.6-luna')).toBe('cheap')
  })

  it('keeps existing model families in their expected tiers', () => {
    expect(knownModelTier('claude:haiku')).toBe('cheap')
    expect(knownModelTier('openai:gpt-5.4-mini')).toBe('cheap')
    expect(knownModelTier('claude:sonnet')).toBe('standard')
    expect(knownModelTier('claude:opus')).toBe('strong')
    expect(knownModelTier('openai:gpt-5.6-sol')).toBe('strong')
  })
})
