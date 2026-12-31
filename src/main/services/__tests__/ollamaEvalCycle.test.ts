import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EvalProgress, EvalResult, LedgerTrust } from '../../../shared/catalog/types'
import type { AbRunRecord } from '../../../shared/ollamaHwfit'
import type { AbRunOptions } from '../ollamaAbRunner'

vi.mock('../../security/auditLog', () => ({ appendAudit: vi.fn(), auditDecision: vi.fn() }))
vi.mock('../../diagnostics/record', () => ({ recordDiagnostic: vi.fn() }))

import type { EvalBestBy } from '../../../shared/catalog/evalPlan'
import { planDiskBudget } from '../../../shared/catalog/budget'
import { planEvalCycle, runEvalCycle, type EvalCycleDeps } from '../ollamaEvalCycle'
import { ollamaLedger } from '../OllamaLedgerService'
import { assertModelLoadable } from '../ollamaPolicy'

const SPEEDS: Record<string, number> = { 'fast:1b': 90, 'slow:1b': 20, 'mine:1b': 10 }
const SIZES: Record<string, number> = { 'fast:1b': 100, 'slow:1b': 200, 'mine:1b': 300 }
const ALL = Object.keys(SPEEDS)

let dir: string
let abort: AbortController
let autoEvict: boolean
let bestBy: EvalBestBy
/** Models whose runs Ollama fails to finish. */
let broken: string[]
/** Models whose answers hit the output cap, with what they had said by then. */
let capped: Record<string, string>

const deleteModel = vi.fn(async (): Promise<void> => undefined)
const saveCalibration = vi.fn()
const runAb = vi.fn(async (opts: AbRunOptions): Promise<AbRunRecord> => {
  const results = opts.cells.flatMap(({ model }, cellIndex) =>
    opts.tasks.map((task) => ({
      cellIndex,
      taskId: task.id,
      model,
      wallMs: 1,
      toolCalls: [],
      output: '',
      outputTruncated: false,
      ...(broken.includes(model)
        ? { verdict: 'error', error: 'timed out' }
        : { verdict: 'pass', genTps: SPEEDS[model] }),
      ...(model in capped && { verdict: 'capped', output: capped[model] })
    }))
  )
  return { results } as unknown as AbRunRecord
})

const deps = {
  baseUrl: 'http://x',
  models: async () => ALL.map((name) => ({ name, size: SIZES[name], digest: 'd' })),
  machine: async () => ({ ramTotalMiB: 1, os: 'x', warnings: [] }),
  daemonVersion: async () => '0.40.25',
  factsFor: async () => ({}),
  runAb,
  deleteModel,
  autoEvict: () => autoEvict,
  bestBy: () => bestBy,
  store: { calibration: () => ({ speeds: {} }), saveCalibration, entries: () => [] },
  now: () => '2026-12-21'
} as unknown as EvalCycleDeps

function manage(model: string, trust: LedgerTrust): void {
  ollamaLedger.put({
    model,
    trust,
    tier: 'untrusted-community',
    digest: 'd',
    flags: [],
    notes: [],
    pulledAt: 'x'
  })
}

