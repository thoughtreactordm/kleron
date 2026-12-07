import { describe, expect, it, vi } from 'vitest'
import type { TierLadder } from '../../../../../shared/delegate/route'
import { ANTIGRAVITY_DELEGATE_NOTE, DelegateIdError } from '../../delegateId'
import { DecisionUnavailableError } from '../../../decision/types'
import { previewRoute, resolveDelegate, type ResolveDelegateEnv } from '../resolveDelegate'
import type { RouteDeps, RouterConfig } from '../types'

const LADDER: TierLadder = {
  local: ['ollama:qwen3:8b'],
  cheap: ['claude:haiku'],
  standard: ['claude:sonnet'],
  strong: ['claude:opus']
}

const ROUTER: RouterConfig & { escalateOnFailure: boolean } = {
  ladder: LADDER,
  confidenceThreshold: 0.6,
  preferLocal: true,
  peerCap: true,
  escalateOnFailure: true
}

/** Every ladder model runnable; Jev unavailable, so the heuristic profiles. */
function deps(runnable: (id: string) => boolean = () => true): RouteDeps {
  return {
    decisions: { decide: () => Promise.reject(new DecisionUnavailableError([])) },
    isRunnable: runnable,
    capabilities: () => ({ tools: true, contextLength: 200_000 })
  }
}

function env(overrides: Partial<ResolveDelegateEnv> = {}): ResolveDelegateEnv {
  return {
    defaultDelegate: 'claude:haiku',
    router: ROUTER,
    prepare: async () => ({ preload: { files: [], wikiDocs: [] }, deps: deps() }),
    ...overrides
  }
}

const SUMMARIZE = 'Summarize the attached notes in three bullets.'

