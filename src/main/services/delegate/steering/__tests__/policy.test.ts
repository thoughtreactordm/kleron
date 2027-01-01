import { describe, expect, it } from 'vitest'
import {
  computeFirstPass,
  isTestPath,
  promptPathHints,
  resolveSteering,
  type SteeringInput
} from '../policy'

const base: SteeringInput = {
  prompt: 'do the thing',
  model: 'ollama:qwen4:35b-a3b-q4_K_M',
  allowBash: false
}

describe('resolveSteering — policy table', () => {
  it('digest: toolless, think off, 2048 cap, no context of its own', () => {
    const plan = resolveSteering({ ...base, jobKind: 'digest', files: ['a.ts'] })
    expect(plan.toolless).toBe(true)
    expect(plan.writable).toBe(false)
    expect(plan.disallowBash).toBe(true)
    expect(plan.runtime).toEqual({ numPredict: 2048, think: 'off' })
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
    expect(plan.runtime).toEqual({ numPredict: 3072, think: 'off' })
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
    expect(coder.runtime).toEqual({ numPredict: 3072 })
    const cloud = resolveSteering({ ...base, model: 'openrouter:x/y', jobKind: 'patch' })
    expect(cloud.runtime).toBeUndefined()
  })

  it('names no language or tool in its clauses', () => {
    for (const jobKind of ['digest', 'patch', 'sweep', 'greenfield', 'rework', 'review'] as const) {
      const text = resolveSteering({ ...base, jobKind, needs: ['write'] }).clauses.join(' ')
      expect(text).not.toMatch(/vitest|jest|eslint|prettier|tsc|npm/i)
      if (jobKind === 'patch' || jobKind === 'sweep') {
        expect(text).toContain('tests, linters, or typecheckers')
      }
    }
  })

  it('never emits num_gpu or temperature (A3/E3/E6)', () => {
    for (const jobKind of ['digest', 'patch', 'sweep', 'greenfield', 'rework', 'review'] as const) {
      const runtime = resolveSteering({ ...base, jobKind }).runtime ?? {}
      expect(Object.keys(runtime)).not.toContain('numGpu')
      expect(Object.keys(runtime)).not.toContain('temperature')
    }
  })

  it('shell needs both the opt-in and the global allow', () => {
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

describe('resolveSteering — inference (caller omitted jobKind)', () => {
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

  it('a read-only job with nothing preloaded keeps its tools, unless the caller says otherwise', () => {
    for (const prompt of ['Find every caller of parseConfig', 'Review src/a.ts for bugs']) {
      expect(resolveSteering({ ...base, prompt })).toMatchObject({ toolless: false, clauses: [] })
      expect(resolveSteering({ ...base, prompt, files: ['a.ts'] }).toolless).toBe(true)
      expect(resolveSteering({ ...base, prompt, wikiDocs: ['a.md'] }).toolless).toBe(true)
      expect(resolveSteering({ ...base, prompt, jobKind: 'digest' }).toolless).toBe(true)
      expect(resolveSteering({ ...base, prompt, noTools: true }).toolless).toBe(true)
    }
  })

  it('write + 1–2 preloaded files → patch', () => {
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
      targetExists: false,
      mountTsExists: true
    })
    expect(plan.jobKind).toBe('greenfield')
    expect(plan.microSpec).toBe('kleron-tests')
    expect(plan.warnings).not.toContain('mount-not-preloaded')
  })

  it('in a Kleron project missing mount.ts the micro-spec does not apply but the warning fires', () => {
    const plan = resolveSteering({
      ...base,
      needs: ['write'],
      prompt: 'Write src/foo/bar.dom.test.ts covering the widget',
      targetExists: false,
      mountTsExists: false
    })
    expect(plan.jobKind).toBe('greenfield')
    expect(plan.microSpec).toBeUndefined()
    expect(plan.warnings).toContain('mount-not-preloaded')
  })

  it('a non-Kleron project (mount state unknown) gets neither the micro-spec nor the warning', () => {
    const plan = resolveSteering({
      ...base,
      needs: ['write'],
      prompt: 'Write src/foo/bar.dom.test.ts covering the widget',
      targetExists: false
    })
    expect(plan.microSpec).toBeUndefined()
    expect(plan.warnings).not.toContain('mount-not-preloaded')
  })

  it('an explicit patch writing a new test file also gets the micro-spec', () => {
    const plan = resolveSteering({
      ...base,
      jobKind: 'patch',
      needs: ['write'],
      prompt: 'Write src/foo/bar.dom.test.ts covering the widget',
      targetExists: false,
      mountTsExists: true
    })
    expect(plan.microSpec).toBe('kleron-tests')
  })

  it('a job that is not writing a test gets no micro-spec', () => {
    const plan = resolveSteering({
      ...base,
      needs: ['write'],
      prompt: 'Edit src/foo/bar.ts',
      mountTsExists: true
    })
    expect(plan.microSpec).toBeUndefined()
  })

  it('reworkOf → rework even without a caller kind', () => {
    const plan = resolveSteering({ ...base, needs: ['write'], reworkOf: 'dlg-x-3' })
    expect(plan.jobKind).toBe('rework')
  })

  it('a spent rework budget warns even under an explicit non-rework kind', () => {
    const plan = resolveSteering({
      ...base,
      jobKind: 'patch',
      needs: ['write'],
      reworkOf: 'dlg-x-3',
      reworkBudgetSpent: true
    })
    expect(plan.warnings).toContain('rework-budget-spent')
  })

  it('a spent rework budget warns (never refuses)', () => {
    const plan = resolveSteering({
      ...base,
      needs: ['write'],
      reworkOf: 'dlg-x-3',
      reworkBudgetSpent: true
    })
    expect(plan.jobKind).toBe('rework')
    expect(plan.warnings).toContain('rework-budget-spent')
  })

  it('no budget warning without the spent flag or without reworkOf', () => {
    expect(
      resolveSteering({ ...base, needs: ['write'], reworkOf: 'dlg-x-3' }).warnings
    ).not.toContain('rework-budget-spent')
    expect(
      resolveSteering({ ...base, needs: ['write'], reworkBudgetSpent: true }).warnings
    ).not.toContain('rework-budget-spent')
  })

  it('steering off: no kind defaults, no clauses, no runtime, no micro-spec', () => {
    const plan = resolveSteering({
      ...base,
      jobKind: 'greenfield',
      needs: ['write'],
      prompt: 'Write src/foo/bar.dom.test.ts covering the widget',
      targetExists: false,
      mountTsExists: true,
      steeringEnabled: false
    })
    expect(plan.clauses).toEqual([])
    expect(plan.runtime).toBeUndefined()
    expect(plan.microSpec).toBeUndefined()
    expect(plan.writable).toBe(true)
  })

  it('steering off: a digest-shaped call is not forced toolless or shell-less', () => {
    const plan = resolveSteering({
      ...base,
      jobKind: 'digest',
      needs: ['shell'],
      allowBash: true,
      steeringEnabled: false
    })
    expect(plan.toolless).toBe(false)
    expect(plan.disallowBash).toBe(false)
  })

  it('steering off: explicit noTools and the shell setting still apply', () => {
    const explicit = resolveSteering({
      ...base,
      jobKind: 'digest',
      noTools: true,
      allowBash: true,
      steeringEnabled: false
    })
    expect(explicit.toolless).toBe(true)

    const shellOff = resolveSteering({
      ...base,
      jobKind: 'patch',
      needs: ['shell'],
      allowBash: false,
      steeringEnabled: false
    })
    expect(shellOff.disallowBash).toBe(true)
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

describe('resolveSteering — advisory warnings', () => {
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
    // 55 KB digest ≈ 15.7k tokens × 1 round: under. A 4-round patch of 60 KB trips it.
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

describe('warn mode', () => {
  const warn: SteeringInput = { ...base, steeringMode: 'warn' }

  it.each([
    { jobKind: 'digest' as const, files: ['a.ts'] },
    { jobKind: 'patch' as const, needs: ['write'], files: ['a.ts', 'b.ts', 'c.ts'] },
    {
      reworkOf: 'dlg-1',
      needs: ['write'],
      reworkFiles: [{ path: 'a.ts', lines: [1], totalLines: 9, bytes: 90 }]
    },
    {
      needs: ['write'],
      prompt: 'Write src/a.dom.test.ts',
      targetExists: false,
      mountTsExists: true
    }
  ])('suggests what enforcing would do, and does none of it: %o', (call) => {
    const enforced = resolveSteering({ ...base, ...call })
    const plan = resolveSteering({ ...warn, ...call })
    const { toolless, runtime, clauses, microSpec, reworkFiles, ...rest } = enforced
    const defaults = { toolless, runtime, clauses, microSpec, reworkFiles }
    expect(plan).toEqual({
      ...rest,
      toolless: false,
      disallowBash: true,
      clauses: [],
      recommended: JSON.parse(JSON.stringify(defaults))
    })
  })

  it('still does what the caller asked for', () => {
    expect(resolveSteering({ ...warn, noTools: true }).toolless).toBe(true)
    const shell = resolveSteering({ ...warn, needs: ['shell'], allowBash: true })
    expect(shell.disallowBash).toBe(false)
  })

  it('recommends nothing while steering is off', () => {
    const plan = resolveSteering({ ...warn, jobKind: 'digest', steeringEnabled: false })
    expect(plan).not.toHaveProperty('recommended')
  })

  it('leaves no trace in a plan that is enforced', () => {
    expect(resolveSteering({ ...base, steeringMode: 'enforce' })).toEqual(resolveSteering(base))
    expect(resolveSteering(base)).not.toHaveProperty('recommended')
  })

  it('uses probed thinking flags and covers gemma4 fallback for think defaults', () => {
    const gemma = resolveSteering({
      ...base,
      model: 'ollama:gemma4:e4b',
      jobKind: 'digest'
    })
    expect(gemma.runtime?.think).toBe('off')

    const probedCustom = resolveSteering({
      ...base,
      model: 'ollama:custom-future:7b',
      modelThinking: true,
      jobKind: 'digest'
    })
    expect(probedCustom.runtime?.think).toBe('off')

    const probedNonThinking = resolveSteering({
      ...base,
      model: 'ollama:qwen4:nonthinking',
      modelThinking: false,
      jobKind: 'rework'
    })
    expect(probedNonThinking.runtime?.think).toBeUndefined()
  })
})

describe('promptPathHints', () => {
  const targets = (prompt: string, root?: string): string[] =>
    promptPathHints(prompt, root).filter(isTestPath)

  it.each([
    'src/a.test.ts',
    'src/a.spec.ts',
    'src/a.dom.test.ts',
    'src/a.spec.tsx',
    'test/a.test.mjs'
  ])('finds %s as a test target', (path) => {
    expect(targets(`Write ${path}, then stop.`)).toEqual([path])
    expect(targets(`Write \`./${path}\`.`)).toEqual([path])
  })

  it.each([
    'Output of /tmp/foo.test.ts follows',
    'See ../other/foo.test.ts and ~/foo.test.ts',
    'I ran bash -c "npx vitest run src/foo.test.ts" and it failed',
    "I ran sh -lc 'cat src/foo.test.ts' first",
    'Docs: https://example.com/foo.test.ts'
  ])('finds no test target in: %s', (prompt) => {
    expect(targets(prompt)).toEqual([])
    expect(targets(prompt, '/work/proj')).toEqual([])
  })

  it('reads an absolute path against the project it is in', () => {
    expect(targets('Write /work/proj/src/a.test.ts', '/work/proj')).toEqual(['src/a.test.ts'])
    expect(targets('Write /work/proj-2/src/a.test.ts', '/work/proj')).toEqual([])
    expect(targets('Write c:\\Work\\src\\a.test.ts', 'C:\\work')).toEqual(['src/a.test.ts'])
  })

  it('counts one file once, however it is spelled', () => {
    const prompt = 'Edit src/a.ts, ./src/a.ts, src\\a.ts and /work/proj/src/a.ts'
    expect(promptPathHints(prompt, '/work/proj')).toEqual(['src/a.ts'])
  })

  it('makes a new .spec. file a greenfield job', () => {
    const plan = resolveSteering({
      ...base,
      needs: ['write'],
      prompt: 'Write src/a.spec.ts for the parser',
      targetExists: false
    })
    expect(plan.jobKind).toBe('greenfield')
  })
})

describe('computeFirstPass (A5)', () => {
  const ok = { success: true, doneReason: 'stop', calls: 2, writable: false }

  it('read-only success under every bar passes without gates', () => {
    expect(computeFirstPass(ok)).toBe(true)
  })

  it('length-cap, ≥8 calls and failure never pass', () => {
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
