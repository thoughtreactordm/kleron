import { describe, it, expect } from 'vitest'
import {
  BRAND_ORDER,
  DEFAULT_RECENT_MODELS_CAP,
  MODEL_PICKER_SETTING_KEYS,
  OTHER_BRAND,
  buildQuickLists,
  canHideBrand,
  hideBrand,
  matchesSearchQuery,
  mergeBrandOrder,
  recordRecentModel,
  resolveBrandOrder,
  toggleFavoriteModel,
  unhideBrand,
  type PickerAgentLike
} from '../pickerPrefs'

describe('MODEL_PICKER_SETTING_KEYS', () => {
  it('exposes the four global model picker setting keys', () => {
    expect(MODEL_PICKER_SETTING_KEYS).toEqual({
      favorites: 'models.favorites',
      recent: 'models.recent',
      brandOrder: 'models.brandOrder',
      hiddenBrands: 'models.hiddenBrands'
    })
  })
})

describe('resolveBrandOrder', () => {
  it('orders available brands by canonical BRAND_ORDER when customOrder is empty', () => {
    const result = resolveBrandOrder(['kiro', 'ollama', 'claude', 'openai', 'cursor'], [], [])
    expect(result).toEqual({
      visible: ['claude', 'openai', 'cursor', 'ollama', 'kiro'],
      hidden: []
    })
  })

  it('places customOrder brands first and appends remaining brands in canonical order', () => {
    const result = resolveBrandOrder(
      ['claude', 'openai', 'ollama', 'kiro', 'cursor'],
      ['ollama', 'kiro'],
      []
    )
    expect(result).toEqual({
      visible: ['ollama', 'kiro', 'claude', 'openai', 'cursor'],
      hidden: []
    })
  })

  it('drops stale brands in customOrder and hidden that are not available', () => {
    const result = resolveBrandOrder(
      ['claude', 'openai'],
      ['ollama', 'openai', 'nonexistent', 'claude'],
      ['kiro', 'nonexistent']
    )
    expect(result).toEqual({
      visible: ['openai', 'claude'],
      hidden: []
    })
  })

  it('splits hidden brands out of visible while preserving resolved order', () => {
    const result = resolveBrandOrder(
      ['claude', 'openai', 'cursor', 'ollama', 'kiro'],
      ['ollama', 'kiro', 'claude'],
      ['kiro', 'cursor', 'ollama']
    )
    expect(result).toEqual({
      visible: ['claude', 'openai'],
      hidden: ['ollama', 'kiro', 'cursor']
    })
  })

  it("keeps 'other' pinned at the bottom of visible and non-hideable", () => {
    const result = resolveBrandOrder(
      ['other', 'ollama', 'claude', 'openai'],
      ['other', 'ollama'],
      ['other', 'openai']
    )
    expect(result).toEqual({
      visible: ['ollama', 'claude', OTHER_BRAND],
      hidden: ['openai']
    })
  })

  it("omits 'other' when not present in availableBrands", () => {
    const result = resolveBrandOrder(['claude', 'openai'], [], ['openai'])
    expect(result.visible).toEqual(['claude'])
    expect(result.visible).not.toContain(OTHER_BRAND)
  })

  it('appends unknown non-canonical brands after canonical brands and before other', () => {
    const result = resolveBrandOrder(['other', 'custom-b', 'ollama', 'custom-a', 'claude'], [], [])
    expect(result).toEqual({
      visible: ['claude', 'ollama', 'custom-b', 'custom-a', 'other'],
      hidden: []
    })
  })

  it('deduplicates duplicate inputs and does not mutate input arrays', () => {
    const available = ['openai', 'claude', 'openai']
    const custom = ['claude', 'claude']
    const hidden = ['openai', 'openai']
    const result = resolveBrandOrder(available, custom, hidden)
    expect(result).toEqual({ visible: ['claude'], hidden: ['openai'] })
    expect(available).toEqual(['openai', 'claude', 'openai'])
    expect(custom).toEqual(['claude', 'claude'])
    expect(hidden).toEqual(['openai', 'openai'])
  })

  it('keeps BRAND_ORDER ending with other', () => {
    expect(BRAND_ORDER[BRAND_ORDER.length - 1]).toBe(OTHER_BRAND)
  })
})

