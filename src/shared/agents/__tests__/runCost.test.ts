import { describe, expect, it } from 'vitest'
import {
  catalogIdCandidates,
  describeRates,
  estimateRunCost,
  matchRunPricing,
  type PricingCatalogs
} from '../runCost'

const GPT = { promptPerM: 2.5, completionPerM: 15, cacheReadPerM: 0.25 }
const SONNET = { promptPerM: 3, completionPerM: 15, cacheReadPerM: 0.3, cacheWritePerM: 3.75 }
const FLASH = { promptPerM: 0.3, completionPerM: 2.5 }

const catalogs: PricingCatalogs = [
  {
    brand: 'openrouter',
    models: [
      { id: 'openai/gpt-5.4', label: 'GPT-5.4', pricing: GPT },
      { id: 'anthropic/claude-sonnet-4.5', label: 'Sonnet', pricing: SONNET },
      { id: 'google/gemini-3.7-flash', label: 'Flash', pricing: FLASH },
      { id: 'meta/unpriced', label: 'No price' }
    ]
  },
  {
    brand: 'vercel-gateway',
    models: [
      {
        id: 'openai/gpt-5.4-mini',
        label: 'Mini',
        pricing: { promptPerM: 0.4, completionPerM: 1.6 }
      }
    ]
  }
]

describe('catalogIdCandidates', () => {
  it('qualifies bare CLI ids with their vendor', () => {
    expect(catalogIdCandidates('gpt-5.4')).toEqual(['openai/gpt-5.4'])
    expect(catalogIdCandidates('o4-mini')).toEqual(['openai/o4-mini'])
  })

  it('drops rate-neutral suffixes after the exact id', () => {
    expect(catalogIdCandidates('gemini-3.7-flash-high')).toEqual([
      'google/gemini-3.7-flash-high',
      'google/gemini-3.7-flash'
    ])
    expect(catalogIdCandidates('claude-sonnet-4-5-20250929[1m]')).toEqual([
      'anthropic/claude-sonnet-4-5-20250929[1m]',
      'anthropic/claude-sonnet-4-5',
      'anthropic/claude-sonnet-4.5'
    ])
  })

  it('keeps vendor-qualified ids as-is and gives nothing for unknown vendors', () => {
    expect(catalogIdCandidates('openai/gpt-5.4')).toEqual(['openai/gpt-5.4'])
    expect(catalogIdCandidates('composer-2')).toEqual([])
    expect(catalogIdCandidates('')).toEqual([])
  })
})

describe('matchRunPricing', () => {
  it('matches CLI models across catalogs in order', () => {
    expect(matchRunPricing({ source: 'codex', model: 'gpt-5.4' }, catalogs)).toEqual({
      catalogId: 'openai/gpt-5.4',
      pricing: GPT
    })
    expect(matchRunPricing({ source: 'cursor', model: 'gpt-5.4-mini' }, catalogs)?.catalogId).toBe(
      'openai/gpt-5.4-mini'
    )
    expect(
      matchRunPricing({ source: 'antigravity', model: 'gemini-3.7-flash-high' }, catalogs)
        ?.catalogId
    ).toBe('google/gemini-3.7-flash')
  })

  it('looks a catalog brand up only in its own catalog, by exact id', () => {
    expect(
      matchRunPricing({ source: 'openrouter', model: 'anthropic/claude-sonnet-4.5' }, catalogs)
    ).toEqual({ catalogId: 'anthropic/claude-sonnet-4.5', pricing: SONNET })
    expect(
      matchRunPricing({ source: 'openrouter', model: 'openai/gpt-5.4-mini' }, catalogs)
    ).toBeNull()
  })

  it('returns null with no confident match, an unpriced entry or an unpriced source', () => {
    expect(matchRunPricing({ source: 'cursor', model: 'composer-2' }, catalogs)).toBeNull()
    expect(matchRunPricing({ source: 'codex', model: 'gpt-9' }, catalogs)).toBeNull()
    expect(matchRunPricing({ source: 'openrouter', model: 'meta/unpriced' }, catalogs)).toBeNull()
    expect(matchRunPricing({ source: 'ollama', model: 'gpt-oss:20b' }, catalogs)).toBeNull()
    expect(matchRunPricing({ source: 'kiro', model: 'claude-sonnet-4.5' }, catalogs)).toBeNull()
  })
})

describe('estimateRunCost', () => {
  it('prices fresh input, output and cache reads at their own rates', () => {
    // Antigravity input excludes cache reads: 1M × 0.3 + 0.1M × 2.5.
    expect(
      estimateRunCost({ inputTokens: 1_000_000, outputTokens: 100_000 }, 'antigravity', FLASH)
    ).toBeCloseTo(0.55)
    expect(
      estimateRunCost(
        {
          inputTokens: 200_000,
          outputTokens: 10_000,
          cacheReadTokens: 1_000_000,
          cacheCreateTokens: 100_000
        },
        'claude',
        SONNET
      )
    ).toBeCloseTo(0.6 + 0.15 + 0.3 + 0.375)
  })

  it("takes Codex's cache reads out of its input before pricing", () => {
    // 1M input of which 800k cached: 200k × 2.5 + 800k × 0.25 + 50k × 15.
    expect(
      estimateRunCost(
        { inputTokens: 1_000_000, outputTokens: 50_000, cacheReadTokens: 800_000 },
        'codex',
        GPT
      )
    ).toBeCloseTo(0.5 + 0.2 + 0.75)
  })

  it('gives no estimate when cache tokens have no catalog rate', () => {
    expect(
      estimateRunCost(
        { inputTokens: 1000, outputTokens: 10, cacheReadTokens: 500 },
        'antigravity',
        FLASH
      )
    ).toBeUndefined()
    expect(
      estimateRunCost({ inputTokens: 1000, outputTokens: 10, cacheCreateTokens: 500 }, 'codex', GPT)
    ).toBeUndefined()
    // Zero cache tokens need no cache rate.
    expect(
      estimateRunCost(
        { inputTokens: 1000, outputTokens: 0, cacheReadTokens: 0 },
        'antigravity',
        FLASH
      )
    ).toBeCloseTo(0.0003)
  })

  it('gives no estimate without tokens or for an unpriced source', () => {
    expect(estimateRunCost({}, 'codex', GPT)).toBeUndefined()
    expect(estimateRunCost({ inputTokens: 10 }, undefined, GPT)).toBeUndefined()
    expect(estimateRunCost({ inputTokens: 10 }, 'kiro', GPT)).toBeUndefined()
  })
})

describe('describeRates', () => {
  it('lists the rates used per million tokens', () => {
    expect(
      describeRates({ catalogId: 'openai/gpt-5.4', pricing: { ...GPT, cacheReadPerM: 0.025 } })
    ).toBe('openai/gpt-5.4: $2.50 in · $15.00 out · $0.025 cache read per 1M')
  })
})