describe('resolveDelegate', () => {
  it('explicit id wins untouched, and never routes', async () => {
    const prepare = vi.fn()
    const got = await resolveDelegate(
      { explicit: ' ollama:qwen3:8b ', prompt: SUMMARIZE, hints: { minTier: 'strong' } },
      env({ prepare })
    )
    expect(got).toEqual({ id: 'ollama:qwen3:8b', source: 'explicit' })
    expect(prepare).not.toHaveBeenCalled()
  })

  it('a malformed explicit id throws DelegateIdError', async () => {
    await expect(resolveDelegate({ explicit: 'nope', prompt: 'x' }, env())).rejects.toBeInstanceOf(
      DelegateIdError
    )
  })

  describe('Antigravity is excluded (WS40-1)', () => {
    it('an explicit Antigravity id is refused before the pre-flight or the router', async () => {
      const available = vi.fn()
      const prepare = vi.fn()
      await expect(
        resolveDelegate(
          { explicit: 'antigravity:gemini-4-argon-medium', prompt: 'x' },
          env({ available, prepare })
        )
      ).rejects.toMatchObject({
        name: 'DelegateIdError',
        kind: 'excluded',
        message: expect.stringMatching(/Google account, Gemini API key, or Vertex/)
      })
      expect(available).not.toHaveBeenCalled()
      expect(prepare).not.toHaveBeenCalled()
    })

    it('a configured default naming Antigravity is refused with the same error', async () => {
      await expect(
        resolveDelegate(
          { prompt: 'x' },
          env({ router: null, defaultDelegate: 'antigravity:gemini-4-argon-medium' })
        )
      ).rejects.toMatchObject({ kind: 'excluded' })
    })

    it('a profile ladder naming Antigravity skips it with a note and routes to the next model', async () => {
      const router = {
        ...ROUTER,
        ladder: { ...LADDER, cheap: ['antigravity:gemini-4-argon-medium', 'claude:haiku'] }
      }
      const got = await resolveDelegate(
        { prompt: SUMMARIZE, hints: { minTier: 'cheap', maxTier: 'cheap' } },
        env({ router })
      )
      expect(got).toMatchObject({ id: 'claude:haiku', source: 'router' })
      expect(got?.route?.reasons.join('\n')).toContain(
        `antigravity:gemini-4-argon-medium (${ANTIGRAVITY_DELEGATE_NOTE})`
      )
    })
  })

  describe('pre-flight through env.available (WS21-15)', () => {
    const miss = {
      ok: false,
      reason: 'not in the catalog',
      available: [{ id: 'openrouter:qwen/qwen3-coder', label: 'Qwen3 Coder' }]
    }

    it('an explicit id the brand cannot run throws `unavailable`, naming the ids it can', async () => {
      const available = vi.fn().mockResolvedValue(miss)
      const promise = resolveDelegate(
        { explicit: 'openrouter:qwen/qwen4', prompt: 'x' },
        env({ available })
      )
      await expect(promise).rejects.toMatchObject({
        name: 'DelegateIdError',
        kind: 'unavailable',
        message: expect.stringMatching(
          /"openrouter:qwen\/qwen4" is not available: not in the catalog\. .*openrouter:qwen\/qwen3-coder \(Qwen3 Coder\)/
        )
      })
      expect(available).toHaveBeenCalledWith('openrouter:qwen/qwen4')
    })

    it('an explicit id that passes resolves as before', async () => {
      const available = vi.fn().mockResolvedValue({ ok: true })
      const got = await resolveDelegate(
        { explicit: 'openrouter:qwen/qwen3-coder', prompt: 'x' },
        env({ available })
      )
      expect(got).toEqual({ id: 'openrouter:qwen/qwen3-coder', source: 'explicit' })
    })

    it('the configured default is checked too', async () => {
      const available = vi.fn().mockResolvedValue({ ok: false, reason: 'not installed' })
      await expect(
        resolveDelegate({ prompt: 'x' }, env({ router: null, available }))
      ).rejects.toMatchObject({ kind: 'unavailable' })
      expect(available).toHaveBeenCalledWith('claude:haiku')
    })

    it('a router pick is not re-checked: the ladder is already roster-gated', async () => {
      const available = vi.fn().mockResolvedValue(miss)
      const got = await resolveDelegate({ prompt: SUMMARIZE }, env({ available }))
      expect(got?.source).toBe('router')
      expect(available).not.toHaveBeenCalled()
    })

    it('without env.available nothing is checked (pure callers, previews)', async () => {
      const got = await resolveDelegate({ explicit: 'openrouter:qwen/qwen4', prompt: 'x' }, env())
      expect(got).toEqual({ id: 'openrouter:qwen/qwen4', source: 'explicit' })
    })
  })

  it('router off → the default delegate, or null when none is set', async () => {
    const prepare = vi.fn()
    expect(await resolveDelegate({ prompt: SUMMARIZE }, env({ router: null, prepare }))).toEqual({
      id: 'claude:haiku',
      source: 'default'
    })
    expect(
      await resolveDelegate({ prompt: SUMMARIZE }, env({ router: null, defaultDelegate: '' }))
    ).toBeNull()
    expect(prepare).not.toHaveBeenCalled()
  })

  it('router on → the router pick, with its route and escalation target', async () => {
    const got = await resolveDelegate({ prompt: SUMMARIZE, orchestrator: 'claude:opus' }, env())
    expect(got?.source).toBe('router')
    expect(got?.id).toBe('ollama:qwen3:8b')
    expect(got?.route?.tier).toBe('local')
    // Peer cap under an Opus orchestrator stops the path at standard.
    expect(got?.route?.escalationPath).toEqual(['claude:haiku', 'claude:sonnet'])
    expect(got?.escalation).toEqual({ model: 'claude:haiku', tier: 'cheap' })
  })

  it('over budget → the router clamps to ≤ cheap, while an explicit id still runs', async () => {
    const overBudget = 'daily budget $1.00 reached ($1.20 spent today)'
    const hard = 'Design and prove a lock-free concurrent queue with formal invariants.'
    const got = await resolveDelegate(
      { prompt: hard, hints: { taskClass: 'reasoning', minTier: 'strong' }, overBudget },
      env()
    )
    expect(got?.source).toBe('router')
    expect(['local', 'cheap']).toContain(got?.route?.tier)
    expect(got?.route?.reasons).toContain(`over budget: ${overBudget} → ceiling cheap`)

    expect(
      await resolveDelegate({ explicit: 'claude:opus', prompt: hard, overBudget }, env())
    ).toEqual({ id: 'claude:opus', source: 'explicit' })
  })

  it('router on passes hints through', async () => {
    const got = await resolveDelegate(
      {
        prompt: 'Implement a parser for the config file and write tests.',
        hints: { taskClass: 'codegen', minTier: 'standard', needs: ['write'] },
        orchestrator: 'claude:opus'
      },
      env()
    )
    expect(got).toMatchObject({ id: 'claude:sonnet', source: 'router' })
    expect(got?.route?.tier).toBe('standard')
    // Standard is the peer-capped ceiling: nothing left to escalate to.
    expect(got?.escalation).toBeUndefined()
  })

  it('escalateOnFailure off → no escalation target', async () => {
    const got = await resolveDelegate(
      { prompt: SUMMARIZE },
      env({ router: { ...ROUTER, escalateOnFailure: false } })
    )
    expect(got?.source).toBe('router')
    expect(got?.escalation).toBeUndefined()
  })

  it('router yields nothing → falls back to the default, then to null', async () => {
    const onRouteFailed = vi.fn()
    const empty = env({
      prepare: async () => ({ preload: { files: [], wikiDocs: [] }, deps: deps(() => false) }),
      onRouteFailed
    })
    expect(await resolveDelegate({ prompt: SUMMARIZE }, empty)).toEqual({
      id: 'claude:haiku',
      source: 'default'
    })
    expect(onRouteFailed).toHaveBeenCalledOnce()
    expect(onRouteFailed.mock.calls[0][0].join(' ')).toMatch(/not runnable/)

    expect(
      await resolveDelegate({ prompt: SUMMARIZE }, { ...empty, defaultDelegate: '' })
    ).toBeNull()
  })

  it('an empty ladder falls back the same way', async () => {
    const got = await resolveDelegate(
      { prompt: SUMMARIZE },
      env({
        router: { ...ROUTER, ladder: { local: [], cheap: [], standard: [], strong: [] } }
      })
    )
    expect(got).toEqual({ id: 'claude:haiku', source: 'default' })
  })

  it('rethrows when aborted mid-route instead of falling back', async () => {
    const controller = new AbortController()
    const got = resolveDelegate(
      { prompt: SUMMARIZE, signal: controller.signal },
      env({
        prepare: async () => {
          controller.abort()
          throw new Error('aborted')
        }
      })
    )
    await expect(got).rejects.toThrow('aborted')
  })
})

