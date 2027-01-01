import { describe, expect, it } from 'vitest'
import {
  assignBlindLabels,
  computeHwfitFits,
  estimateKvMiB,
  parseNvidiaSmiCsv,
  recommendHwfit,
  verdictAbResult,
  type HwfitMachine,
  type HwfitModelFacts
} from '../ollamaHwfit'
import { truncateWithFlag } from '../diagnostics'

const PEAK: HwfitMachine = {
  gpuName: 'NVIDIA GeForce RTX 5080',
  vramTotalMiB: 16303,
  vramFreeMiB: 15500,
  ramTotalMiB: 65536,
  os: 'win32 test',
  warnings: []
}

const MIB = 1024 * 1024

function model(partial: Partial<HwfitModelFacts> & { name: string }): HwfitModelFacts {
  return {
    sizeBytes: 4 * 1024 * MIB,
    contextLength: 262144,
    layerCount: 32,
    kvHeads: 8,
    headDim: 128,
    tools: true,
    ...partial
  }
}

describe('estimateKvMiB', () => {
  it('computes f16 K+V for layers × kvHeads × headDim × tokens', () => {
    expect(estimateKvMiB({ layerCount: 32, kvHeads: 8, headDim: 128 }, 16384)).toBe(2048)
  })

  it('uses kvLayers and SWA geometry for hybrid and sliding-window models', () => {
    // qwen3.5:4b @ 32K q8_0: 8 full-attention layers out of 32
    expect(
      estimateKvMiB({ layerCount: 33, kvLayers: 8, kvHeads: 4, headDim: 256 }, 32768, 'q8_0')
    ).toBe(512)
    // gemma4:e4b @ 32K q8_0: 7 full layers (512 dim) + 35 SWA-512 layers (256 dim)
    const gemma = estimateKvMiB(
      {
        layerCount: 43,
        kvLayers: 7,
        swaLayers: 35,
        swaWindow: 512,
        swaHeadDim: 256,
        kvHeads: 2,
        headDim: 512
      },
      32768,
      'q8_0'
    )!
    expect(Math.round(gemma)).toBe(466)
  })

  it('returns undefined when any input is missing (never invents a head-dim)', () => {
    expect(estimateKvMiB({ layerCount: 32, kvHeads: 8 }, 16384)).toBeUndefined()
    expect(estimateKvMiB({ kvHeads: 8, headDim: 128 }, 16384)).toBeUndefined()
    expect(estimateKvMiB({ layerCount: 32, kvHeads: 8, headDim: 128 }, 0)).toBeUndefined()
  })
})

describe('computeHwfitFits', () => {
  it('classifies full-gpu / split / cpu / overflow against free VRAM minus the reserve', () => {
    const models = [
      model({ name: 'small', sizeBytes: 4096 * MIB }), // 4 GiB weights + 2 GiB KV @16K
      model({ name: 'huge', sizeBytes: 20 * 1024 * MIB }), // weights alone > VRAM+reserve
      model({ name: 'wide', sizeBytes: 14 * 1024 * MIB }) // weights fit, KV spills at 16K
    ]
    const fits = computeHwfitFits(PEAK, models, [16384])
    expect(fits.find((f) => f.model === 'small')?.placement).toBe('full-gpu')
    expect(fits.find((f) => f.model === 'wide')?.placement).toBe('split')
    const huge = fits.find((f) => f.model === 'huge')
    expect(['cpu', 'overflow']).toContain(huge?.placement)
  })

  it('clamps contexts to the native window and dedupes', () => {
    const fits = computeHwfitFits(
      PEAK,
      [model({ name: 'tiny-native', contextLength: 8192 })],
      [8192, 16384, 32768]
    )
    expect(fits.map((f) => f.numCtx)).toEqual([8192])
  })

  it('degrades to weights-only placement with a warning when KV facts are missing', () => {
    const fits = computeHwfitFits(
      PEAK,
      [model({ name: 'sparse', kvHeads: undefined, headDim: undefined })],
      [16384]
    )
    expect(fits[0].kvMiB).toBeUndefined()
    expect(fits[0].kvEstimated).toBe(false)
    expect(fits[0].warnings.join(' ')).toMatch(/KV size unknown/)
    expect(Number.isNaN(fits[0].totalMiB)).toBe(false)
  })

  it('warns that a vision projector is resident even for text turns', () => {
    const fits = computeHwfitFits(PEAK, [model({ name: 'vision-model', vision: true })], [8192])
    expect(fits[0].warnings.join(' ')).toMatch(/projector stays resident/)
  })

  it('reports unknown placement when VRAM is unknown', () => {
    const machine: HwfitMachine = { ramTotalMiB: 32768, os: 'darwin', warnings: [] }
    const fits = computeHwfitFits(machine, [model({ name: 'any' })], [16384])
    expect(fits[0].placement).toBe('unknown')
  })
})

