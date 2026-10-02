import { describe, it, expect } from 'vitest'
import type { AgentBrand } from '../adapters/types'
import {
  AGENT_BRAND_LABELS,
  AGENT_BRAND_ICONS,
  agentBrandLabel,
  agentBrandIcon
} from '../agentBrands'

// Every AgentBrand the adapter registry knows about, kept independent of
// AGENT_BRAND_LABELS itself so a brand silently missing from the map (the
// exact regression this module exists to prevent — antigravity/"Google" was
// missing from three of five picker implementations) fails loudly here
// instead of only in whichever picker happens to render it.
const ALL_BRANDS: readonly AgentBrand[] = [
  'claude',
  'cursor',
  'ollama',
  'openai',
  'openrouter',
  'vercel-gateway',
  'kimi',
  'antigravity',
  'kiro'
]

describe('AGENT_BRAND_LABELS / AGENT_BRAND_ICONS', () => {
  it('has a label and icon for every known agent brand', () => {
    for (const brand of ALL_BRANDS) {
      expect(AGENT_BRAND_LABELS[brand]).toBeTruthy()
      expect(AGENT_BRAND_ICONS[brand]).toBeTruthy()
    }
  })

  it('labels antigravity as "Google" — the brand a user recognizes, not the internal key', () => {
    expect(AGENT_BRAND_LABELS.antigravity).toBe('Google')
  })
})

describe('agentBrandLabel', () => {
  it('resolves a known brand to its display label', () => {
    expect(agentBrandLabel('antigravity')).toBe('Google')
    expect(agentBrandLabel('claude')).toBe('Claude')
  })

  it('falls back to the raw key for an unmapped brand (e.g. "other")', () => {
    expect(agentBrandLabel('other')).toBe('other')
    expect(agentBrandLabel('some-future-brand')).toBe('some-future-brand')
  })
})

describe('agentBrandIcon', () => {
  it('resolves a known brand to its icon', () => {
    expect(agentBrandIcon('antigravity')).toBe('simple-icons:google')
  })

  it('is undefined for an unmapped brand, so callers can fall back to their own default', () => {
    expect(agentBrandIcon('other')).toBeUndefined()
  })
})
