import { describe, expect, it } from 'vitest'
import type { RouteDecision } from '../../../shared/delegate/route'
import type { KanbanPriority } from '../../../shared/kanban'
import { FAMILIAR_MIN_CONTEXT_TOKENS } from '../../../shared/familiar/types'
import {
  agentIdOfDelegate,
  nextRouteModel,
  refuseRouteCandidate,
  routedRunAgent,
  runRouteHints,
  type FamiliarRouteResult
} from '../runRoute'

const decision = (model: string, over: Partial<RouteDecision> = {}): RouteDecision => ({
  model,
  tier: 'standard',
  baseTier: 'standard',
  source: 'heuristic',
  profile: {
    taskClass: 'codegen',
    complexity: 3,
    needsWrite: true,
    needsVision: false,
    needsLongCtx: false,
    confidence: 0.8
  },
  reasons: ['profile Default', `selected ${model} (standard)`],
  escalationPath: [],
  ...over
})

const routed = (
  model: string,
  escalation: { model: string; tier: 'strong' }[] = []
): FamiliarRouteResult => ({
  ok: true,
  profile: 'Default',
  decision: decision(model),
  escalation
})

describe('runRouteHints (WS31-27)', () => {
  const card: { priority: KanbanPriority; labels: string[] } = { priority: 'medium', labels: [] }

  it('gives a goal run codegen at standard or above', () => {
    expect(runRouteHints({ run: {}, card })).toEqual({ taskClass: 'codegen', minTier: 'standard' })
  })

  it("raises a goal run's floor for a high-priority card or a tier label, never lowering it", () => {
    expect(runRouteHints({ run: {}, card: { ...card, priority: 'urgent' } }).minTier).toBe('strong')
    expect(runRouteHints({ run: {}, card: { ...card, labels: ['Tier:Strong'] } }).minTier).toBe(
      'strong'
    )
    expect(runRouteHints({ run: {}, card: { ...card, labels: ['tier:cheap'] } }).minTier).toBe(
      'standard'
    )
  })

  it("maps a chain step's card effort to a tier floor (WS31-43)", () => {
    const step = { recovery: { chain: { chainId: 'ch1' } } }
    const floor = (effort?: string, over: Partial<typeof card> = {}): string | undefined =>
      runRouteHints({
        run: step,
        card: { ...card, ...over, ...(effort && { effort: effort as 'low' }) }
      }).minTier
    expect(floor()).toBe('standard')
    expect(floor('none')).toBe('standard')
    expect(floor('low')).toBe('standard')
    expect(floor('medium')).toBe('standard')
    for (const effort of ['high', 'xhigh', 'max', 'ultracode']) expect(floor(effort)).toBe('strong')
    // Priority and labels still lift it.
    expect(floor('low', { priority: 'high' })).toBe('strong')
    // Outside a chain, effort doesn't route.
    expect(runRouteHints({ run: {}, card: { ...card, effort: 'max' } }).minTier).toBe('standard')
  })

  it("takes an upkeep template's own hints, else report-only review", () => {
    const run = {
      job: {
        jobId: 'j',
        templateId: 'doc-drift',
        title: 'Doc drift',
        catchUp: false,
        previousRunAt: null
      }
    }
    expect(
      runRouteHints({ run, card: null, template: { taskClass: 'review', maxTier: 'standard' } })
    ).toEqual({ taskClass: 'review', maxTier: 'standard' })
    expect(runRouteHints({ run, card: null })).toEqual({ taskClass: 'review' })
  })
})