function run(
  agreedEvictions: string[] = [],
  onProgress: (p: EvalProgress) => void = () => undefined
): Promise<EvalResult> {
  const input = { runId: 'r', candidates: ALL, agreedEvictions, signal: abort.signal, onProgress }
  return runEvalCycle(input, deps)
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'eval-'))
  ollamaLedger.open(dir)
  manage('fast:1b', 'tools')
  manage('slow:1b', 'tools')
  abort = new AbortController()
  autoEvict = false
  bestBy = 'speed'
  broken = []
  capped = {}
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('runEvalCycle', () => {
  it('proposes only the managed loser and deletes nothing while the setting is off', async () => {
    const result = await run(['slow:1b'])
    const winner = 'fast:1b'
    expect(result.winners).toEqual({ chat: winner, codingAgent: winner, delegate: winner })
    expect(result.proposedEvictions).toEqual([{ model: 'slow:1b', sizeBytes: 200 }])
    expect(deleteModel).not.toHaveBeenCalled()
    expect(runAb.mock.calls.map(([opts]) => opts.cells.length)).toEqual([3, 3, 3])
  })

  it('deletes nothing the user did not agree to', async () => {
    autoEvict = true
    await run([])
    expect(deleteModel).not.toHaveBeenCalled()
  })

  it('deletes only the agreed loser, never a winner or a pre-existing model', async () => {
    autoEvict = true
    const result = await run(['slow:1b', 'mine:1b', 'fast:1b'])
    expect(deleteModel.mock.calls).toEqual([['slow:1b', { reason: 'evaluation', agreed: true }]])
    expect(result.evicted).toEqual(['slow:1b'])
  })

  it('picks and deletes by what the user says best means', async () => {
    autoEvict = true
    bestBy = 'size'
    SIZES['slow:1b'] = 50
    try {
      const result = await run(['slow:1b', 'fast:1b'])
      expect(result.winners.chat).toBe('slow:1b')
      expect(result.evicted).toEqual(['fast:1b'])
    } finally {
      SIZES['slow:1b'] = 200
    }
  })

  it('never deletes a model whose runs failed, and says why it has no result', async () => {
    autoEvict = true
    broken = ['slow:1b']
    const result = await run(['slow:1b'])
    expect(deleteModel).not.toHaveBeenCalled()
    expect(result.proposedEvictions).toEqual([])
    expect(result.skipped).toEqual([
      { model: 'slow:1b', reason: expect.stringContaining('timed out') }
    ])
  })

  it('counts an answer cut off by the output cap only when it was right by then', async () => {
    capped = { 'fast:1b': '', 'slow:1b': 'scattering, sumEven and billing, and so on' }
    const { winners, scores } = await run()
    expect(winners.chat).toBe('slow:1b')
    expect(scores.filter((s) => s.model === 'fast:1b').map((s) => s.passed)).toEqual([0, 0, 0])
  })

  it('stops after the first model when aborted, with no winners, deletions or saved speeds', async () => {
    autoEvict = true
    const result = await run(ALL, (p) => {
      if (p.phase === 'scored') abort.abort()
    })
    expect(runAb).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ aborted: true, winners: {}, proposedEvictions: [], evicted: [] })
    expect(deleteModel).not.toHaveBeenCalled()
    expect(saveCalibration).not.toHaveBeenCalled()
  })

  it('never runs a quarantined model', async () => {
    manage('mine:1b', 'quarantined')
    const result = await run()
    expect(runAb.mock.calls.map(([opts]) => opts.cells[0].model)).toEqual(['fast:1b', 'slow:1b'])
    expect(result.skipped.map((s) => s.model)).toEqual(['mine:1b'])
  })

  it('saves the median speed of every finished model', async () => {
    broken = ['mine:1b']
    await run()
    expect(saveCalibration).toHaveBeenCalledTimes(1)
    const { speeds } = saveCalibration.mock.calls[0][0]
    expect(Object.keys(speeds)).toEqual(['fast:1b', 'slow:1b'])
    expect(speeds['fast:1b']).toMatchObject({
      tps: 90,
      runs: 9,
      digest: 'd',
      engineVersion: '0.40.25'
    })
  })
})

