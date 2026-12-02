import { describe, expect, it, vi, type Mock } from 'vitest'
import type { DecisionAnswer, DecisionResult } from '../../../../../shared/decision/types'
import {
  CLASS_FLOOR,
  ROUTING_POLICY,
  TASK_CLASSES,
  TIERS,
  clampTier,
  decideRoute,
  routeCandidates,
  policyTier,
  tierDown,
  tierIndex,
  tierUp,
  type Complexity,
  type TaskClass,
  type Tier,
  type TierLadder
} from '../../../../../shared/delegate/route'
import { DecisionError, DecisionUnavailableError } from '../../../decision/types'
import { deriveFacts, LONG_CONTEXT_TOKEN_THRESHOLD } from '../deterministicFacts'
import { heuristicProfile } from '../heuristicProfile'
import { validateLadder } from '../ladder'
import { resolveOrchestratorTier } from '../orchestratorTier'
import {
  buildState,
  PROFILE_QUESTIONS,
  profileFromAnswers,
  profileQuestionsFor
} from '../profileQuestions'
import { RouteError, qualifies, routeDelegate } from '../route'
import type { ModelCapabilities, PreloadManifest, RouteInput } from '../types'

// ── Fixtures ────────────────────────────────────────────────────────────────

const LADDER: TierLadder = {
  local: ['ollama:qwen3:8b', 'ollama:llava:13b'],
  cheap: ['openrouter:google/gemini-flash', 'claude:haiku'],
  standard: ['claude:sonnet', 'codex:gpt-5.3-codex-low'],
  strong: ['claude:opus']
}

const CAPS: Record<string, ModelCapabilities> = {
  'ollama:qwen3:8b': { tools: true, vision: false, contextLength: 32_768 },
  'ollama:llava:13b': { tools: false, vision: true, contextLength: 4_096 },
  'openrouter:google/gemini-flash': { tools: true, vision: true, contextLength: 1_000_000 },
  'claude:haiku': { tools: true, vision: true, contextLength: 200_000 },
  'claude:sonnet': { tools: true, vision: true, contextLength: 200_000 },
  'codex:gpt-5.3-codex-low': { tools: true },
  'claude:opus': { tools: true, vision: true, contextLength: 200_000 }
}

const NO_PRELOAD: PreloadManifest = { files: [], wikiDocs: [] }

function answers(
  taskClass: TaskClass,
  complexity: Complexity,
  opts: { confidence?: number; write?: number; vision?: number; longCtx?: number } = {}
): Record<string, DecisionAnswer> {
  return {
    taskClass: { type: 'choice', choice: taskClass, confidence: opts.confidence ?? 0.9 },
    complexity: { type: 'score', score: complexity - 1, level: complexity - 1, confidence: 0.9 },
    needsWrite: { type: 'noul', probability: opts.write ?? 0.1 },
    needsVision: { type: 'noul', probability: opts.vision ?? 0.1 },
    needsLongCtx: { type: 'noul', probability: opts.longCtx ?? 0.1 }
  }
}

function jev(a: Record<string, DecisionAnswer>): {
  decide: Mock
} {
  const result: DecisionResult = {
    answers: a,
    transport: 'typesafe',
    model: 'jev-1.13.0',
    durationMs: 42,
    costUsd: 0.00001
  }
  return { decide: vi.fn(async () => result) }
}

function failing(err: Error): { decide: Mock } {
  return {
    decide: vi.fn(async () => {
      throw err
    })
  }
}

function input(over: Partial<RouteInput> = {}): RouteInput {
  return {
    prompt: 'Summarize the attached file.',
    preload: NO_PRELOAD,
    orchestrator: 'claude:opus-x',
    ...over,
    config: {
      ladder: LADDER,
      confidenceThreshold: 0.6,
      preferLocal: false,
      peerCap: false,
      ...over.config
    }
  }
}

function deps(
  decisions: { decide: Mock },
  opts: { runnable?: (id: string) => boolean; caps?: Record<string, ModelCapabilities> } = {}
): Parameters<typeof routeDelegate>[1] {
  return {
    decisions,
    isRunnable: opts.runnable ?? (() => true),
    capabilities: (id) => (opts.caps ?? CAPS)[id]
  }
}

// ── Policy table ────────────────────────────────────────────────────────────

