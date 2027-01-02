import { describe, expect, it } from 'vitest'
import type { CatalogModelInfo } from '../../../../../shared/httpAgentic'
import { SUGGEST_PER_TIER, suggestLadder } from '../suggestLadder'
import { validateLadder } from '../ladder'

const priced = (
  id: string,
  promptPerM: number,
  completionPerM: number,
  extra: Partial<CatalogModelInfo> = {}
): CatalogModelInfo => ({
  id,
  label: id,
  tools: true,
  pricing: { promptPerM, completionPerM },
  ...extra
})

const OLLAMA: CatalogModelInfo[] = [
  { id: 'llava:13b', label: 'llava', tools: false, contextLength: 4096 },
  { id: 'qwen3:8b', label: 'qwen3', tools: true, contextLength: 32_768 }
]

const OPENROUTER: CatalogModelInfo[] = [
  priced('anthropic/claude-opus-5.5', 5, 25),
  priced('anthropic/claude-sonnet-5', 3, 15),
  priced('google/gemini-3.8-flash', 0.3, 2.5),
  priced('deepseek/deepseek-v4-pro', 0.5, 2),
  priced('qwen/qwen3-coder', 1, 8),
  priced('mystery/big-model', 10, 40),
  priced('meta-llama/llama-no-tools', 0.1, 0.2, { tools: false }),
  { id: 'free/unpriced', label: 'free', tools: true },
  priced('not/featured', 0.01, 0.02)
]
const OPENROUTER_FEATURED = [
  'anthropic/claude-opus-5.5',
  'anthropic/claude-sonnet-5',
  'google/gemini-3.8-flash',
  'deepseek/deepseek-v4-pro',
  'qwen/qwen3-coder',
  'mystery/big-model',
  'meta-llama/llama-no-tools',
  'free/unpriced',
  'gone/from-catalog'
]

const VERCEL: CatalogModelInfo[] = [
  priced('anthropic/claude-sonnet-5', 3, 15),
  priced('openai/gpt-5.3-codex', 1.25, 10),
  priced('alibaba/qwen3-coder', 0.9, 4)
]
const VERCEL_FEATURED = ['anthropic/claude-sonnet-5', 'openai/gpt-5.3-codex', 'alibaba/qwen3-coder']

