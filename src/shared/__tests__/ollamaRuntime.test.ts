import { describe, expect, it } from 'vitest'
import {
  describeOllamaModelProfile,
  setOllamaModelProfile,
  normalizeOllamaModelProfile,
  normalizeOllamaModelProfiles,
  resolveOllamaRuntime,
  toOllamaWire
} from '../ollamaRuntime'

const facts = { contextLength: 262144, thinking: true, layerCount: 66 }

describe('resolveOllamaRuntime', () => {
  it('falls back to the global window and temperature when there is no profile', () => {
    const rt = resolveOllamaRuntime(
      'qwen3.8:27b',
      'chat',
      {},
      { numCtx: 8192, temperature: 0.3 },
      facts
    )
    expect(rt.numCtx).toBe(8192)
    expect(rt.temperature).toBe(0.3)
    expect(rt.think).toBeUndefined()
    expect(rt.numGpu).toBeUndefined()
  })

  it("lets 'model' temperature opt out of the global value", () => {
    const profiles = { 'qwen3.8:27b': { temperature: 'model' } }
    const rt = resolveOllamaRuntime('qwen3.8:27b', 'chat', profiles, { temperature: 0.3 }, facts)
    expect(rt.temperature).toBeUndefined()
    expect('temperature' in toOllamaWire(rt).options).toBe(false)
  })

  it('applies a surface override over the profile base', () => {
    const profiles = { 'qwen3.6:27b': { think: 'on', surfaces: { delegate: { think: 'off' } } } }
    expect(resolveOllamaRuntime('qwen3.6:27b', 'chat', profiles, {}, facts).think).toBe(true)
    expect(resolveOllamaRuntime('qwen3.6:27b', 'delegate', profiles, {}, facts).think).toBe(false)
  })

  it('never sends think to a model without the capability', () => {
    const profiles = { 'devstral-small-2:24b': { think: 'off' } }
    const rt = resolveOllamaRuntime(
      'devstral-small-2:24b',
      'chat',
      profiles,
      {},
      {
        ...facts,
        thinking: false
      }
    )
    expect(rt.think).toBeUndefined()
  })

  it('maps off to the lowest level for families that cannot disable reasoning', () => {
    const profiles = { 'gpt-oss:20b': { think: 'off' } }
    const rt = resolveOllamaRuntime(
      'gpt-oss:20b',
      'chat',
      profiles,
      {},
      { ...facts, thinkLevels: true }
    )
    expect(rt.think).toBe('low')
  })

  it('picks the tuned placement for the context size, preferring the next larger one', () => {
    const profiles = {
      'devstral-small-2:24b': {
        placements: [
          { numCtx: 8192, numGpu: 41, genTps: 57.5, promptTps: 2895, measuredAt: '' },
          { numCtx: 32768, numGpu: 39, genTps: 34.5, promptTps: 2393, measuredAt: '' }
        ]
      }
    }
    const f = { layerCount: 41 }
    const at = (numCtx: number): number | undefined =>
      resolveOllamaRuntime('devstral-small-2:24b', 'chat', profiles, { numCtx }, f).numGpu
    expect(at(8192)).toBe(41)
    expect(at(16384)).toBe(39) // no exact entry: the larger context's value is the safe one
    expect(at(32768)).toBe(39)
    expect(at(65536)).toBeUndefined() // beyond anything tuned: automatic
  })

  it('clamps num_ctx to the native window and num_gpu to the layer count', () => {
    const profiles = { m: { numCtx: 1_000_000, numGpu: 500 } }
    const rt = resolveOllamaRuntime(
      'm',
      'chat',
      profiles,
      {},
      { contextLength: 131072, layerCount: 25 }
    )
    expect(rt.numCtx).toBe(131072)
    expect(rt.numGpu).toBe(25)
  })

  it('matches a bare model name to its :latest profile', () => {
    const profiles = { 'north-mini-code-1.0:latest': { numPredict: 4096 } }
    expect(resolveOllamaRuntime('north-mini-code-1.0', 'chat', profiles).numPredict).toBe(4096)
  })

  it('sends a level by name on a model with levels, and plain on elsewhere', () => {
    expect(
      resolveOllamaRuntime('m', 'chat', { m: { think: 'on' } }, {}, { ...facts, thinkLevels: true })
        .think
    ).toBe('medium')
    expect(
      resolveOllamaRuntime(
        'm',
        'chat',
        { m: { think: 'high' } },
        {},
        { ...facts, thinkLevels: true }
      ).think
    ).toBe('high')
    expect(resolveOllamaRuntime('m', 'chat', { m: { think: 'low' } }, {}, facts).think).toBe(true)
  })

  it("uses the caller's reasoning fallback only while the profile says default", () => {
    expect(resolveOllamaRuntime('m', 'chat', {}, { think: true }, facts).think).toBe(true)
    expect(
      resolveOllamaRuntime('m', 'chat', { m: { think: 'off' } }, { think: true }, facts).think
    ).toBe(false)
    expect(
      resolveOllamaRuntime('m', 'chat', {}, { think: true }, { ...facts, thinking: false }).think
    ).toBeUndefined()
  })

  it('resolves each field by precedence: surface, then base, then fallback', () => {
    const profile = {
      numCtx: 32768,
      numPredict: 4096,
      surfaces: { delegate: { numCtx: 16384 } }
    }
    const fallbacks = { numCtx: 8192 }
    const on = (model: string, surface: 'chat' | 'delegate'): object =>
      resolveOllamaRuntime(model, surface, { m: profile }, fallbacks, facts)
    expect(on('m', 'delegate')).toMatchObject({ numCtx: 16384, numPredict: 4096 })
    expect(on('m', 'chat')).toMatchObject({ numCtx: 32768, numPredict: 4096 })
    const bare = on('other', 'chat') as { numCtx?: number; numPredict?: number }
    expect(bare.numCtx).toBe(8192)
    expect(bare.numPredict).toBeUndefined()
  })

  it("never goes below the caller's minimum window", () => {
    const profile = { numCtx: 8192 }
    const fallbacks = { numCtx: 16384, minNumCtx: 32768 }
    expect(resolveOllamaRuntime('m', 'chat', { m: profile }, fallbacks, facts).numCtx).toBe(32768)
  })

  it('prefers an explicit layer count over a tuned placement, and treats a null placement as automatic', () => {
    const placements = [
      { numCtx: 8192, numGpu: 64, genTps: 69, promptTps: 2000, measuredAt: '' },
      { numCtx: 16384, numGpu: null, genTps: 60, promptTps: 2000, measuredAt: '' }
    ]
    const profile = { placements }
    expect(resolveOllamaRuntime('m', 'chat', { m: profile }, { numCtx: 8192 }, facts).numGpu).toBe(
      64
    )
    expect(
      resolveOllamaRuntime('m', 'chat', { m: profile }, { numCtx: 16384 }, facts).numGpu
    ).toBeUndefined()
    expect(
      resolveOllamaRuntime('m', 'chat', { m: { ...profile, numGpu: 60 } }, { numCtx: 8192 }, facts)
        .numGpu
    ).toBe(60)
  })

  it('picks the next placement up from an unsorted list, among other models’ profiles', () => {
    const at = (numCtx: number, numGpu: number): object => ({ numCtx, numGpu })
    const profiles = {
      other: { numGpu: 1, placements: [at(8192, 2)] },
      m: { placements: [at(65536, 30), at(8192, 64), at(32768, 48), at(16384, 56)] }
    }
    const gpu = (numCtx: number): number | undefined =>
      resolveOllamaRuntime('m', 'chat', profiles, { numCtx }, facts).numGpu
    expect(gpu(16384)).toBe(56)
    expect(gpu(20000)).toBe(48)
    expect(gpu(4096)).toBe(64)
    expect(gpu(131072)).toBeUndefined()
  })

  it('takes keep-alive from the profile, then the fallback', () => {
    expect(
      resolveOllamaRuntime('m', 'chat', { m: { keepAlive: '-1' } }, { keepAlive: '5m' }, facts)
        .keepAlive
    ).toBe(-1)
    expect(resolveOllamaRuntime('m', 'chat', {}, { keepAlive: '5m' }, facts).keepAlive).toBe('5m')
    expect(
      resolveOllamaRuntime('m', 'chat', { m: { keepAlive: '30m' } }, {}, facts).keepAlive
    ).toBe('30m')
  })
})

