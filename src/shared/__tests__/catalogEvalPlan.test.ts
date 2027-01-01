import { describe, expect, it } from 'vitest'
import {
  EVAL_BEST_BY,
  EVAL_MAX_MODELS,
  calibrationFactor,
  median,
  pickWinners,
  planEvaluationCycle,
  proposeEvictions,
  rankModels,
  stillInRunning,
  type EvalBestBy,
  type EvalPlanInput
} from '../catalog/evalPlan'
import type { EvalScore } from '../catalog/types'
import type { ModelTrustState } from '../security/types'

function all(model: string, tps: number, over: Partial<EvalScore> = {}): EvalScore[] {
  return (['chat', 'codingAgent', 'delegate'] as const).map((taskClass) => ({
    model,
    taskClass,
    medianTps: tps,
    passed: 3,
    runs: 3,
    sizeBytes: 100,
    flagged: false,
    ...over
  }))
}

const okState = (): ModelTrustState => 'external'

describe('planEvaluationCycle', () => {
  it('never plans a download: an uninstalled candidate is skipped', () => {
    const plan = planEvaluationCycle({
      candidates: ['gone:1b'],
      installed: [],
      stateOf: okState
    })
    expect(plan.run).toEqual([])
    expect(plan.skipped).toEqual([{ model: 'gone:1b', reason: 'Not installed.' }])
  })

  it('skips quarantined, blocked and unreadable models; runs trusted ones', () => {
    const states: Record<string, ModelTrustState> = {
      quar: 'quarantined',
      blocked: 'blocked',
      unreadable: 'unreadable',
      clean: 'tools'
    }
    const plan = planEvaluationCycle({
      candidates: ['quar', 'blocked', 'unreadable', 'clean'],
      installed: [
        { name: 'quar', size: 10 },
        { name: 'blocked', size: 10 },
        { name: 'unreadable', size: 10 },
        { name: 'clean', size: 10 }
      ],
      stateOf: (model: string): ModelTrustState => states[model] as ModelTrustState
    })
    expect(plan.run).toEqual([{ model: 'clean', sizeBytes: 10 }])
    expect(plan.skipped).toHaveLength(3)
    expect(plan.skipped.every((s) => s.model !== 'clean')).toBe(true)
  })

  it('runs duplicated candidates once and caps the run list', () => {
    const dupes = planEvaluationCycle({
      candidates: ['dup', 'dup'],
      installed: [{ name: 'dup', size: 10 }],
      stateOf: okState
    })
    expect(dupes.run).toEqual([{ model: 'dup', sizeBytes: 10 }])
    const many = planEvaluationCycle({
      candidates: ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8'],
      installed: [
        { name: 'm1', size: 1 },
        { name: 'm2', size: 2 },
        { name: 'm3', size: 3 },
        { name: 'm4', size: 4 },
        { name: 'm5', size: 5 },
        { name: 'm6', size: 6 },
        { name: 'm7', size: 7 },
        { name: 'm8', size: 8 }
      ],
      stateOf: okState
    })
    expect(many.run).toHaveLength(EVAL_MAX_MODELS)
    expect(many.run.map((r) => r.model)).toEqual(['m1', 'm2', 'm3', 'm4', 'm5', 'm6'])
    expect(many.skipped).toHaveLength(2)
  })
})

const MIB = 1024 * 1024
const GB = 1024 * MIB

/** Uninstalled models a, b, c, … of these sizes in GB, and a disk to put them on. */
function downloads(gb: number[], over: Partial<EvalPlanInput> = {}): EvalPlanInput {
  const names = gb.map((_, i) => String.fromCharCode(97 + i))
  return {
    candidates: names,
    installed: [],
    stateOf: okState,
    downloads: names.map((model, i) => ({ model, sizeBytes: gb[i] * GB })),
    disk: { budgetMiB: 20 * 1024, reserveMiB: 5 * 1024, managedBytes: 0, freeBytes: 100 * GB },
    ...over
  }
}