describe('suggestLadder', () => {
  it('no keys, no Claude CLI: installed Ollama only, tool-capable first', () => {
    expect(suggestLadder({ ollama: OLLAMA, catalogs: [], claudeCli: false })).toEqual({
      local: ['ollama:qwen3:8b', 'ollama:llava:13b'],
      cheap: [],
      standard: [],
      strong: []
    })
  })

  it('nothing installed at all → an empty ladder', () => {
    expect(suggestLadder({ ollama: [], catalogs: [], claudeCli: false })).toEqual({
      local: [],
      cheap: [],
      standard: [],
      strong: []
    })
  })

  it('OpenRouter only: featured, tool-capable, priced models by family then price', () => {
    const ladder = suggestLadder({
      ollama: [],
      catalogs: [{ brand: 'openrouter', models: OPENROUTER, featured: OPENROUTER_FEATURED }],
      claudeCli: false
    })
    expect(ladder).toEqual({
      local: [],
      // flash by family; deepseek by price (≤ $5/M completion); cheapest first.
      cheap: ['openrouter:deepseek/deepseek-v4-pro', 'openrouter:google/gemini-3.8-flash'],
      // sonnet by family, coder by price ($8/M).
      standard: ['openrouter:qwen/qwen3-coder', 'openrouter:anthropic/claude-sonnet-5'],
      // opus by family, the unknown $40/M model by price.
      strong: ['openrouter:anthropic/claude-opus-5.5', 'openrouter:mystery/big-model']
    })
    const all = Object.values(ladder).flat()
    expect(all).not.toContain('openrouter:meta-llama/llama-no-tools')
    expect(all).not.toContain('openrouter:free/unpriced')
    expect(all).not.toContain('openrouter:not/featured')
  })

  it('full roster: priced HTTP models lead ahead of Claude CLI, deduplicating across gateways', () => {
    const ladder = suggestLadder({
      ollama: OLLAMA,
      catalogs: [
        { brand: 'openrouter', models: OPENROUTER, featured: OPENROUTER_FEATURED },
        { brand: 'vercel-gateway', models: VERCEL, featured: VERCEL_FEATURED }
      ],
      claudeCli: true
    })
    // Priced HTTP models lead each cloud tier; Claude CLI is included without forcing index 0.
    expect(ladder.cheap[0]).toBe('openrouter:deepseek/deepseek-v4-pro')
    expect(ladder.cheap).toContain('claude:haiku')
    expect(ladder.standard[0]).toBe('openrouter:qwen/qwen3-coder')
    expect(ladder.standard).toContain('claude:sonnet')
    expect(ladder.strong[0]).toBe('vercel-gateway:openai/gpt-5.3-codex')
    expect(ladder.strong).toContain('claude:opus')
    const all = Object.values(ladder).flat()
    expect(all).not.toContain('vercel-gateway:anthropic/claude-sonnet-5')
    for (const ids of Object.values(ladder))
      expect(ids.length).toBeLessThanOrEqual(SUGGEST_PER_TIER)
    expect(validateLadder(ladder)).toEqual([])
  })

  it('includes Codex and Cursor CLIs alongside Claude when no HTTP keys are configured', () => {
    const ladder = suggestLadder({
      ollama: [],
      catalogs: [],
      claudeCli: true,
      codexCli: true,
      cursorCli: true
    })
    expect(ladder.cheap).toEqual(['claude:haiku', 'codex:gpt-6-luna', 'cursor:gpt-6-luna'])
    expect(ladder.standard).toEqual(['claude:sonnet', 'codex:gpt-6.2-sol', 'cursor:composer-2.5'])
    expect(ladder.strong).toEqual(['claude:opus', 'codex:gpt-6.3-astra', 'cursor:claude-opus-5-5'])
    expect(validateLadder(ladder)).toEqual([])
  })

  it('includes Codex, Cursor, and non-subscription Antigravity models when Claude CLI is absent', () => {
    const ladder = suggestLadder({
      ollama: [],
      catalogs: [],
      claudeCli: false,
      codexCli: true,
      cursorCli: true,
      antigravity: [
        { id: 'gemini-3.8-flash-high', name: 'Gemini 3.8 Flash (High)' },
        { id: 'gemini-4-neon-medium', name: 'Gemini 4 Neon (Medium)' },
        { id: 'gemini-3.1-pro-low', name: 'Gemini 3.1 Pro (Low)' }
      ]
    })
    expect(ladder.cheap).toEqual([
      'antigravity:gemini-3.8-flash-high',
      'codex:gpt-6-luna',
      'cursor:gpt-6-luna'
    ])
    expect(ladder.standard).toEqual([
      'antigravity:gemini-4-neon-medium',
      'codex:gpt-6.2-sol',
      'cursor:composer-2.5'
    ])
    expect(ladder.strong).toEqual([
      'antigravity:gemini-3.1-pro-low',
      'codex:gpt-6.3-astra',
      'cursor:claude-opus-5-5'
    ])
  })

  it('puts Kiro models after the CLIs, by tier, with an unknown family as standard', () => {
    const kiro = [{ id: 'auto' }, { id: 'claude-haiku-4.5' }, { id: 'claude-opus-4.5' }]
    expect(suggestLadder({ ollama: [], catalogs: [], claudeCli: true, kiro })).toMatchObject({
      cheap: ['claude:haiku', 'kiro:claude-haiku-4.5'],
      standard: ['claude:sonnet', 'kiro:auto'],
      strong: ['claude:opus', 'kiro:claude-opus-4.5']
    })
  })
})