describe('toOllamaWire', () => {
  it('puts numeric knobs in options and think / keep_alive at the top level', () => {
    expect(
      toOllamaWire({
        numCtx: 16384,
        numGpu: 64,
        numPredict: 6000,
        think: false,
        keepAlive: 0,
        topP: 0.9
      })
    ).toEqual({
      options: { num_ctx: 16384, num_gpu: 64, num_predict: 6000, top_p: 0.9 },
      think: false,
      keep_alive: 0
    })
  })

  it('sends nothing for an empty runtime', () => {
    expect(toOllamaWire({})).toEqual({ options: {} })
  })
})

describe('normalizeOllamaModelProfile', () => {
  it('drops unknown and out-of-range fields from hand-edited settings', () => {
    const p = normalizeOllamaModelProfile({
      numCtx: 'big',
      numGpu: -4,
      think: 'maybe',
      temperature: 9,
      keepAlive: 'forever',
      bogus: true
    })
    expect(p).toEqual({ numGpu: 0, temperature: 2 })
  })

  it('keys every profile by canonical model name', () => {
    expect(
      normalizeOllamaModelProfiles({ 'gpt-oss': { think: 'low' }, ' ': { numCtx: 4096 } })
    ).toEqual({ 'gpt-oss:latest': { think: 'low' } })
  })
})

