import { describe, expect, it } from 'vitest'
import { fitBand, gpuBandwidthGBps, listedSpeed, scoreEntry } from '../catalog/score'
import type { CatalogMeasurement } from '../catalog/types'
import type { HwfitMachine } from '../ollamaHwfit'

const machine: HwfitMachine = {
  gpuName: 'NVIDIA GeForce RTX 5080',
  vramTotalMiB: 16384,
  vramFreeMiB: 16384,
  ramTotalMiB: 32768,
  os: 'x',
  warnings: []
}

describe('fitBand', () => {
  it.each([
    [600, 'perfect'],
    [601, 'good'],
    [850, 'good'],
    [851, 'marginal'],
    [980, 'marginal'],
    [981, 'split'],
    [1500, 'split'],
    [1501, 'too-big']
  ] as const)('weights %i maps to %s', (weights: number, band: string): void => {
    expect(fitBand(weights, weights, 1000, 500)).toBe(band)
  })

  it('is unknown without a pool', (): void => {
    expect(fitBand(600, 600, undefined, 500)).toBe('unknown')
  })

  it('compares unified memory with all of it, not with the GPU share on top', (): void => {
    expect(fitBand(1300, 1300, 1000, 1200)).toBe('split')
    expect(fitBand(1300, 1300, 1000, 1200, true)).toBe('too-big')
  })

  it('is never too big when the rest of the memory is unknown', (): void => {
    expect(fitBand(9000, 9000, 1000, undefined)).toBe('split')
  })
})

describe('gpuBandwidthGBps', () => {
  it('is 960 for the RTX 5080', (): void => {
    expect(gpuBandwidthGBps('NVIDIA GeForce RTX 5080')).toBe(960)
  })

  it.each([
    ['NVIDIA GeForce RTX 5080 Laptop GPU', 896],
    ['NVIDIA GeForce RTX 4070 Laptop GPU', 256],
    ['Apple M4 Max', 409.6],
    ['Apple M1', 68.25],
    ['AMD Radeon RX 7900 XTX', 960],
    ['Radeon RX 9070 XT', 640],
    ['AMD Radeon(TM) 8060S Graphics', 256],
    ['AMD Radeon 780M Graphics', 120],
    ['Intel(R) Arc(TM) B580 Graphics', 456],
    ['Intel Arc A770 Graphics', 512]
  ])('knows %s', (name: string, gbps: number): void => {
    expect(gpuBandwidthGBps(name)).toBe(gbps)
  })

  it.each([['NVIDIA GeForce RTX 5070 Laptop GPU'], ['AMD Radeon'], [undefined]])(
    'is unknown for %s',
    (name: string | undefined): void => {
      expect(gpuBandwidthGBps(name)).toBeUndefined()
    }
  )
})

