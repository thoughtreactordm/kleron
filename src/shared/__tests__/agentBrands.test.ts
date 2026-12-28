import { describe, it, expect } from 'vitest'
import type { AgentBrand } from '../adapters/types'
import {
  AGENT_BRAND_COLORS,
  AGENT_BRAND_LABELS,
  AGENT_BRAND_ICONS,
  agentBrandColor,
  agentBrandLabel,
  agentBrandIcon,
  inferAgentBrandFromModel
} from '../agentBrands'

// Kept independent of AGENT_BRAND_LABELS so a brand silently missing from the map fails here, not
// only in whichever picker renders it. antigravity/"Google" was missing from three of five picker
// implementations.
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
  it('has a label, icon, and palette color for every known agent brand', () => {
    for (const brand of ALL_BRANDS) {
      expect(AGENT_BRAND_LABELS[brand]).toBeTruthy()
      expect(AGENT_BRAND_ICONS[brand]).toBeTruthy()
      expect(AGENT_BRAND_COLORS[brand]).toBeTruthy()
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
    expect(agentBrandColor('other')).toBeUndefined()
  })
})

describe('inferAgentBrandFromModel', () => {
  it.each([
    ['ollama:gemma4:latest', 'ollama'],
    ['claude:haiku', 'claude'],
    ['codex:gpt-5.4-mini', 'openai'],
    ['antigravity:gemini-4-neon-high', 'antigravity'],
    ['openrouter:anthropic/claude-sonnet-4', 'openrouter'],
    ['cursor:composer-2', 'cursor'],
    ['claude-opus-5-6', 'claude'],
    ['opus', 'claude'],
    ['gpt-5.4', 'openai'],
    ['gemini-4-carbon-low', 'antigravity'],
    ['gemma4:latest', 'ollama'],
    ['qwen3:8b', 'ollama'],
    ['unknown-model', undefined],
    ['', undefined]
  ])('%s → %s', (model, expected) => {
    expect(inferAgentBrandFromModel(model)).toBe(expected)
  })
})
