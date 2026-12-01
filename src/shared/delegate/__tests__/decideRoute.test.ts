import { describe, expect, it } from 'vitest'
import {
  RouteError,
  decideRoute,
  routeCandidates,
  type Complexity,
  type ModelCapabilities,
  type RouteProfile,
  type RouteStep,
  type RouteState,
  type TaskClass,
  type TierLadder
} from '../route'

const LADDER: TierLadder = {
  local: ['ollama:qwen3:8b'],
  cheap: ['claude:haiku', 'openrouter:no-tools'],
  standard: ['claude:sonnet'],
  strong: ['claude:opus']
}

const CAPS: Record<string, ModelCapabilities> = {
  'ollama:qwen3:8b': { tools: true },
  'claude:haiku': { tools: true },
  'openrouter:no-tools': { tools: false },
  'claude:sonnet': { tools: true },
  'claude:opus': { tools: true }
}

function state(
  over: Partial<RouteState> & { ladder?: TierLadder; runnable?: (id: string) => boolean } = {}
): RouteState {
  const { ladder = LADDER, runnable = () => true, ...rest } = over
  return {
    candidates: routeCandidates(ladder, [], runnable, { reasons: [] }),
    capabilities: (id) => CAPS[id],
    confidenceThreshold: 0.6,
    preferLocal: false,
    hard: { write: false, vision: false, longCtx: false, tokenEstimate: 0 },
    ...rest
  }
}

function profile(
  taskClass: TaskClass,
  complexity: Complexity,
  over: Partial<RouteProfile> = {}
): RouteProfile {
  return {
    taskClass,
    complexity,
    needsWrite: false,
    needsVision: false,
    needsLongCtx: false,
    confidence: 1,
    ...over
  }
}

describe('decideRoute', () => {
  it('picks the first model in the policy tier and lists the fallbacks above it', () => {
    const r = decideRoute(state(), profile('codegen', 3))
    expect(r).toMatchObject({ model: 'claude:sonnet', tier: 'standard', baseTier: 'standard' })
    expect(r.escalationPath).toEqual(['claude:opus'])
    expect(r.shortCircuit).toBe(false)
  })

  describe('floors', () => {
    it('applies the search class floor over prefer-local', () => {
      const r = decideRoute(state({ preferLocal: true }), profile('search', 1))
      expect(r.tier).toBe('cheap')
      expect(r.reasons).toContain('search floor → cheap')
    })

    it('drops the class floor rather than strand the task', () => {
      const local: TierLadder = {
        local: ['ollama:a', 'ollama:b'],
        cheap: [],
        standard: [],
        strong: []
      }
      const r = decideRoute(state({ ladder: local }), profile('search', 1))
      expect(r.model).toBe('ollama:a')
      expect(r.reasons).not.toContain('search floor → cheap')
    })

    it('holds the profile floor and blocks prefer-local below it', () => {
      const r = decideRoute(
        state({ minTier: 'standard', preferLocal: true }),
        profile('writing', 1)
      )
      expect(r.model).toBe('claude:sonnet')
      expect(r.reasons).toContain('profile floor standard')
    })
  })

  describe('escalation', () => {
    it('bumps one tier when the profiler is unsure', () => {
      const r = decideRoute(state(), profile('codegen', 3, { confidence: 0 }))
      expect(r).toMatchObject({ model: 'claude:opus', tier: 'strong', baseTier: 'standard' })
      expect(r.escalationPath).toEqual([])
    })

    it('walks up a tier when nothing in the policy tier qualifies', () => {
      const r = decideRoute(
        state({ runnable: (id) => id !== 'claude:haiku' }),
        profile('writing', 1, { needsWrite: true })
      )
      expect(r.model).toBe('claude:sonnet')
      expect(r.reasons).toContain('no cheap model with write')
    })

    it('skips a no-tools model for a write task but keeps it otherwise', () => {
      const only = state({ runnable: (id) => id !== 'claude:haiku' })
      expect(decideRoute(only, profile('writing', 1)).model).toBe('openrouter:no-tools')
      expect(decideRoute(only, profile('writing', 1, { needsWrite: true })).model).toBe(
        'claude:sonnet'
      )
    })
  })

  describe('fallbacks', () => {
    it('prefers a qualifying local model for a cheap task', () => {
      const r = decideRoute(state({ preferLocal: true }), profile('writing', 1))
      expect(r.model).toBe('ollama:qwen3:8b')
      expect(r.escalationPath).toEqual([
        'claude:haiku',
        'openrouter:no-tools',
        'claude:sonnet',
        'claude:opus'
      ])
    })

    it('short-circuits when one model satisfies the hard constraints', () => {
      const r = decideRoute(
        state({ runnable: (id) => id === 'claude:opus' }),
        profile('read-digest', 1)
      )
      expect(r).toMatchObject({ model: 'claude:opus', shortCircuit: true, escalationPath: [] })
    })

    it('throws RouteError with the trail when nothing can run', () => {
      let err: unknown
      try {
        decideRoute(state({ runnable: () => false }), profile('codegen', 3))
      } catch (e) {
        err = e
      }
      expect(err).toBeInstanceOf(RouteError)
      expect((err as RouteError).reasons.at(-1)).toBe(
        'no runnable ladder model in local–strong with no capability flags'
      )
    })

    it('reports skipped entries from ladder issues and runnability', () => {
      const trail = { reasons: [] as string[], steps: [] as RouteStep[] }
      const candidates = routeCandidates(
        LADDER,
        [{ tier: 'cheap', id: 'claude:haiku', message: 'bad', note: 'excluded' }],
        (id) => id !== 'claude:opus',
        trail
      )
      expect(candidates.map((c) => c.id)).toEqual([
        'ollama:qwen3:8b',
        'openrouter:no-tools',
        'claude:sonnet'
      ])
      expect(trail.reasons).toEqual([
        'skipped ladder entries: claude:haiku (excluded), claude:opus (not runnable)'
      ])
      expect(trail.steps.map((st) => st.label)).toEqual([
        'Skipped claude:haiku: excluded',
        'Skipped claude:opus: not runnable'
      ])
    })
  })

  it('records a step for each reason that changed the route, ending in the pick', () => {
    const steps: RouteStep[] = []
    decideRoute(state({ preferLocal: true }), profile('writing', 1, { confidence: 0 }), {
      reasons: [],
      steps
    })
    expect(steps.map((st) => [st.kind, st.tier])).toEqual([
      ['policy', 'cheap'],
      ['bump', 'standard'],
      ['pick', 'standard']
    ])
    expect(steps.at(-1)?.model).toBe('claude:sonnet')
  })
})