describe('routing policy', () => {
  const EXPECTED: Record<TaskClass, Tier[]> = {
    'read-digest': ['local', 'local', 'cheap', 'cheap', 'standard'],
    search: ['local', 'local', 'cheap', 'cheap', 'standard'],
    writing: ['cheap', 'cheap', 'cheap', 'standard', 'standard'],
    review: ['cheap', 'cheap', 'standard', 'standard', 'strong'],
    codegen: ['cheap', 'cheap', 'standard', 'standard', 'strong'],
    reasoning: ['standard', 'standard', 'standard', 'strong', 'strong']
  }

  for (const cls of TASK_CLASSES) {
    for (const complexity of [1, 2, 3, 4, 5] as Complexity[]) {
      const expected = EXPECTED[cls][complexity - 1]
      it(`${cls} × ${complexity} → ${expected}`, async () => {
        expect(policyTier(cls, complexity)).toBe(expected)
        // And end-to-end: a full ladder, no clamps, no bump — only a class floor lifts it.
        const decision = await routeDelegate(input(), deps(jev(answers(cls, complexity))))
        expect(decision.baseTier).toBe(expected)
        const floor = CLASS_FLOOR[cls]
        expect(decision.tier).toBe(
          floor && tierIndex(floor) > tierIndex(expected) ? floor : expected
        )
      })
    }
  }

  it('is frozen for the settings UI', () => {
    expect(Object.isFrozen(ROUTING_POLICY)).toBe(true)
    expect(Object.isFrozen(ROUTING_POLICY.codegen)).toBe(true)
  })

  it('tier math saturates at both ends', () => {
    expect(tierUp('strong')).toBe('strong')
    expect(tierDown('local')).toBe('local')
    expect(clampTier('strong', 'local', 'cheap')).toBe('cheap')
    expect(clampTier('local', 'standard', 'strong')).toBe('standard')
  })
})

// ── Confidence bump ─────────────────────────────────────────────────────────

describe('confidence bump', () => {
  it('bumps +1 tier just below the threshold', async () => {
    const d = await routeDelegate(
      input(),
      deps(jev(answers('read-digest', 3, { confidence: 0.59 })))
    )
    expect(d.baseTier).toBe('cheap')
    expect(d.tier).toBe('standard')
    expect(d.reasons).toContain('confidence 0.59 < 0.6 → +1 tier (standard)')
  })

  it('does NOT bump at exactly the threshold', async () => {
    const d = await routeDelegate(
      input(),
      deps(jev(answers('read-digest', 3, { confidence: 0.6 })))
    )
    expect(d.tier).toBe('cheap')
    expect(d.reasons.some((r) => r.includes('+1 tier'))).toBe(false)
  })

  it('uses the lowest of the taskClass and complexity confidences', () => {
    const a = answers('codegen', 2, { confidence: 0.95 })
    a.complexity = { type: 'score', score: 1, level: 1, probabilities: { '0': 0.2, '1': 0.4 } }
    expect(profileFromAnswers(a)?.confidence).toBe(0.4)
  })
})

// ── Peer cap / maxTier / minTier ────────────────────────────────────────────

describe('peer cap', () => {
  const cases: Array<[string, Tier, Tier]> = [
    ['claude:opus', 'strong', 'standard'], // in the ladder → its tier
    ['claude:sonnet', 'standard', 'cheap'],
    ['claude:haiku', 'cheap', 'local'],
    ['ollama:qwen3:8b', 'local', 'local']
  ]
  for (const [orchestrator, orchTier, cap] of cases) {
    it(`caps a ${orchTier} orchestrator (${orchestrator}) at ${cap}`, async () => {
      const d = await routeDelegate(
        input({ orchestrator, config: { peerCap: true } as RouteInput['config'] }),
        deps(jev(answers('reasoning', 5)))
      )
      expect(d.baseTier).toBe('strong')
      expect(d.tier).toBe(cap)
      expect(d.reasons).toContain(
        `peer cap: orchestrator ${orchestrator} is ${orchTier} → ceiling ${cap}`
      )
    })
  }

  it('lets a maxTier hint lift the peer cap', async () => {
    const d = await routeDelegate(
      input({
        orchestrator: 'claude:sonnet',
        hints: { maxTier: 'strong' },
        config: { peerCap: true } as RouteInput['config']
      }),
      deps(jev(answers('reasoning', 5)))
    )
    expect(d.tier).toBe('strong')
    expect(d.reasons).toContain('maxTier hint → ceiling strong')
  })

  it('lets a minTier hint lift the ceiling above the peer cap', async () => {
    const d = await routeDelegate(
      input({
        orchestrator: 'claude:haiku',
        hints: { minTier: 'standard' },
        config: { peerCap: true } as RouteInput['config']
      }),
      deps(jev(answers('read-digest', 1)))
    )
    expect(d.tier).toBe('standard')
    expect(d.reasons).toContain('minTier standard lifts the ceiling from local')
  })
})

