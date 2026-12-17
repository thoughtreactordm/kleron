import { describe, expect, it } from 'vitest'
import { computeFirstPass, resolveSteering, type SteeringInput } from '../policy'

const base: SteeringInput = {
  prompt: 'do the thing',
  model: 'ollama:qwen4:35b-a3b-q4_K_M',
  allowBash: false
}

describe('resolveSteering â€” policy table', () => {
  it('digest: toolless, think off, 2048 cap, constant ctx', () => {
    const plan = resolveSteering({ ...base, jobKind: 'digest', files: ['a.ts'] })
    expect(plan.toolless).toBe(true)
    expect(plan.writable).toBe(false)
    expect(plan.disallowBash).toBe(true)
    expect(plan.runtime).toEqual({ numCtx: 32768, numPredict: 2048, think: 'off' })
    expect(plan.clauses.join(' ')).toMatch(/Do not call tools/)
    expect(plan.inferred).toBe(false)
  })

  it('review: toolless, think on, 6144 floor (A2)', () => {
    const plan = resolveSteering({ ...base, jobKind: 'review' })
    expect(plan.toolless).toBe(true)
    expect(plan.runtime?.think).toBe('on')
    expect(plan.runtime?.numPredict).toBeGreaterThanOrEqual(6144)
  })

  it('patch: writable, tools on, shell off, 3072 cap', () => {
    const plan = resolveSteering({
      ...base,
      jobKind: 'patch',
      needs: ['write'],
      files: ['a.ts']
    })
    expect(plan.writable).toBe(true)
    expect(plan.toolless).toBe(false)
    expect(plan.disallowBash).toBe(true)
    expect(plan.runtime).toEqual({ numCtx: 32768, numPredict: 3072, think: 'off' })
  })

  it('sweep vs greenfield vs rework caps and think intents', () => {
    expect(
      resolveSteering({ ...base, jobKind: 'sweep', needs: ['write'] }).runtime?.numPredict
    ).toBe(2048)
    const green = resolveSteering({ ...base, jobKind: 'greenfield', needs: ['write'] })
    expect(green.runtime?.numPredict).toBe(4096)
    expect(green.runtime?.think).toBe('off')
    expect(green.clauses.join(' ')).toMatch(/Write-first/)
    const rework = resolveSteering({ ...base, jobKind: 'rework', needs: ['write'] })
    expect(rework.runtime?.think).toBe('on')
    expect(rework.runtime?.numPredict).toBeGreaterThanOrEqual(6144)
  })

  it('gpt-oss floor: off→low, on→medium (A1/E1)', () => {
    const model = 'ollama:gpt-oss:20b'
    expect(resolveSteering({ ...base, model, jobKind: 'patch' }).runtime?.think).toBe('low')
    expect(resolveSteering({ ...base, model, jobKind: 'rework' }).runtime?.think).toBe('medium')
  })

  it('non-thinking families omit think; non-Ollama omits runtime entirely', () => {
    const coder = resolveSteering({
      ...base,
      model: 'ollama:qwen3-coder:30b',
      jobKind: 'patch'
    })
    expect(coder.runtime).toEqual({ numCtx: 32768, numPredict: 3072 })
    const cloud = resolveSteering({ ...base, model: 'openrouter:x/y', jobKind: 'patch' })
    expect(cloud.runtime).toBeUndefined()
  })

  it('never emits num_gpu or temperature (A3/E3/E6)', () => {
    for (const jobKind of ['digest', 'patch', 'sweep', 'greenfield', 'rework', 'review'] as const) {
      const runtime = resolveSteering({ ...base, jobKind }).runtime ?? {}
      expect(Object.keys(runtime)).not.toContain('numGpu')
      expect(Object.keys(runtime)).not.toContain('temperature')
    }
  })

  it('shell needs both the opt-in and the global allow (card 01MA2JZZâ€¦)', () => {
    const denied = resolveSteering({
      ...base,
      jobKind: 'patch',
      needs: ['write', 'shell'],
      allowBash: false
    })
    expect(denied.disallowBash).toBe(true)
    expect(denied.warnings).toContain('shell-not-allowed-globally')
    const allowed = resolveSteering({
      ...base,
      jobKind: 'patch',
      needs: ['write', 'shell'],
      allowBash: true
    })
    expect(allowed.disallowBash).toBe(false)
    // Without the opt-in, shell stays withheld even when globally allowed.
    expect(
      resolveSteering({ ...base, jobKind: 'patch', needs: ['write'], allowBash: true }).disallowBash
    ).toBe(true)
  })

  it('noTools forces toolless, but never over a write/shell need', () => {
    expect(resolveSteering({ ...base, noTools: true }).toolless).toBe(true)
    expect(
      resolveSteering({ ...base, noTools: true, needs: ['write'], jobKind: 'patch' }).toolless
    ).toBe(false)
    expect(
      resolveSteering({ ...base, noTools: true, needs: ['shell'], allowBash: true }).toolless
    ).toBe(false)
  })
})