describe('previewRoute', () => {
  it('returns the full route decision the router would make', async () => {
    const got = await previewRoute({ prompt: SUMMARIZE, orchestrator: 'claude:opus' }, env())
    expect(got).toMatchObject({
      routed: true,
      model: 'ollama:qwen3:8b',
      tier: 'local',
      baseTier: 'local',
      source: 'heuristic',
      escalationPath: ['claude:haiku', 'claude:sonnet']
    })
    if (!got.routed) throw new Error('expected a route')
    expect(got.profile?.taskClass).toBe('read-digest')
    expect(got.confidence).toBe(got.profile?.confidence)
    expect(got.reasons.length).toBeGreaterThan(0)
  })

  it('passes hints through like a real call', async () => {
    const got = await previewRoute({ prompt: SUMMARIZE, hints: { minTier: 'standard' } }, env())
    expect(got).toMatchObject({ routed: true, model: 'claude:sonnet', tier: 'standard' })
  })

  it('reports why routing found nothing and what it would fall back to', async () => {
    const onRouteFailed = vi.fn()
    const got = await previewRoute(
      { prompt: SUMMARIZE },
      env({
        prepare: async () => ({ preload: { files: [], wikiDocs: [] }, deps: deps(() => false) }),
        onRouteFailed
      })
    )
    expect(got).toMatchObject({ routed: false, fallback: 'claude:haiku' })
    if (got.routed) throw new Error('expected no route')
    expect(got.reasons.join(' ')).toMatch(/not runnable/)
    // The preview reports the failure itself; the real call's warn hook stays quiet.
    expect(onRouteFailed).not.toHaveBeenCalled()
  })

  it('says so when the router is off', async () => {
    const prepare = vi.fn()
    expect(await previewRoute({ prompt: SUMMARIZE }, env({ router: null, prepare }))).toEqual({
      routed: false,
      reasons: ['smart routing is off'],
      fallback: 'claude:haiku'
    })
    expect(prepare).not.toHaveBeenCalled()
  })

  it('reports a default the brand cannot run as no fallback instead of throwing', async () => {
    const available = vi.fn().mockResolvedValue({ ok: false, reason: 'claude CLI not installed' })
    const got = await previewRoute({ prompt: SUMMARIZE }, env({ router: null, available }))
    expect(got).toMatchObject({ routed: false, fallback: null })
    if (got.routed) throw new Error('expected no route')
    expect(got.reasons.join(' ')).toMatch(
      /"claude:haiku" is not available: claude CLI not installed/
    )
  })
})

describe('profile floor (spec-familiar-sidekick SK8)', () => {
  const FLOORED = { ...ROUTER, profile: 'Research', minTier: 'standard' as const }

  it('never routes below the floor, whatever the task or the budget', async () => {
    const got = await resolveDelegate(
      { prompt: SUMMARIZE, orchestrator: 'claude:opus' },
      env({ router: FLOORED })
    )
    expect(got).toMatchObject({ source: 'router', id: 'claude:sonnet' })
    expect(got?.route?.reasons).toContain('profile floor standard')
    // A hint can't lower it.
    const hinted = await resolveDelegate(
      { prompt: SUMMARIZE, hints: { maxTier: 'local' } },
      env({ router: FLOORED })
    )
    expect(hinted?.route?.tier).toBe('standard')
    // Over budget the ceiling drops to cheap, under the floor: nothing routes, and the
    // cheap default is below the floor too.
    await expect(
      resolveDelegate({ prompt: SUMMARIZE, overBudget: 'daily' }, env({ router: FLOORED }))
    ).rejects.toThrow(/"Research" routing profile has a standard floor/)
  })

  it('falls back to the default only when it sits on the ladder at or above the floor', async () => {
    const onlyLocal = env({
      router: FLOORED,
      prepare: async () => ({
        preload: { files: [], wikiDocs: [] },
        deps: deps((id) => id.startsWith('ollama:'))
      })
    })
    await expect(resolveDelegate({ prompt: SUMMARIZE }, onlyLocal)).rejects.toThrow(
      /standard floor/
    )
    expect(
      await resolveDelegate({ prompt: SUMMARIZE }, { ...onlyLocal, defaultDelegate: 'claude:opus' })
    ).toEqual({ id: 'claude:opus', source: 'default' })
    expect(await previewRoute({ prompt: SUMMARIZE }, onlyLocal)).toMatchObject({
      routed: false,
      fallback: null,
      reasons: expect.arrayContaining([expect.stringMatching(/standard floor/)])
    })
  })
})