describe('resolveOrchestratorTier', () => {
  it('prefers the ladder, then the built-in map, else strong', () => {
    expect(resolveOrchestratorTier('claude:haiku', LADDER)).toBe('cheap')
    expect(resolveOrchestratorTier('claude:claude-opus-5-5', LADDER)).toBe('strong')
    expect(resolveOrchestratorTier('claude:claude-sonnet-5', LADDER)).toBe('standard')
    expect(resolveOrchestratorTier('codex:gpt-5.3-codex', LADDER)).toBe('strong')
    expect(resolveOrchestratorTier('openrouter:openai/gpt-5-mini', LADDER)).toBe('cheap')
    expect(resolveOrchestratorTier('openrouter:google/gemini-3.1-pro', LADDER)).toBe('strong')
    expect(resolveOrchestratorTier('cursor:composer-2.5', LADDER)).toBe('strong')
    expect(resolveOrchestratorTier(undefined, LADDER)).toBe('strong')
  })
})

// ── Budget + prefer-local ───────────────────────────────────────────────────

describe('budget clamp and prefer-local', () => {
  it('clamps to cheap when the budget is exhausted, even over minTier', async () => {
    const d = await routeDelegate(
      input({
        overBudget: 'daily budget $1.00 reached ($1.20 spent today)',
        hints: { minTier: 'standard' }
      }),
      deps(jev(answers('reasoning', 5)))
    )
    expect(d.tier).toBe('cheap')
    expect(d.reasons).toContain(
      'over budget: daily budget $1.00 reached ($1.20 spent today) → ceiling cheap'
    )
  })

  it('prefers a qualifying local model when the tier is cheap', async () => {
    const d = await routeDelegate(
      input({ config: { preferLocal: true } as RouteInput['config'] }),
      deps(jev(answers('writing', 2)))
    )
    expect(d.baseTier).toBe('cheap')
    expect(d.model).toBe('ollama:qwen3:8b')
    expect(d.reasons).toContain('prefer-local: a local model qualifies → local')
  })

  it('budget clamp + prefer-local route a strong task to local', async () => {
    const d = await routeDelegate(
      input({
        overBudget: 'daily budget $1.00 reached ($1.20 spent today)',
        config: { preferLocal: true } as RouteInput['config']
      }),
      deps(jev(answers('codegen', 5)))
    )
    expect(d.tier).toBe('local')
    expect(d.model).toBe('ollama:qwen3:8b')
  })

  it('does not prefer local above cheap, or when minTier excludes it', async () => {
    const standard = await routeDelegate(
      input({ config: { preferLocal: true } as RouteInput['config'] }),
      deps(jev(answers('codegen', 3)))
    )
    expect(standard.tier).toBe('standard')
    const floored = await routeDelegate(
      input({ hints: { minTier: 'cheap' }, config: { preferLocal: true } as RouteInput['config'] }),
      deps(jev(answers('writing', 1)))
    )
    expect(floored.tier).toBe('cheap')
  })

  it('does not prefer local when no local model qualifies', async () => {
    // needsWrite: qwen3 has tools, llava doesn't — drop qwen3 from the roster.
    const d = await routeDelegate(
      input({ config: { preferLocal: true } as RouteInput['config'] }),
      deps(jev(answers('codegen', 1, { write: 0.9 })), {
        runnable: (id) => id !== 'ollama:qwen3:8b'
      })
    )
    expect(d.tier).toBe('cheap')
  })
})

// ── Class floor ─────────────────────────────────────────────────────────────