describe('recordRecentModel', () => {
  it('prepends new models to the front of the list', () => {
    expect(recordRecentModel([], 'claude:opus')).toEqual(['claude:opus'])
    expect(recordRecentModel(['claude:opus'], 'openai:gpt')).toEqual(['openai:gpt', 'claude:opus'])
  })

  it('moves an already-recent model to the front without duplicating it', () => {
    expect(recordRecentModel(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c'])
    expect(recordRecentModel(['a', 'b', 'c'], 'a')).toEqual(['a', 'b', 'c'])
  })

  it('caps the list at 5 by default and evicts the oldest entry', () => {
    expect(DEFAULT_RECENT_MODELS_CAP).toBe(5)
    expect(recordRecentModel(['a', 'b', 'c', 'd', 'e'], 'f')).toEqual(['f', 'a', 'b', 'c', 'd'])
  })

  it('respects a custom cap and handles non-positive caps', () => {
    expect(recordRecentModel(['a', 'b', 'c'], 'd', 2)).toEqual(['d', 'a'])
    expect(recordRecentModel(['a', 'b'], 'c', 0)).toEqual([])
    expect(recordRecentModel(['a', 'b'], 'c', -1)).toEqual([])
  })

  it('deduplicates stale duplicates in current and ignores empty modelId', () => {
    expect(recordRecentModel(['a', 'b', 'a', 'c'], 'd')).toEqual(['d', 'a', 'b', 'c'])
    expect(recordRecentModel(['a', 'b', 'a'], '')).toEqual(['a', 'b'])
  })

  it('does not mutate the input array', () => {
    const current = ['a', 'b']
    const next = recordRecentModel(current, 'c')
    expect(current).toEqual(['a', 'b'])
    expect(next).toEqual(['c', 'a', 'b'])
  })
})

describe('toggleFavoriteModel', () => {
  it('appends a model when not present and removes it when present', () => {
    const added = toggleFavoriteModel(['a'], 'b')
    expect(added).toEqual(['a', 'b'])

    const removed = toggleFavoriteModel(added, 'a')
    expect(removed).toEqual(['b'])
  })

  it('removes duplicate occurrences if present and ignores empty modelId', () => {
    expect(toggleFavoriteModel(['a', 'b', 'a'], 'a')).toEqual(['b'])
    expect(toggleFavoriteModel(['a', 'b'], '')).toEqual(['a', 'b'])
  })

  it('does not mutate the input array', () => {
    const current = ['a', 'b']
    const next = toggleFavoriteModel(current, 'c')
    expect(current).toEqual(['a', 'b'])
    expect(next).toEqual(['a', 'b', 'c'])
  })
})

describe('buildQuickLists', () => {
  interface TestAgent extends PickerAgentLike {
    label: string
  }

  const agents: TestAgent[] = [
    { id: 'claude-opus', brand: 'claude', label: 'Claude Opus' },
    { id: 'claude-sonnet', brand: 'claude', label: 'Claude Sonnet' },
    { id: 'openai-gpt', brand: 'openai', label: 'GPT' },
    { id: 'kiro-auto', brand: 'kiro', label: 'Kiro Auto' },
    { id: 'custom-local', label: 'Uncategorized Local' }
  ]

  it('resolves favorites and recents in order and filters out unavailable agents', () => {
    const result = buildQuickLists(
      agents,
      ['openai-gpt', 'missing-model', 'claude-opus'],
      ['kiro-auto', 'another-missing', 'claude-sonnet'],
      []
    )
    expect(result.favorites.map((a) => a.id)).toEqual(['openai-gpt', 'claude-opus'])
    expect(result.recent.map((a) => a.id)).toEqual(['kiro-auto', 'claude-sonnet'])
  })

  it('deduplicates favorites out of recent so rows never repeat on the Quick page', () => {
    const result = buildQuickLists(
      agents,
      ['claude-opus', 'openai-gpt'],
      ['openai-gpt', 'claude-sonnet', 'claude-opus', 'kiro-auto'],
      []
    )
    expect(result.favorites.map((a) => a.id)).toEqual(['claude-opus', 'openai-gpt'])
    expect(result.recent.map((a) => a.id)).toEqual(['claude-sonnet', 'kiro-auto'])
  })

  it('excludes hidden-brand models from recent while keeping explicitly starred favorites visible', () => {
    const result = buildQuickLists(
      agents,
      ['kiro-auto', 'claude-opus'],
      ['kiro-auto', 'openai-gpt', 'claude-sonnet'],
      ['kiro', 'openai']
    )
    expect(result.favorites.map((a) => a.id)).toEqual(['kiro-auto', 'claude-opus'])
    expect(result.recent.map((a) => a.id)).toEqual(['claude-sonnet'])
  })

  it("never hides uncategorized ('other') agents in recent even if 'other' is in hiddenBrands", () => {
    const result = buildQuickLists(agents, [], ['custom-local', 'kiro-auto'], ['other', 'kiro'])
    expect(result.recent.map((a) => a.id)).toEqual(['custom-local'])
  })

  it('deduplicates repeated IDs within favorites or recent and preserves agent payload type', () => {
    const result = buildQuickLists(
      agents,
      ['claude-opus', 'claude-opus'],
      ['claude-sonnet', 'claude-sonnet'],
      []
    )
    expect(result.favorites).toEqual([agents[0]])
    expect(result.recent).toEqual([agents[1]])
    expect(result.favorites[0].label).toBe('Claude Opus')
  })
})

describe('mergeBrandOrder', () => {
  it('returns the reordered visible list when no prior custom order exists', () => {
    expect(mergeBrandOrder(['cursor', 'claude', 'openai'], [])).toEqual([
      'cursor',
      'claude',
      'openai'
    ])
  })

  it('preserves hidden or offline brands from existingOrder while applying the new visible order', () => {
    const merged = mergeBrandOrder(['cursor', 'claude', 'openai'], ['claude', 'ollama', 'openai'])
    expect(merged).toEqual(['cursor', 'ollama', 'claude', 'openai'])
    expect(resolveBrandOrder(['claude', 'openai', 'cursor'], merged, []).visible).toEqual([
      'cursor',
      'claude',
      'openai'
    ])
  })

  it("never leaks 'other' or duplicates into the persisted order", () => {
    expect(
      mergeBrandOrder(['openai', OTHER_BRAND, 'claude', 'openai'], [OTHER_BRAND, 'kiro', 'kiro'])
    ).toEqual(['kiro', 'openai', 'claude'])
  })
})

describe('canHideBrand / hideBrand / unhideBrand', () => {
  it('allows hiding a visible brand only when at least one other visible brand remains', () => {
    expect(canHideBrand(['claude', 'openai'], 'openai')).toBe(true)
    expect(canHideBrand(['claude'], 'claude')).toBe(false)
    expect(canHideBrand(['claude', OTHER_BRAND], OTHER_BRAND)).toBe(false)
    expect(canHideBrand(['claude', 'openai'], 'cursor')).toBe(false)
  })

  it('appends hideable brands without mutating and guards the last visible brand', () => {
    const current = ['cursor']
    expect(hideBrand(current, ['claude', 'openai'], 'openai')).toEqual(['cursor', 'openai'])
    expect(hideBrand(current, ['claude'], 'claude')).toEqual(['cursor'])
    expect(hideBrand(current, ['claude', 'openai'], 'cursor')).toEqual(['cursor'])
    expect(current).toEqual(['cursor'])
  })

  it('removes a brand on unhide without mutating', () => {
    const current = ['openai', 'cursor']
    expect(unhideBrand(current, 'openai')).toEqual(['cursor'])
    expect(current).toEqual(['openai', 'cursor'])
  })
})

describe('matchesSearchQuery', () => {
  it('matches case-insensitively across all whitespace-separated tokens', () => {
    expect(matchesSearchQuery('openai astra', ['GPT 6.3 Astra', 'OpenAI · hidden'])).toBe(true)
    expect(matchesSearchQuery('gpt 6.3', ['GPT 6.3 Astra', 'OpenAI'])).toBe(true)
    expect(matchesSearchQuery('sonnet', ['GPT 6.3 Astra', 'OpenAI'])).toBe(false)
    expect(matchesSearchQuery('   ', ['GPT 6.3 Astra'])).toBe(false)
  })
})