describe('refuseRouteCandidate', () => {
  it('maps delegate brands to agent brands', () => {
    expect(agentIdOfDelegate('codex:gpt-5.6')).toBe('openai:gpt-5.6')
    expect(agentIdOfDelegate('claude:sonnet')).toBe('claude:sonnet')
    expect(agentIdOfDelegate('nope')).toBeNull()
  })

  it('refuses unverified brands, tool-less models and small contexts', () => {
    expect(refuseRouteCandidate('claude:sonnet', undefined)).toBeNull()
    expect(refuseRouteCandidate('codex:gpt-5.6', undefined)).toMatch(
      /hasn't passed a live Familiar run/
    )
    expect(refuseRouteCandidate('claude:x', { tools: false })).toMatch(/can't call tools/)
    expect(
      refuseRouteCandidate('claude:x', { contextLength: FAMILIAR_MIN_CONTEXT_TOKENS - 1 })
    ).toMatch(/too small/)
    expect(refuseRouteCandidate('openrouter:a/b', { tools: true })).toBeNull()
    expect(refuseRouteCandidate('ollama:qwen3:8b', { tools: true })).toBeNull()
  })
})

describe('routedRunAgent', () => {
  const choice = { effort: 'high' as const, fallback: { id: 'claude:claude-opus-5-5' } }

  it('runs the routed model and records the route', () => {
    const r = routedRunAgent(
      routed('claude:sonnet', [{ model: 'claude:opus', tier: 'strong' }]),
      choice
    )
    expect(r).toEqual({
      ok: true,
      agent: { id: 'claude:sonnet', brand: 'claude', effort: 'high' },
      notes: [],
      route: {
        profile: 'Default',
        model: 'claude:sonnet',
        tier: 'standard',
        confidence: 0.8,
        source: 'heuristic',
        reasons: ['profile Default', 'selected claude:sonnet (standard)'],
        escalationPath: [{ model: 'claude:opus', tier: 'strong' }]
      }
    })
  })

  it('falls back to the fixed agent when the pick is on an unverified brand', () => {
    const r = routedRunAgent(routed('codex:gpt-5.6'), choice)
    expect(r).toMatchObject({
      ok: true,
      agent: { id: 'claude:claude-opus-5-5', effort: 'high' },
      route: {
        profile: 'Default',
        fellBack: expect.stringMatching(/codex:gpt-5.6.*openai hasn't passed/)
      }
    })
    expect(r.ok && r.notes[0]).toMatch(/^Routing fell back to claude:claude-opus-5-5/)
  })

  it('falls back with the router’s reason when it found nothing, or there is no router', () => {
    const none = routedRunAgent(
      { ok: false, profile: 'Default', reasons: ['no runnable ladder model in standard–strong'] },
      choice
    )
    expect(none).toMatchObject({
      ok: true,
      agent: { id: 'claude:claude-opus-5-5' },
      route: { fellBack: 'no runnable ladder model in standard–strong' }
    })
    expect(routedRunAgent(null, choice)).toMatchObject({
      route: { fellBack: 'routing is unavailable' }
    })
  })

  it('drops an effort the routed brand does not take, with a note', () => {
    const r = routedRunAgent(routed('openrouter:a/b'), { ...choice, effort: 'max' }, [
      'claude',
      'openrouter'
    ])
    expect(r).toMatchObject({ ok: true, agent: { id: 'openrouter:a/b' } })
    expect(r.ok && r.agent.effort).toBeUndefined()
    expect(r.ok && r.notes[0]).toMatch(/default effort/)
  })
})

describe('nextRouteModel', () => {
  it('offers the next verified model once, and nothing after an escalation or a fallback', () => {
    const route = {
      profile: 'Default',
      model: 'claude:haiku',
      tier: 'cheap' as const,
      reasons: [],
      escalationPath: [
        { model: 'codex:gpt-5.6', tier: 'standard' as const },
        { model: 'claude:sonnet', tier: 'standard' as const }
      ]
    }
    expect(nextRouteModel(route, undefined)).toMatchObject({
      model: 'claude:sonnet',
      agent: { id: 'claude:sonnet' },
      rest: []
    })
    expect(nextRouteModel({ ...route, escalatedFrom: 'claude:x' }, undefined)).toBeNull()
    expect(nextRouteModel({ profile: 'Default', reasons: [], fellBack: 'x' }, undefined)).toBeNull()
  })
})