describe('class floor (search)', () => {
  it('keeps search off local even with prefer-local on', async () => {
    const d = await routeDelegate(
      input({ config: { preferLocal: true } as RouteInput['config'] }),
      deps(jev(answers('search', 1)))
    )
    expect(d.tier).toBe('cheap')
    expect(d.model).toBe('openrouter:google/gemini-flash')
    expect(d.reasons).toContain('search floor → cheap')
    expect(d.reasons).not.toContain('prefer-local: a local model qualifies → local')
  })

  it('read-digest stays local-friendly', async () => {
    const d = await routeDelegate(
      input({ config: { preferLocal: true } as RouteInput['config'] }),
      deps(jev(answers('read-digest', 1)))
    )
    expect(d.tier).toBe('local')
  })

  it('a maxTier: local hint still forces a local search', async () => {
    const d = await routeDelegate(
      input({ hints: { maxTier: 'local' } }),
      deps(jev(answers('search', 1)))
    )
    expect(d.tier).toBe('local')
  })

  it('never strands a search when only local models can run', async () => {
    const d = await routeDelegate(
      input(),
      deps(jev(answers('search', 1)), { runnable: (id) => id.startsWith('ollama:') })
    )
    expect(d.tier).toBe('local')
    expect(d.reasons).not.toContain('search floor → cheap')
  })
})

// ── Capability filtering ────────────────────────────────────────────────────

describe('capability filtering', () => {
  it('treats unknown contextLength as not qualified for long context', () => {
    const req = { write: false, vision: false, longCtx: true, tokenEstimate: 50_000 }
    expect(qualifies({ tools: true }, req)).toBe(false)
    expect(qualifies(undefined, req)).toBe(false)
    expect(qualifies({ contextLength: 49_999 }, req)).toBe(false)
    expect(qualifies({ contextLength: 50_000 }, req)).toBe(true)
  })

  it('needs advertised vision; only an explicit tools:false blocks writes', () => {
    const base = { write: false, vision: false, longCtx: false, tokenEstimate: 0 }
    expect(qualifies({}, { ...base, vision: true })).toBe(false)
    expect(qualifies({ vision: true }, { ...base, vision: true })).toBe(true)
    expect(qualifies({}, { ...base, write: true })).toBe(true)
    expect(qualifies({ tools: false }, { ...base, write: true })).toBe(false)
  })

  it('skips the codex model (unknown context) for a long-context standard task', async () => {
    const big: PreloadManifest = { files: [{ path: 'big.log', bytes: 400_000 }], wikiDocs: [] }
    const ladder = { ...LADDER, standard: ['codex:gpt-5.3-codex-low', 'claude:sonnet'] }
    const d = await routeDelegate(
      input({ preload: big, config: { ladder } as RouteInput['config'] }),
      deps(jev(answers('codegen', 3)))
    )
    expect(d.model).toBe('claude:sonnet')
  })

  it('walks up a tier when nothing in the policy tier qualifies', async () => {
    const d = await routeDelegate(
      input({ preload: { files: [{ path: 'shot.png', bytes: 10 }], wikiDocs: [] } }),
      deps(jev(answers('read-digest', 1)), {
        runnable: (id) => id !== 'ollama:llava:13b'
      })
    )
    expect(d.baseTier).toBe('local')
    expect(d.tier).toBe('cheap')
    expect(d.model).toBe('openrouter:google/gemini-flash')
    expect(d.reasons).toContain('no local model with vision')
  })

  it('throws RouteError when nothing qualifies within the clamp', async () => {
    const decisions = jev(answers('read-digest', 1))
    const err = await routeDelegate(
      input({ hints: { needs: ['vision'], maxTier: 'local' } }),
      deps(decisions, { runnable: (id) => id !== 'ollama:llava:13b' })
    ).catch((e) => e)
    expect(err).toBeInstanceOf(RouteError)
    expect((err as RouteError).reasons.at(-1)).toBe(
      'no runnable ladder model in local–local with vision'
    )
    expect(decisions.decide).not.toHaveBeenCalled()
  })
})

// ── Short-circuit ───────────────────────────────────────────────────────────

