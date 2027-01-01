import { describe, expect, it } from 'vitest'
import {
  adviseDelegateKeepAlive,
  adviseTogether,
  computeHwfitFits,
  gpuBudgetMiB,
  recommendHwfit
} from '../ollamaHwfit'
import type { HwfitMachine, HwfitModelFacts } from '../ollamaHwfit'

const big: HwfitModelFacts = {
  name: 'big:8b',
  sizeBytes: 6 * 1024 ** 3,
  contextLength: 32768,
  layerCount: 32,
  kvHeads: 8,
  headDim: 128,
  tools: true
}

const small: HwfitModelFacts = {
  name: 'small:4b',
  sizeBytes: 1 * 1024 ** 3,
  parameterCount: 4e9,
  contextLength: 32768,
  layerCount: 16,
  kvHeads: 4,
  headDim: 64,
  tools: true
}

function machine(overrides: Partial<HwfitMachine> = {}): HwfitMachine {
  return {
    ramTotalMiB: 65536,
    os: 'linux',
    warnings: [],
    ...overrides
  }
}

describe('recommendHwfit co-residency', (): void => {
  it('marks two models feasible on 48 GiB VRAM and keeps alive forever', (): void => {
    const rec = recommendHwfit(
      machine({ gpuName: 'test', vramTotalMiB: 49152, vramFreeMiB: 49152 }),
      [big, small]
    )
    expect(rec.coResidency.feasible).toBe(true)
    expect(rec.delegateKeepAlive.value).toBe('-1')
  })

  it('rejects co-residency on 9 GiB VRAM and delegates a bounded keep-alive', (): void => {
    const rec = recommendHwfit(
      machine({ gpuName: 'test', vramTotalMiB: 9216, vramFreeMiB: 9216 }),
      [big, small]
    )
    expect(rec.coResidency.feasible).toBe(false)
    expect(rec.delegateKeepAlive.value).toBe('5m')
  })

  it('delegates a bounded keep-alive when no VRAM facts exist', (): void => {
    const rec = recommendHwfit(machine(), [big, small])
    expect(rec.delegateKeepAlive.value).toBe('5m')
  })
})

describe('adviseTogether', (): void => {
  const at = (
    vramTotalMiB: number,
    chat: number,
    delegate: number,
    delegateModel = small
  ): ReturnType<typeof adviseTogether> => {
    const m = machine({ vramTotalMiB, vramFreeMiB: vramTotalMiB })
    return adviseTogether(
      m,
      computeHwfitFits(m, [big, small]),
      { model: big.name, numCtx: chat },
      { model: delegateModel.name, numCtx: delegate }
    )
  }

  it('goes by the sizes given, not the suggested ones', (): void => {
    expect(at(12288, 16384, 8192).coResidency.feasible).toBe(true)
    const larger = at(12288, 32768, 32768)
    expect(larger.coResidency.feasible).toBe(false)
    expect(larger.delegateKeepAlive.value).toBe('5m')
  })

  it('knows that one model at two sizes is reloaded, however much memory there is', (): void => {
    expect(at(98304, 32768, 32768, big).coResidency.feasible).toBe(true)
    const { coResidency } = at(98304, 32768, 16384, big)
    expect(coResidency.feasible).toBe(false)
    expect(coResidency.note).toMatch(/different sizes/)
  })
})

describe('gpuBudgetMiB', (): void => {
  it('is undefined without VRAM fields', (): void => {
    expect(gpuBudgetMiB(machine())).toBeUndefined()
  })

  it('keeps 1 GiB back for the desktop', (): void => {
    expect(gpuBudgetMiB(machine({ vramTotalMiB: 16384, vramFreeMiB: 16384 }))).toBe(15360)
  })

  it('returns 0 when too little VRAM is free', (): void => {
    expect(gpuBudgetMiB(machine({ vramTotalMiB: 16384, vramFreeMiB: 512 }))).toBe(0)
  })
})

describe('adviseDelegateKeepAlive', (): void => {
  it('gives distinct, non-empty reasons for feasible and infeasible', (): void => {
    const feasible = adviseDelegateKeepAlive(true)
    const infeasible = adviseDelegateKeepAlive(false)
    expect(feasible.reason.length).toBeGreaterThan(0)
    expect(infeasible.reason.length).toBeGreaterThan(0)
    expect(feasible.reason).not.toBe(infeasible.reason)
  })
})