describe('scoreEntry', () => {
  it('scores a 4 GiB model with a 5080', (): void => {
    const score = scoreEntry({ sizeBytes: 4 * 1024 ** 3 }, machine, { numCtx: 8192 })
    expect(score.poolMiB).toBe(15360)
    expect(score.memoryMiB.value).toBe(4096)
    expect(score.memoryMiB.source).toBe('estimated')
    expect(score.memoryMiB.basis).toMatch(/not included/)
    expect(score.estimatedTps?.source).toBe('estimated')
    expect(score.estimatedTps?.value).toBeCloseTo(122.9, 0)
  })

  it('grows memory by exactly 1024 MiB with facts', (): void => {
    const facts = { layerCount: 32, kvHeads: 8, headDim: 128 }
    const score = scoreEntry({ sizeBytes: 4 * 1024 ** 3 }, machine, { numCtx: 8192, facts })
    expect(score.memoryMiB.value).toBe(5120)
    expect(score.memoryMiB.basis).not.toMatch(/not included/)
  })

  it('halves the speed with a calibration of 0.5', (): void => {
    const base = scoreEntry({ sizeBytes: 4 * 1024 ** 3 }, machine, { numCtx: 8192 })
    const tuned = scoreEntry({ sizeBytes: 4 * 1024 ** 3 }, machine, {
      numCtx: 8192,
      calibration: 0.5
    })
    expect(tuned.estimatedTps?.source).toBe('calibrated')
    expect(tuned.estimatedTps?.value).toBeCloseTo((base.estimatedTps?.value ?? 0) / 2, 1)
  })

  it('has no speed for an unknown GPU or a split band', (): void => {
    const noGpu = scoreEntry(
      { sizeBytes: 4 * 1024 ** 3 },
      { ...machine, gpuName: 'AMD Radeon' },
      { numCtx: 8192 }
    )
    const split = scoreEntry({ sizeBytes: 30 * 1024 ** 3 }, machine, { numCtx: 8192 })
    expect(noGpu.estimatedTps).toBeUndefined()
    expect(split.estimatedTps).toBeUndefined()
  })

  it('streams only the active experts of a mixture model, plus a floor', (): void => {
    const sizeBytes = 8e9
    const speed = (over: object): number =>
      scoreEntry({ sizeBytes, ...over }, machine, { numCtx: 8192 }).estimatedTps?.value ?? 0
    const dense = speed({ paramsB: 30 })
    const moe = speed({ paramsB: 30, activeParamsB: 3 })
    expect(moe / dense).toBeCloseTo(1 / (3 / 30 + 0.08), 1)
    expect(speed({ paramsB: 30, activeParamsB: 0.001 }) / dense).toBeLessThan(12.6)
    expect(speed({ paramsB: 30, activeParamsB: 30 })).toBe(dense)
    expect(speed({ activeParamsB: 3 })).toBe(dense)
  })

  it('says what a mixture estimate and a laptop estimate rest on', (): void => {
    const entry = { sizeBytes: 4e9, paramsB: 30, activeParamsB: 3 }
    const laptop = { ...machine, gpuName: 'NVIDIA GeForce RTX 4090 Laptop GPU' }
    const basis = scoreEntry(entry, laptop, { numCtx: 8192 }).estimatedTps?.basis
    expect(basis).toMatch(/only the part of the model that runs for each token/)
    expect(basis).toMatch(/power and cooling/)
  })

  it('goes by the slowest of several cards, and not at all by an unknown one', (): void => {
    const gpu = (name: string): { name: string; vramTotalMiB: number } => ({
      name,
      vramTotalMiB: 16384
    })
    const speed = (...names: string[]): number | undefined =>
      scoreEntry(
        { sizeBytes: 4e9 },
        { ...machine, gpuName: 'x', gpus: names.map(gpu) },
        { numCtx: 8192 }
      ).estimatedTps?.value
    expect(speed('RTX 5080', 'RTX 4070')).toBe(speed('RTX 4070'))
    expect(speed('RTX 3090', 'RTX 3090')).toBe(speed('RTX 3090'))
    expect(speed('RTX 5080', 'Mystery card')).toBeUndefined()
  })

  it('notes hand-set memory in the basis', (): void => {
    const score = scoreEntry({ sizeBytes: 4 * 1024 ** 3 }, machine, {
      numCtx: 8192,
      manualVram: true
    })
    expect(score.memoryMiB.basis).toContain('set by hand')
  })
})

describe('listedSpeed', () => {
  const now = Date.parse('2027-12-20T00:00:00.000Z')
  const row = (over: Partial<CatalogMeasurement>): CatalogMeasurement => ({
    hwLabel: 'RTX 5080',
    ctx: 32768,
    tpsMedian: 50,
    tpsMin: 48,
    tpsMax: 52,
    nRuns: 3,
    measuredAt: '2027-12-01T00:00:00.000Z',
    provenance: 'measured_local',
    ...over
  })

  it('is measured while the row is in date', () => {
    expect(listedSpeed([row({})], { now })).toEqual({
      value: 50,
      source: 'measured',
      basis: 'Median of 3 runs on RTX 5080 at 32K context.',
      on: 'RTX 5080, 3 runs'
    })
  })

  it('turns an expired row into an estimate that says why', () => {
    const old = row({ measuredAt: '2026-12-01T00:00:00.000Z' })
    expect(listedSpeed([old], { now })).toMatchObject({
      value: 50,
      source: 'estimated',
      basis: expect.stringMatching(/on RTX 5080.*It was measured over 12 months ago\.$/)
    })
  })

  it('prefers a later row that is still in date', () => {
    const old = row({ engineVersion: '0.33.0' })
    const fresh = row({ tpsMedian: 40, engineVersion: '0.35.0' })
    const check = { now, engineVersion: '0.35.0' }
    expect(listedSpeed([old, fresh], check)).toMatchObject({ value: 40, source: 'measured' })
  })
})