describe('planEvaluationCycle with downloads', () => {
  it('measures installed models first, then downloads from big to small', () => {
    const plan = planEvaluationCycle(
      downloads([4, 9], { candidates: ['a', 'here', 'b'], installed: [{ name: 'here', size: GB }] })
    )
    expect(plan.steps.map((s) => ('model' in s ? `${s.kind} ${s.model}` : s.kind))).toEqual([
      'evaluate here',
      'pull b',
      'evaluate b',
      'pull a',
      'evaluate a'
    ])
    expect(plan.blocked).toBeUndefined()
    expect(plan).toMatchObject({ downloadBytes: 13 * GB, peakBytes: 13 * GB, budgetBytes: 20 * GB })
  })

  it('names what is missing when the budget fits two of three and nothing may go', () => {
    const plan = planEvaluationCycle(downloads([8, 8, 8]))
    expect(plan.blocked).toMatchObject({
      model: 'c',
      code: 'OVER_BUDGET',
      shortfallBytes: 4 * GB
    })
    expect(plan.blocked?.reason).toContain('4.0 GB more')
  })

  it('plans to remove a loser when the user allowed it', () => {
    const plan = planEvaluationCycle(downloads([8, 8, 8], { evictable: ['a', 'b', 'c'] }))
    expect(plan.blocked).toBeUndefined()
    expect(plan.steps[4]).toEqual({
      kind: 'evict-interleave',
      from: ['a', 'b'],
      freeBytes: 4 * GB
    })
    expect(plan.peakBytes).toBe(20 * GB)
  })

  it('never counts on removing the only model that could have won', () => {
    const plan = planEvaluationCycle(downloads([15, 10], { evictable: ['a', 'b'] }))
    expect(plan.blocked).toMatchObject({ model: 'b', shortfallBytes: 5 * GB })
  })

  it('never plans to remove a model that may not go', () => {
    const plan = planEvaluationCycle(
      downloads([8, 8, 8], {
        candidates: ['mine', 'a', 'b', 'c'],
        installed: [{ name: 'mine', size: 30 * GB }],
        evictable: ['a', 'b', 'c']
      })
    )
    const removals = plan.steps.flatMap((s) => (s.kind === 'evict-interleave' ? s.from : []))
    expect(removals).toEqual(['a', 'b'])
  })

  it.each<[string, Partial<EvalPlanInput>, string]>([
    ['of unknown size', { downloads: [{ model: 'a' }] }, 'SIZE_UNKNOWN'],
    [
      'when free space is unknown',
      { disk: { budgetMiB: 0, reserveMiB: 1024, managedBytes: 0 } },
      'DISK_UNKNOWN'
    ],
    [
      'that would eat the reserve',
      { disk: { budgetMiB: 0, reserveMiB: 5 * 1024, managedBytes: 0, freeBytes: 6 * GB } },
      'UNDER_RESERVE'
    ]
  ])('blocks a download %s', (_name, over, code) => {
    const plan = planEvaluationCycle(downloads([4], { candidates: ['a'], ...over }))
    expect(plan.blocked).toMatchObject({ model: 'a', code })
    expect(plan.blocked?.reason).not.toBe('')
  })

  it('has no limits to keep when Ollama runs on another machine', () => {
    const plan = planEvaluationCycle(downloads([50, 60], { disk: undefined }))
    expect(plan.blocked).toBeUndefined()
    expect(plan.budgetBytes).toBeUndefined()
  })

  it('stays within the budget and the reserve at every step, whatever the sizes', () => {
    let seed = 7
    const random = (max: number): number => {
      seed = (seed * 48271) % 2147483647
      return seed % (max + 1)
    }
    let planned = 0
    let removals = 0
    for (let round = 0; round < 3000; round++) {
      const sizes = Array.from({ length: 3 + random(2) }, () => 1 + random(14))
      const names = sizes.map((_, i) => String.fromCharCode(97 + i))
      const disk = {
        budgetMiB: random(3) === 0 ? 0 : (5 + random(35)) * 1024,
        reserveMiB: random(8) * 1024,
        managedBytes: random(10) * GB,
        freeBytes: random(60) * GB,
        pendingBytes: random(3) * GB
      }
      const evictable = names.filter(() => random(1) === 1)
      const plan = planEvaluationCycle(downloads(sizes, { disk, evictable }))
      const budget = disk.budgetMiB > 0 ? disk.budgetMiB * MIB - disk.pendingBytes : Infinity
      const reserveMiB = disk.reserveMiB || (disk.budgetMiB > 0 ? 5120 : 0)
      const floor = reserveMiB > 0 ? reserveMiB * MIB + disk.pendingBytes : -Infinity
      let used = disk.managedBytes
      let free = disk.freeBytes
      const measured = new Set<string>()
      for (const step of plan.steps) {
        if (step.kind === 'evaluate') measured.add(step.model)
        if (step.kind === 'evict-interleave') {
          expect(step.from.every((m) => measured.has(m) && evictable.includes(m))).toBe(true)
          used -= step.freeBytes
          free += step.freeBytes
          removals++
        }
        if (step.kind !== 'pull') continue
        used += step.sizeBytes
        free -= step.sizeBytes
        expect(used).toBeLessThanOrEqual(budget)
        expect(free).toBeGreaterThanOrEqual(floor)
        expect(used).toBeLessThanOrEqual(plan.peakBytes)
      }
      if (plan.blocked) expect(plan.blocked.shortfallBytes).toBeGreaterThan(0)
      else {
        planned++
        expect(plan.steps.filter((s) => s.kind === 'pull')).toHaveLength(sizes.length)
      }
    }
    expect(planned).toBeGreaterThan(100)
    expect(removals).toBeGreaterThan(100)
  })
})

describe('pickWinners', () => {
  it('picks the faster model in every class', () => {
    const scores = [...all('fast', 10), ...all('slow', 5)]
    expect(pickWinners(scores, 'speed')).toEqual({
      chat: 'fast',
      codingAgent: 'fast',
      delegate: 'fast'
    })
  })

  it('breaks a speed tie with the smaller sizeBytes', () => {
    const scores = [...all('big', 10, { sizeBytes: 500 }), ...all('small', 10, { sizeBytes: 10 })]
    expect(pickWinners(scores, 'speed').chat).toBe('small')
  })

  it('ranks a flagged faster model after a clean slower one', () => {
    const scores = [...all('flaggy', 20, { flagged: true }), ...all('clean', 5, { flagged: false })]
    expect(pickWinners(scores, 'speed').chat).toBe('clean')
  })

  it.each([
    [2, 3],
    [2, 2],
    [0, 0]
  ])('gives a model that passed %i of %i finished runs nothing', (passed, runs) => {
    expect(pickWinners(all('flaky', 10, { passed, runs }), 'speed')).toEqual({})
  })
})