describe('short-circuit', () => {
  it('skips the decision call when one candidate is left', async () => {
    const decisions = jev(answers('reasoning', 5))
    const d = await routeDelegate(
      input(),
      deps(decisions, { runnable: (id) => id === 'claude:haiku' })
    )
    expect(decisions.decide).not.toHaveBeenCalled()
    expect(d).toEqual({
      model: 'claude:haiku',
      tier: 'cheap',
      baseTier: 'cheap',
      source: 'short-circuit',
      reasons: [
        expect.stringMatching(/^skipped ladder entries:/),
        'only claude:haiku satisfies the hard constraints → short-circuit'
      ],
      escalationPath: []
    })
  })

  it('counts hard constraints (vision + maxTier) when deciding to short-circuit', async () => {
    const decisions = jev(answers('reasoning', 5))
    const d = await routeDelegate(
      input({ hints: { needs: ['vision'], maxTier: 'local' } }),
      deps(decisions)
    )
    expect(d.model).toBe('ollama:llava:13b')
    expect(d.source).toBe('short-circuit')
    expect(decisions.decide).not.toHaveBeenCalled()
  })
})

// ── Heuristic fallback ──────────────────────────────────────────────────────

describe('heuristic fallback', () => {
  const errors: Array<[string, Error, string]> = [
    ['DecisionUnavailableError', new DecisionUnavailableError([]), 'decision unavailable'],
    ['DecisionError', new DecisionError('oversize', 'too big'), 'decision error (oversize)']
  ]
  for (const [name, err, reason] of errors) {
    it(`falls back on ${name}`, async () => {
      const d = await routeDelegate(
        input({ prompt: 'Implement the retry helper in src/net.ts.' }),
        deps(failing(err))
      )
      expect(d.source).toBe('heuristic')
      expect(d.profile?.taskClass).toBe('codegen')
      expect(d.profile?.needsWrite).toBe(true)
      expect(d.reasons).toContain(`${reason} → heuristic profile`)
      expect(d.decision).toBeUndefined()
    })
  }

  it('falls back when the answers are incomplete', async () => {
    const a = answers('codegen', 2)
    delete a.needsWrite
    const d = await routeDelegate(input(), deps(jev(a)))
    expect(d.source).toBe('heuristic')
    expect(d.reasons).toContain('decision answers incomplete → heuristic profile')
  })

  it('rethrows non-decision errors and aborts', async () => {
    await expect(routeDelegate(input(), deps(failing(new TypeError('bug'))))).rejects.toThrow(
      TypeError
    )
    const controller = new AbortController()
    controller.abort()
    await expect(
      routeDelegate(
        input({ signal: controller.signal }),
        deps(failing(new DecisionError('aborted', 'cancelled')))
      )
    ).rejects.toThrow(DecisionError)
  })

  it('never triggers the confidence bump on its own', () => {
    for (const threshold of [0.6, 0.8, 0.995]) {
      const p = heuristicProfile('Summarize this.', NO_PRELOAD, {}, threshold)
      expect(p.confidence).toBeGreaterThanOrEqual(threshold)
    }
  })

  it('classifies verb families and honours a taskClass hint', () => {
    const h = (prompt: string, preload = NO_PRELOAD): TaskClass =>
      heuristicProfile(prompt, preload, {}, 0.6).taskClass
    expect(h('Review this diff for bugs')).toBe('review')
    expect(h('Fix the null check in parser.ts')).toBe('codegen')
    expect(h('Update the README with the new flags')).toBe('writing')
    expect(h('Where is the settings schema defined?')).toBe('search')
    expect(h('Summarize the attached log')).toBe('read-digest')
    expect(h('Debug why the socket drops')).toBe('reasoning')
    expect(heuristicProfile('Fix it', NO_PRELOAD, { taskClass: 'search' }, 0.6).taskClass).toBe(
      'search'
    )
  })

  it('scales complexity with prompt length, preload size and difficulty words', () => {
    const c = (prompt: string, preload = NO_PRELOAD): number =>
      heuristicProfile(prompt, preload, {}, 0.6).complexity
    expect(c('Just a quick rename')).toBe(1)
    expect(c('Summarize this')).toBe(2)
    expect(c('x'.repeat(7_000))).toBe(4)
    const heavy: PreloadManifest = {
      files: Array.from({ length: 11 }, (_, i) => ({ path: `f${i}.ts`, bytes: 30_000 })),
      wikiDocs: []
    }
    expect(c('Summarize the subtle concurrency bug', heavy)).toBe(4)
  })
})