describe('resolveOllamaRuntime: per-job override', () => {
  const profiles = {
    'qwen3.8:27b': {
      numCtx: 8192,
      numPredict: 1024,
      surfaces: { delegate: { think: 'off', numPredict: 4096 } }
    }
  }

  it('beats the surface override and the profile base', () => {
    const rt = resolveOllamaRuntime('qwen3.8:27b', 'delegate', profiles, {}, facts, {
      think: 'on',
      numPredict: 512,
      numCtx: 32768
    })
    expect(rt).toMatchObject({ think: true, numPredict: 512, numCtx: 32768 })
  })

  it('leaves the fields it does not set to the profile', () => {
    const rt = resolveOllamaRuntime('qwen3.8:27b', 'delegate', profiles, {}, facts, {
      numPredict: 2048
    })
    expect(rt).toMatchObject({ think: false, numPredict: 2048, numCtx: 8192 })
  })

  it('maps off and on to levels on a model with levels', () => {
    const levels = { ...facts, thinkLevels: true }
    const gptOss = { 'gpt-oss:20b': { think: 'high' } }
    const at = (think: 'off' | 'on' | 'high'): unknown =>
      resolveOllamaRuntime('gpt-oss:20b', 'delegate', gptOss, {}, levels, { think }).think
    expect(at('off')).toBe('low')
    expect(at('on')).toBe('medium')
    expect(at('high')).toBe('high')
  })

  it('drops an invalid value and clamps a number, as for a stored profile', () => {
    const rt = resolveOllamaRuntime('qwen3.8:27b', 'delegate', profiles, {}, facts, {
      numPredict: 1,
      numCtx: Number.NaN
    })
    expect(rt).toMatchObject({ numPredict: 16, numCtx: 8192 })
  })
})