describe('what best means', () => {
  const scores = [
    ...all('huge', 100, { sizeBytes: 900 }),
    ...all('mid', 85, { sizeBytes: 500 }),
    ...all('tiny', 30, { sizeBytes: 100 }),
    ...all('wrong', 200, { sizeBytes: 50, passed: 2 })
  ]
  const order = (bestBy: EvalBestBy, from = scores): string[] =>
    rankModels(from, 'chat', bestBy).map((s) => s.model)

  it.each<[EvalBestBy, string[]]>([
    ['speed', ['huge', 'mid', 'tiny']],
    ['balanced', ['mid', 'huge', 'tiny']],
    ['size', ['tiny', 'mid', 'huge']]
  ])('ranks correct models by %s', (bestBy, expected) => {
    expect(order(bestBy)).toEqual(expected)
    expect(pickWinners(scores, bestBy).chat).toBe(expected[0])
  })

  it('counts a model at exactly 80% of the fastest as near enough', () => {
    const edge = [...all('top', 100, { sizeBytes: 9 }), ...all('edge', 80, { sizeBytes: 1 })]
    expect(order('balanced', edge)[0]).toBe('edge')
  })

  it.each<EvalBestBy>(['speed', 'balanced', 'size'])(
    'never puts a flagged model above a clean one by %s',
    (bestBy) => {
      const flagged = all('flagged', 500, { sizeBytes: 1, flagged: true })
      expect(order(bestBy, [...flagged, ...scores]).at(-1)).toBe('flagged')
    }
  )

  it('keeps a balanced loser that a faster model could still bring back', () => {
    const early = [...all('big', 100, { sizeBytes: 900 }), ...all('small', 82, { sizeBytes: 100 })]
    expect(pickWinners(early, 'balanced').chat).toBe('small')
    expect([...stillInRunning(early, 'balanced')].sort()).toEqual(['big', 'small'])
    const late = [...early, ...all('faster', 120, { sizeBytes: 2000 })]
    expect(pickWinners(late, 'balanced').chat).toBe('big')
  })

  it('never lets go of a model that ends up winning, whatever is measured next', () => {
    let seed = 7
    const next = (): number => {
      seed = (seed * 48271) % 2147483647
      return seed / 2147483647
    }
    for (const bestBy of EVAL_BEST_BY) {
      for (let round = 0; round < 200; round++) {
        const seen: EvalScore[] = []
        const dropped = new Set<string>()
        for (let i = 0; i < 6; i++) {
          const over = { sizeBytes: 1 + Math.floor(next() * 9), flagged: next() < 0.2 }
          seen.push(...all(`m${i}`, 1 + Math.floor(next() * 100), over))
          const running = stillInRunning(seen, bestBy)
          for (const s of seen) if (!running.has(s.model)) dropped.add(s.model)
        }
        expect(dropped).not.toContain(pickWinners(seen, bestBy).chat)
      }
    }
  })
})

describe('proposeEvictions', () => {
  it('proposes only managed, finished losers', () => {
    const scores = [
      ...all('managed', 10),
      ...all('unmanaged', 10),
      ...all('loser', 1),
      ...all('incomplete', 10, { runs: 2, passed: 2 })
    ]
    const winners = ['managed']
    const managed = (model: string): boolean => model !== 'unmanaged'
    const proposals = proposeEvictions(scores, winners, managed)
    expect(proposals).toEqual([{ model: 'loser', sizeBytes: 100 }])
    expect(proposals.some((c) => c.model === 'managed')).toBe(false)
    expect(proposals.some((c) => c.model === 'unmanaged')).toBe(false)
    expect(proposals.some((c) => c.model === 'incomplete')).toBe(false)
  })

  it('proposes nothing when there are no winners', () => {
    const scores = all('loser', 1)
    expect(proposeEvictions(scores, [], (): boolean => true)).toEqual([])
  })
})

describe('median', () => {
  it('handles odd, even and empty inputs', () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([1, 2])).toBe(1.5)
    expect(median([])).toBeUndefined()
  })
})

describe('calibrationFactor', () => {
  it('is the clamped median of measured/estimated', () => {
    expect(calibrationFactor([{ measured: 50, estimated: 100 }])).toBe(0.5)
    expect(calibrationFactor([{ measured: 1000, estimated: 1 }])).toBe(3)
    expect(calibrationFactor([{ measured: 1, estimated: 1000 }])).toBe(0.05)
  })

  it('is undefined with no usable pairs', () => {
    expect(calibrationFactor([])).toBeUndefined()
    expect(calibrationFactor([{ measured: 10, estimated: 0 }])).toBeUndefined()
  })
})