// ── Deterministic facts ─────────────────────────────────────────────────────

describe('deterministic facts', () => {
  it('overrides contradictory Jev flag answers', async () => {
    const big: PreloadManifest = {
      files: [
        { path: 'screen.png', bytes: 2_000 },
        { path: 'dump.json', bytes: LONG_CONTEXT_TOKEN_THRESHOLD * 4 }
      ],
      wikiDocs: []
    }
    // Jev says: no vision, no long context. The facts say both.
    const d = await routeDelegate(
      input({ preload: big }),
      deps(jev(answers('read-digest', 3, { vision: 0.05, longCtx: 0.05 })))
    )
    expect(d.profile?.needsVision).toBe(true)
    expect(d.profile?.needsLongCtx).toBe(true)
    expect(d.reasons).toContain('vision forced on (1 image(s) / hint)')

    // Jev says: vision + long context for a tiny text task. The facts say neither.
    const small = await routeDelegate(
      input(),
      deps(jev(answers('read-digest', 3, { vision: 0.95, longCtx: 0.95 })))
    )
    expect(small.profile?.needsVision).toBe(false)
    expect(small.profile?.needsLongCtx).toBe(false)
    expect(small.reasons).toContain('vision answer overridden: no images attached')
  })

  it('a write hint forces needsWrite over a "no" answer', async () => {
    const d = await routeDelegate(
      input({ hints: { needs: ['write'] } }),
      deps(jev(answers('writing', 1, { write: 0.1 })))
    )
    expect(d.profile?.needsWrite).toBe(true)
    expect(d.reasons).toContain('needs write (hint)')
  })

  it('estimates tokens from the prompt plus preload bytes', () => {
    const f = deriveFacts('abcd'.repeat(10), {
      files: [{ path: 'a.ts', bytes: 400 }],
      wikiDocs: [{ name: 'spec', bytes: 400 }]
    })
    expect(f.tokenEstimate).toBe(10 + 200)
    expect(f.needsLongCtx).toBe(false)
    expect(f.imageCount).toBe(0)
  })
})

// ── Escalation path + reasons ───────────────────────────────────────────────

describe('escalation path and reasons', () => {
  it('lists qualifying models in higher tiers, in ladder order, up to the ceiling', async () => {
    const d = await routeDelegate(input(), deps(jev(answers('writing', 1))))
    expect(d.model).toBe('openrouter:google/gemini-flash')
    expect(d.escalationPath).toEqual(['claude:sonnet', 'codex:gpt-5.3-codex-low', 'claude:opus'])
  })

  it('stops the escalation path at the ceiling and drops unqualified models', async () => {
    const d = await routeDelegate(
      input({ hints: { maxTier: 'standard' } }),
      deps(jev(answers('writing', 1)), {
        caps: { ...CAPS, 'codex:gpt-5.3-codex-low': { tools: false } }
      })
    )
    // needsWrite is off, so tools:false codex still qualifies — make it write.
    expect(d.escalationPath).toEqual(['claude:sonnet', 'codex:gpt-5.3-codex-low'])
    const w = await routeDelegate(
      input({ hints: { maxTier: 'standard' } }),
      deps(jev(answers('writing', 1, { write: 0.9 })), {
        caps: { ...CAPS, 'codex:gpt-5.3-codex-low': { tools: false } }
      })
    )
    expect(w.escalationPath).toEqual(['claude:sonnet'])
  })

  it('records the full reasoning trail and the decision metadata', async () => {
    const d = await routeDelegate(
      input({ config: { peerCap: true } as RouteInput['config'], orchestrator: 'claude:opus' }),
      deps(jev(answers('codegen', 5, { confidence: 0.3 })))
    )
    expect(d.reasons).toEqual([
      'peer cap: orchestrator claude:opus is strong → ceiling standard',
      'policy codegen × 5 → strong',
      'confidence 0.30 < 0.6 → +1 tier (strong)',
      'clamped strong → standard (local–standard)',
      'selected claude:sonnet (standard)'
    ])
    expect(d.decision).toEqual({ transport: 'typesafe', durationMs: 42, costUsd: 0.00001 })
    expect(d.source).toBe('jev')
  })
})

// ── Questions, state, ladder ────────────────────────────────────────────────

