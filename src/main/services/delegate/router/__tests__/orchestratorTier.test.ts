import { describe, expect, it } from 'vitest'
import { knownModelTier } from '../orchestratorTier'

describe('knownModelTier', () => {
  it('classifies GPT-6 flagship models as strong', () => {
    expect(knownModelTier('openai:gpt-6-astra')).toBe('strong')
    expect(knownModelTier('openai:gpt-6-astra-pro')).toBe('strong')
    expect(knownModelTier('openai:gpt-6.1-sol')).toBe('strong')
    expect(knownModelTier('openai:gpt-6-sol')).toBe('strong')
    expect(knownModelTier('openai:gpt-6.3-astra')).toBe('strong')
    expect(knownModelTier('openai:gpt-6.2-sol')).toBe('strong')
  })

  it('classifies cost-sensitive luna models as cheap rather than strong', () => {
    expect(knownModelTier('openai:gpt-5.6-luna')).toBe('cheap')
    expect(knownModelTier('gpt-5.6-luna')).toBe('cheap')
    expect(knownModelTier('openai:gpt-6-luna')).toBe('cheap')
  })

  it('classifies mid-tier terra models as standard', () => {
    expect(knownModelTier('openai:gpt-6.1-terra')).toBe('standard')
    expect(knownModelTier('gpt-5.6-terra')).toBe('standard')
  })

  it('keeps existing model families in their expected tiers', () => {
    expect(knownModelTier('claude:haiku')).toBe('cheap')
    expect(knownModelTier('openai:gpt-5.4-mini')).toBe('cheap')
    expect(knownModelTier('claude:sonnet')).toBe('standard')
    expect(knownModelTier('claude:opus')).toBe('strong')
    expect(knownModelTier('openai:gpt-5.6-sol')).toBe('strong')
  })
})