describe('runEvalCycle with downloads', () => {
  const GB = 1024 ** 3
  const NEW: Record<string, { size: number; tps: number }> = {
    'big:9b': { size: 9 * GB, tps: 30 },
    'mid:8b': { size: 8 * GB, tps: 60 },
    'small:7b': { size: 7 * GB, tps: 90 }
  }
  const NAMES = Object.keys(NEW)
  const PRE = { name: 'mine:1b', size: 300, digest: 'd' }
  const BUDGET_MIB = 18 * 1024

  let daemon: Array<{ name: string; size: number; digest: string }>
  let refused: string | undefined
  let peak: number
  let events: string[]
  const pull = vi.fn()

  const managed = (): number =>
    daemon.reduce((sum, m) => sum + (ollamaLedger.isManaged(m.name) ? m.size : 0), 0)
  const limits = (): { budgetMiB: number; reserveMiB: number; managedBytes: number } => ({
    budgetMiB: BUDGET_MIB,
    reserveMiB: 0,
    managedBytes: managed()
  })
  const cycle: EvalCycleDeps = {
    ...deps,
    models: async () => [...daemon],
    deleteModel: async (model, consent) => {
      await deleteModel(...([model, consent] as unknown as []))
      daemon = daemon.filter((m) => m.name !== model)
      ollamaLedger.remove(model)
    },
    downloads: {
      sizeOf: (model) => NEW[model]?.size,
      disk: async () => ({ ...limits(), freeBytes: 500 * GB }),
      room: async (_models, _model, candidateBytes) =>
        planDiskBudget({ ...limits(), freeBytes: 500 * GB, candidateBytes, evictable: [] }),
      refusal: async () => refused,
      pull
    }
  }

  const go = (over: Partial<Parameters<typeof runEvalCycle>[0]> = {}): Promise<EvalResult> =>
    runEvalCycle(
      {
        runId: 'r',
        candidates: ['mine:1b', ...NAMES],
        agreedPulls: NAMES,
        agreedEvictions: NAMES,
        signal: abort.signal,
        onProgress: (p) => events.push(`${p.phase} ${p.model ?? ''}`.trim()),
        ...over
      },
      cycle
    )

  beforeEach(() => {
    daemon = [PRE]
    refused = undefined
    peak = 0
    events = []
    Object.assign(SPEEDS, Object.fromEntries(NAMES.map((n) => [n, NEW[n].tps])), { 'mine:1b': 1 })
    pull.mockImplementation(async (model: string): Promise<void> => {
      ollamaLedger.beginPull(model, 'official-library', '2026-12-21')
      daemon.push({ name: model, size: NEW[model].size, digest: `new-${model}` })
      manage(model, 'quarantined')
      ollamaLedger.endPull(model)
      peak = Math.max(peak, managed())
    })
  })

  it('downloads, measures, removes a loser to make room, and keeps the winner', async () => {
    autoEvict = true
    const result = await go()
    expect(pull.mock.calls.map(([model]) => model)).toEqual(NAMES)
    expect(peak).toBeLessThanOrEqual(BUDGET_MIB * 1024 * 1024)
    expect(events).toEqual([
      'evaluating mine:1b',
      'scored mine:1b',
      ...['big:9b', 'mid:8b'].flatMap((m) => [
        `pulling ${m}`,
        `quarantined ${m}`,
        `evaluating ${m}`,
        `scored ${m}`
      ]),
      'evicted big:9b',
      'pulling small:7b',
      'quarantined small:7b',
      'evaluating small:7b',
      'scored small:7b',
      'winners-retained',
      'losers-evict-proposed',
      'evicted mid:8b'
    ])
    expect(result.winners.chat).toBe('small:7b')
    expect(result.evicted).toEqual(['big:9b', 'mid:8b'])
    expect(daemon.map((m) => m.name)).toEqual(['mine:1b', 'small:7b'])
    expect(ollamaLedger.get('small:7b')?.trust).toBe('quarantined')
  })

  it('refuses a plan that does not fit, and deletes nothing, while removal is off', async () => {
    await expect(go()).rejects.toThrow(/small:7b: .*Make room for 6\.0 GB more/)
    expect(pull).not.toHaveBeenCalled()
    expect(deleteModel).not.toHaveBeenCalled()
  })

  it('proposes losers with the bytes they free, and deletes none while removal is off', async () => {
    const two = ['big:9b', 'mid:8b']
    const result = await go({ candidates: two, agreedPulls: two })
    expect(result.proposedEvictions).toEqual([{ model: 'big:9b', sizeBytes: 9 * GB }])
    expect(events.at(-1)).toBe('kept big:9b')
    expect(deleteModel).not.toHaveBeenCalled()
  })

  it('skips a download when too little has lost to make room for it', async () => {
    autoEvict = true
    broken = ['big:9b']
    const result = await go()
    expect(result.skipped).toContainEqual({
      model: 'small:7b',
      reason: expect.stringContaining('Not downloaded.')
    })
    expect(deleteModel).not.toHaveBeenCalled()
    expect(peak).toBeLessThanOrEqual(BUDGET_MIB * 1024 * 1024)
  })

  it('downloads nothing the user did not agree to', async () => {
    const result = await go({ agreedPulls: [] })
    expect(pull).not.toHaveBeenCalled()
    expect(result.skipped).toEqual(NAMES.map((model) => ({ model, reason: 'Not installed.' })))
  })

  it('lets a fresh download answer while quarantined, but not one that was held before', async () => {
    daemon.push({ name: 'held:1b', size: 1, digest: 'd' })
    manage('held:1b', 'quarantined')
    const picks = ['held:1b', 'small:7b']
    const result = await go({ candidates: picks, agreedPulls: picks })
    expect(result.skipped.map((s) => s.model)).toEqual(['held:1b'])
    const { assertUsable } = runAb.mock.calls[0][0]
    expect(() => assertUsable?.('small:7b')).not.toThrow()
    expect(() => assertModelLoadable('small:7b')).toThrow('quarantined')
  })

  it('says why a download would be refused before any of them starts', async () => {
    refused = 'Ollama 0.34.0 has a known security problem with downloads.'
    const choices = { candidates: NAMES.slice(1), agreedPulls: NAMES, agreedEvictions: [] }
    const { plan } = await planEvalCycle(choices, cycle)
    expect(plan.blocked).toMatchObject({ code: 'PULL_REFUSED', reason: refused })
    await expect(go({ candidates: NAMES.slice(1) })).rejects.toThrow(refused)
    expect(pull).not.toHaveBeenCalled()
  })

  it('makes no room by deleting a model that Balanced could still pick', async () => {
    autoEvict = true
    bestBy = 'balanced'
    Object.assign(SPEEDS, { 'big:9b': 100, 'mid:8b': 85 })
    const result = await go()
    expect(result.skipped).toContainEqual({
      model: 'small:7b',
      reason: expect.stringContaining('Not downloaded.')
    })
    expect(result.winners.chat).toBe('mid:8b')
    expect(result.evicted).toEqual(['big:9b'])
  })

  it('goes on with the rest when one download fails', async () => {
    pull.mockRejectedValueOnce(new Error('network down'))
    const result = await go({ candidates: ['big:9b', 'mid:8b'] })
    expect(result.skipped).toEqual([
      { model: 'big:9b', reason: "Couldn't download it: network down" }
    ])
    expect(result.winners.chat).toBe('mid:8b')
  })

  it('stopping while it looks for room deletes and downloads nothing', async () => {
    autoEvict = true
    const room = cycle.downloads!.room
    vi.spyOn(cycle.downloads!, 'room').mockImplementation(async (models, model, size) => {
      if (model === 'small:7b') abort.abort()
      return room(models, model, size)
    })
    const result = await go()
    expect(result).toMatchObject({ aborted: true, evicted: [], skipped: [] })
    expect(deleteModel).not.toHaveBeenCalled()
    expect(pull.mock.calls.map(([model]) => model)).toEqual(['big:9b', 'mid:8b'])
  })

  it('stopping during a download keeps what was measured and starts nothing else', async () => {
    autoEvict = true
    pull.mockImplementationOnce(pull.getMockImplementation() as () => Promise<void>)
    pull.mockImplementationOnce(async () => {
      abort.abort()
      throw new DOMException('stopped', 'AbortError')
    })
    const result = await go()
    expect(result).toMatchObject({ aborted: true, winners: {}, proposedEvictions: [], evicted: [] })
    expect(new Set(result.scores.map((s) => s.model))).toEqual(new Set(['mine:1b', 'big:9b']))
    expect(result.skipped).toEqual([])
    expect(pull).toHaveBeenCalledTimes(2)
    expect(ollamaLedger.get('big:9b')?.trust).toBe('quarantined')
    expect(ollamaLedger.get('mid:8b')).toBeUndefined()
    expect(saveCalibration).not.toHaveBeenCalled()
    expect(events.at(-1)).toBe('aborted')
  })
})