describe('profile questions and state', () => {
  it('asks all five questions, skipping taskClass when hinted', () => {
    expect(Object.keys(profileQuestionsFor())).toEqual(Object.keys(PROFILE_QUESTIONS))
    expect(Object.keys(profileQuestionsFor({ taskClass: 'codegen' }))).toEqual([
      'complexity',
      'needsWrite',
      'needsVision',
      'needsLongCtx'
    ])
    expect(PROFILE_QUESTIONS.complexity.levels).toHaveLength(5)
  })

  it('sends a hinted taskClass through the decision call and profile', async () => {
    const a = answers('reasoning', 1)
    delete a.taskClass
    const decisions = jev(a)
    const d = await routeDelegate(input({ hints: { taskClass: 'search' } }), deps(decisions))
    expect(decisions.decide.mock.calls[0][0].questions.taskClass).toBeUndefined()
    expect(d.profile?.taskClass).toBe('search')
  })

  it('includes names and sizes but never contents, and truncates the prompt', () => {
    const state = buildState('p'.repeat(200_000), {
      files: [{ path: 'src/a.ts', bytes: 2_048 }],
      wikiDocs: [{ name: 'spec', bytes: 10 }]
    })
    expect(state).toContain('- src/a.ts (2.0 KB)')
    expect(state).toContain('- spec (10 B)')
    expect(state).toContain('[… truncated …]')
    expect(state.length).toBeLessThanOrEqual(24_000 * 4)
  })

  it('collapses long manifests', () => {
    const files = Array.from({ length: 45 }, (_, i) => ({ path: `f${i}`, bytes: 1 }))
    expect(buildState('x', { files, wikiDocs: [] })).toContain('- … and 5 more')
  })
})

describe('validateLadder', () => {
  it('rejects non-ollama local entries, bad ids and duplicates', () => {
    const issues = validateLadder({
      local: ['ollama:qwen3:8b', 'claude:haiku'],
      cheap: ['nope', 'claude:haiku'],
      standard: ['claude:haiku'],
      strong: []
    })
    expect(issues.map((i) => [i.tier, i.id])).toEqual([
      ['local', 'claude:haiku'],
      ['cheap', 'nope'],
      ['standard', 'claude:haiku']
    ])
  })

  it('drops invalid entries from routing with a reason', async () => {
    const ladder = { ...LADDER, local: ['claude:haiku', ...LADDER.local] }
    const d = await routeDelegate(
      input({ config: { ladder } as RouteInput['config'] }),
      deps(jev(answers('read-digest', 1)))
    )
    expect(d.model).toBe('ollama:qwen3:8b')
    expect(d.reasons[0]).toContain('claude:haiku (invalid in local)')
  })

  it('covers every tier', () => {
    expect(TIERS).toEqual(['local', 'cheap', 'standard', 'strong'])
  })
})

describe('Try a route parity (RS10)', () => {
  it('picks what routeDelegate picks for every class × complexity × confidence', async () => {
    for (const preferLocal of [false, true]) {
      for (const taskClass of TASK_CLASSES) {
        for (const complexity of [1, 2, 3, 4, 5] as Complexity[]) {
          for (const confidence of [0.9, 0.3]) {
            const a = answers(taskClass, complexity, {
              confidence,
              write: taskClass === 'codegen' ? 0.9 : 0.1
            })
            const config = { ladder: LADDER, confidenceThreshold: 0.6, preferLocal, peerCap: false }
            const real = await routeDelegate(
              input({ prompt: 'x', config }),
              deps(jev(a), { runnable: (id) => id !== 'claude:haiku' })
            )
            const preview = decideRoute(
              {
                candidates: routeCandidates(
                  LADDER,
                  validateLadder(LADDER),
                  (id) => id !== 'claude:haiku',
                  { reasons: [] }
                ),
                capabilities: (id) => CAPS[id],
                confidenceThreshold: 0.6,
                preferLocal,
                hard: { write: false, vision: false, longCtx: false, tokenEstimate: 0 }
              },
              profileFromAnswers(a, {})!
            )
            expect(preview.model, `${taskClass} × ${complexity} @ ${confidence}`).toBe(real.model)
            expect(preview.escalationPath).toEqual(real.escalationPath)
          }
        }
      }
    }
  })
})