describe('recommendHwfit', () => {
  it('recommends a smaller delegate context than chat when both fit', () => {
    const models = [
      model({ name: 'coder', sizeBytes: 8 * 1024 * MIB, thinking: true }),
      model({ name: 'tiny', sizeBytes: 2 * 1024 * MIB })
    ]
    const rec = recommendHwfit(PEAK, models, '2026-12-19T00:00:00.000Z')
    expect(rec.recommendations.chat.numCtx).toBeGreaterThan(
      rec.recommendations.delegate.numCtx ?? 0
    )
    expect(rec.recommendations.delegate.numCtx).toBeLessThanOrEqual(16384)
  })

  it('does not let a tiny model at maximum context outrank a capable model for chat', () => {
    const models = [
      model({ name: 'tiny-max-ctx', sizeBytes: 1 * 1024 * MIB, contextLength: 131072 }),
      model({ name: 'capable', sizeBytes: 12 * 1024 * MIB, contextLength: 32768 })
    ]
    const rec = recommendHwfit(PEAK, models, '2026-12-19T00:00:00.000Z')
    expect(rec.recommendations.chat.model).toBe('capable')
  })

  describe('the delegate pick', () => {
    const B = 1e9
    const installed = [
      model({ name: 'tiny:1b', sizeBytes: 1.2 * 1024 * MIB, parameterCount: 1.2 * B }),
      model({ name: 'small:3b', sizeBytes: 1.9 * 1024 * MIB, parameterCount: 3.2 * B }),
      model({ name: 'mini:3.8b', sizeBytes: 2.3 * 1024 * MIB, parameterCount: 3.8 * B }),
      model({
        name: 'multi:4b',
        sizeBytes: 3.1 * 1024 * MIB,
        parameterCount: 4.2 * B,
        vision: true
      })
    ]
    const pick = (vramGiB: number, models = installed): string | undefined =>
      recommendHwfit({ ...PEAK, vramTotalMiB: vramGiB * 1024, vramFreeMiB: vramGiB * 1024 }, models)
        .recommendations.delegate.model

    it('is the smallest capable model, and the largest small one when none fits', () => {
      expect(pick(16)).toBe('mini:3.8b')
      expect(pick(4)).toBe('small:3b')
      expect(pick(3.5)).toBe('tiny:1b')
    })

    it('takes a model that also reads images', () => {
      expect(pick(16, [installed[0], installed[3]])).toBe('multi:4b')
    })

    it('puts tool support before size', () => {
      expect(pick(16, [installed[1], { ...installed[2], tools: false }])).toBe('small:3b')
    })
  })

  it('excludes models that cannot fit full-GPU at the class minimum, with reasons', () => {
    const models = [model({ name: 'huge', sizeBytes: 20 * 1024 * MIB })]
    const rec = recommendHwfit(PEAK, models, '2026-12-19T00:00:00.000Z')
    expect(rec.recommendations.chat.model).toBeUndefined()
    expect(rec.recommendations.chat.excluded[0].model).toBe('huge')
    expect(rec.recommendations.chat.excluded[0].reason.length).toBeGreaterThan(0)
  })

  it('still recommends (badged unverified) when VRAM is unknown', () => {
    const machine: HwfitMachine = { ramTotalMiB: 32768, os: 'darwin', warnings: [] }
    const rec = recommendHwfit(machine, [model({ name: 'any' })], '2026-12-19T00:00:00.000Z')
    expect(rec.recommendations.chat.model).toBe('any')
    expect(rec.recommendations.chat.reason).toMatch(/unverified hardware/)
    expect(rec.warnings.join(' ')).toMatch(/estimates only/)
  })

  it('computes co-residency both ways', () => {
    const small = recommendHwfit(
      PEAK,
      [
        model({ name: 'a', sizeBytes: 2 * 1024 * MIB }),
        model({ name: 'b', sizeBytes: 2 * 1024 * MIB })
      ],
      '2026-12-19T00:00:00.000Z'
    )
    expect(small.coResidency.feasible).toBe(true)

    const bigMachine: HwfitMachine = { ...PEAK, vramFreeMiB: 8000, vramTotalMiB: 8192 }
    const big = recommendHwfit(
      bigMachine,
      [
        model({ name: 'a', sizeBytes: 4 * 1024 * MIB }),
        model({ name: 'b', sizeBytes: 2 * 1024 * MIB })
      ],
      '2026-12-19T00:00:00.000Z'
    )

    expect(big.coResidency.feasible).toBe(false)
    expect(big.coResidency.note).toMatch(/don't fit on the GPU together/)
  })

  it('suggests 16K for delegates, and 8K when only that fits', () => {
    const models = [
      model({ name: 'coder', sizeBytes: 8 * 1024 * MIB }),
      model({ name: 'worker', sizeBytes: 3 * 1024 * MIB })
    ]
    const delegate = recommendHwfit(PEAK, models).recommendations.delegate
    expect(delegate).toMatchObject({ model: 'worker', numCtx: 16384 })
    const tight = { ...PEAK, vramTotalMiB: 6144, vramFreeMiB: 5400 }
    expect(recommendHwfit(tight, models).recommendations.delegate).toMatchObject({
      model: 'worker',
      numCtx: 8192
    })
  })

  it('counts one model for both jobs once, at one context', () => {
    const rec = recommendHwfit({ ...PEAK, maxLoadedModels: 1 }, [
      model({ name: 'only', sizeBytes: 8 * 1024 * MIB })
    ])
    expect(rec.recommendations.delegate).toMatchObject({
      model: 'only',
      numCtx: rec.recommendations.chat.numCtx
    })
    expect(rec.coResidency).toMatchObject({ feasible: true })
    expect(rec.coResidency.note).toMatch(/same model/)
  })

  it('does not promise two loaded models when Ollama keeps one', () => {
    const rec = recommendHwfit({ ...PEAK, maxLoadedModels: 1 }, [
      model({ name: 'chatty', sizeBytes: 5 * 1024 * MIB, tools: false }),
      model({ name: 'worker', sizeBytes: 3 * 1024 * MIB, tools: true })
    ])
    expect(rec.recommendations.chat.model).not.toBe(rec.recommendations.delegate.model)
    expect(rec.coResidency.feasible).toBe(false)
    expect(rec.coResidency.note).toContain('OLLAMA_MAX_LOADED_MODELS')
    expect(rec.delegateKeepAlive.value).toBe('5m')
  })
})

describe('parseNvidiaSmiCsv', () => {
  it('returns null on garbage', () => {
    expect(parseNvidiaSmiCsv('not,a,csv\n')).toBeNull()
    expect(parseNvidiaSmiCsv('')).toBeNull()
  })
})

describe('verdictAbResult', () => {
  it('passes a clean stop with expectations met', () => {
    expect(
      verdictAbResult({
        content: 'The main file is src/main.rs',
        doneReason: 'stop',
        toolCalls: [],
        expectText: 'main.rs'
      })
    ).toBe('pass')
  })

  it('classifies capped / empty / fail / error distinctly', () => {
    expect(verdictAbResult({ content: 'x', doneReason: 'length', toolCalls: [] })).toBe('capped')
    expect(verdictAbResult({ content: '  ', toolCalls: [] })).toBe('empty')
    expect(verdictAbResult({ content: 'hi', toolCalls: [], expectTool: 'read_file' })).toBe('fail')
    expect(verdictAbResult({ content: 'hi', toolCalls: [], expectText: 'absent' })).toBe('fail')
    expect(verdictAbResult({ content: '', toolCalls: [], error: 'http-400' })).toBe('error')
  })
})

describe('assignBlindLabels', () => {
  it('is a permutation with a complete inverse map (seeded RNG)', () => {
    let seed = 42
    const rand = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    const { labels, map } = assignBlindLabels(4, rand)
    expect([...labels].sort()).toEqual(['A', 'B', 'C', 'D'])
    for (let i = 0; i < 4; i++) expect(map[labels[i]]).toBe(i)
  })
})

describe('truncateWithFlag (diagnostics)', () => {
  it('truncates long output and flags it', () => {
    const { text, truncated } = truncateWithFlag('x'.repeat(9000), 8192)
    expect(text.length).toBe(8192)
    expect(truncated).toBe(true)
    expect(truncateWithFlag('short', 8192)).toEqual({ text: 'short', truncated: false })
  })
})