describe('resolveSteering â€” inference (caller omitted jobKind)', () => {
  it('read-only + preloaded → digest; review-shaped prompt → review', () => {
    expect(resolveSteering({ ...base, files: ['a.ts'] }).jobKind).toBe('digest')
    const review = resolveSteering({
      ...base,
      files: ['a.ts'],
      prompt: 'Adversarial review: list edge-case bugs in this diff'
    })
    expect(review.jobKind).toBe('review')
    expect(review.inferred).toBe(true)
  })

  it('write + 1â€“2 preloaded files → patch', () => {
    const plan = resolveSteering({
      ...base,
      needs: ['write'],
      files: ['a.ts', 'b.ts']
    })
    expect(plan.jobKind).toBe('patch')
  })

  it('write + no preload + old→new pairs → sweep', () => {
    const plan = resolveSteering({
      ...base,
      needs: ['write'],
      prompt: 'src/a.ts: "foo" → "bar"\nsrc/b.ts: "x" → "y"'
    })
    expect(plan.jobKind).toBe('sweep')
  })

  it('write + absent *.test.ts target → greenfield with micro-spec', () => {
    const plan = resolveSteering({
      ...base,
      needs: ['write'],
      prompt: 'Write src/foo/bar.dom.test.ts covering the widget',
      targetExists: false
    })
    expect(plan.jobKind).toBe('greenfield')
    expect(plan.microSpec).toBe('kleron-tests')
    expect(plan.warnings).toContain('mount-not-preloaded')
  })

  it('reworkOf → rework even without a caller kind', () => {
    const plan = resolveSteering({ ...base, needs: ['write'], reworkOf: 'dlg-x-3' })
    expect(plan.jobKind).toBe('rework')
  })

  it('caller kind always wins over inference', () => {
    const plan = resolveSteering({
      ...base,
      jobKind: 'digest',
      needs: ['write'],
      files: ['a.ts']
    })
    expect(plan.jobKind).toBe('digest')
    expect(plan.inferred).toBe(false)
    // Needs outrank the kind's surface: a write need is never toolless.
    expect(plan.toolless).toBe(false)
    expect(plan.writable).toBe(true)
  })
})

describe('resolveSteering â€” advisory warnings', () => {
  it('patch over 2 preloaded files and digest over budget', () => {
    expect(
      resolveSteering({
        ...base,
        jobKind: 'patch',
        needs: ['write'],
        files: ['a.ts', 'b.ts', 'c.ts']
      }).warnings
    ).toContain('semantic-over-file-cap')
    expect(
      resolveSteering({
        ...base,
        jobKind: 'digest',
        files: ['a', 'b', 'c', 'd', 'e']
      }).warnings
    ).toContain('digest-over-preload-budget')
  })

  it('large patched file warns for anchors; round-cost warns past ~60k tokens (A4)', () => {
    const big = resolveSteering({
      ...base,
      jobKind: 'patch',
      needs: ['write'],
      files: ['big.ts'],
      manifest: [{ path: 'big.ts', bytes: 40_000 }]
    })
    expect(big.warnings).toContain('large-file-needs-anchors')
    // 55 KB digest â‰ˆ 15.7k tokens Ã— 1 round: under. A 4-round patch of 60 KB trips it.
    const rounds = resolveSteering({
      ...base,
      jobKind: 'patch',
      needs: ['write'],
      files: ['a.ts'],
      manifest: [{ path: 'a.ts', bytes: 60_000 }]
    })
    expect(rounds.warnings).toContain('round-cost-high')
  })
})

describe('computeFirstPass (A5)', () => {
  const ok = { success: true, doneReason: 'stop', calls: 2, writable: false }

  it('read-only success under every bar passes without gates', () => {
    expect(computeFirstPass(ok)).toBe(true)
  })

  it('length-cap, â‰¥8 calls and failure never pass', () => {
    expect(computeFirstPass({ ...ok, doneReason: 'length' })).toBe(false)
    expect(computeFirstPass({ ...ok, calls: 8 })).toBe(false)
    expect(computeFirstPass({ ...ok, success: false })).toBe(false)
  })

  it('writable needs gates present and passing', () => {
    const w = { ...ok, writable: true }
    expect(computeFirstPass(w)).toBe(false)
    expect(computeFirstPass({ ...w, gates: [] })).toBe(false)
    expect(computeFirstPass({ ...w, gates: [{ passed: false }] })).toBe(false)
    expect(computeFirstPass({ ...w, gates: [{ passed: true }] })).toBe(true)
  })
})