describe('delegate precedence: caller > profile > steering > fallback', () => {
  const F_CTX = 45000
  const at = (args: {
    profiles?: Record<string, unknown>
    caller?: Parameters<typeof resolveOllamaRuntime>[5]
    defaults?: Parameters<typeof resolveOllamaRuntime>[6]
  }): ReturnType<typeof resolveOllamaRuntime> =>
    resolveOllamaRuntime(
      'qwen3.8:27b',
      'delegate',
      args.profiles ?? {},
      { numCtx: F_CTX, think: true },
      facts,
      args.caller,
      args.defaults
    )

  const fullProfile = {
    'qwen3.8:27b': {
      numCtx: 43000,
      numPredict: 3333,
      think: 'on',
      surfaces: { delegate: { numCtx: 42000, numPredict: 2222, think: 'off' } }
    }
  }
  const defaults = { numCtx: 44000, numPredict: 4444, think: 'off' } as const
  const caller = { numCtx: 41000, numPredict: 1111, think: 'on' } as const

  it('caller wins every field', () => {
    expect(at({ profiles: fullProfile, caller, defaults })).toMatchObject({
      numCtx: 41000,
      numPredict: 1111,
      think: true
    })
  })

  it('the delegate profile surface wins over profile base, steering and fallback', () => {
    expect(at({ profiles: fullProfile, defaults })).toMatchObject({
      numCtx: 42000,
      numPredict: 2222,
      think: false
    })
  })

  it('the profile base wins over steering and fallback', () => {
    const profiles = {
      'qwen3.8:27b': { numCtx: 43000, numPredict: 3333, think: 'on' }
    }
    expect(at({ profiles, defaults })).toMatchObject({
      numCtx: 43000,
      numPredict: 3333,
      think: true
    })
  })

  it('steering defaults win over the fallback when the profile is silent', () => {
    expect(at({ defaults })).toMatchObject({ numCtx: 44000, numPredict: 4444, think: false })
  })

  it('the fallback stands when no layer sets a field', () => {
    const rt = at({})
    expect(rt.numCtx).toBe(F_CTX)
    expect(rt.numPredict).toBeUndefined()
    expect(rt.think).toBe(true)
  })

  it('fields are resolved independently per layer', () => {
    const profiles = { 'qwen3.8:27b': { surfaces: { delegate: { numPredict: 2222 } } } }
    expect(at({ profiles, caller: { numCtx: 41000 }, defaults })).toMatchObject({
      numCtx: 41000,
      numPredict: 2222,
      think: false
    })
  })
})

describe('setOllamaModelProfile', () => {
  it('replaces one entry, keyed canonically, and keeps the others', () => {
    const before = { 'a:1': { numCtx: 8192 }, b: { numPredict: 512 } }
    const after = setOllamaModelProfile(before, 'b', { numPredict: 1024, bogus: 1 })
    expect(after).toEqual({ 'a:1': { numCtx: 8192 }, 'b:latest': { numPredict: 1024 } })
  })

  it('removes the entry when the profile is empty, surfaces included', () => {
    const before = { 'a:1': { numCtx: 8192 } }
    expect(setOllamaModelProfile(before, 'a:1', { surfaces: { chat: {}, delegate: {} } })).toEqual(
      {}
    )
  })
})

describe('describeOllamaModelProfile', () => {
  it('lists what the profile changes', () => {
    const parts = describeOllamaModelProfile({
      numCtx: 32768,
      think: 'off',
      temperature: 'model',
      surfaces: { delegate: { numPredict: 4096 } }
    })
    expect(parts).toEqual(['ctx 32K', 'reasoning off', 'model temperature', 'delegate overrides'])
  })

  it('says custom for a knob the editor does not show, and nothing for no profile', () => {
    expect(describeOllamaModelProfile({ topK: 40 })).toEqual(['custom'])
    expect(describeOllamaModelProfile(undefined)).toEqual([])
  })
})
