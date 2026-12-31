// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSettingsStore } from '@renderer/stores/settings'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'
import type { HwfitRecommendation } from '@shared/ollamaHwfit'
import OllamaHardwareFit from '../OllamaHardwareFit.vue'

type ApiFns = Record<string, unknown>

function goodResult(): HwfitRecommendation {
  return {
    meta: { generatedAt: '', gpuName: 'RTX 5080', vramTotalMiB: 16384, os: 'win' },
    machine: { gpuName: 'RTX 5080', vramTotalMiB: 16384, os: 'win', warnings: [] },
    warnings: [],
    fits: [
      {
        model: 'chat:8b',
        numCtx: 16384,
        placement: 'full-gpu',
        totalMiB: 1,
        weightsMiB: 1,
        kvEstimated: true,
        warnings: []
      }
    ],
    recommendations: {
      chat: { taskClass: 'chat', model: 'chat:8b', numCtx: 16384, reason: 'r', excluded: [] },
      codingAgent: { taskClass: 'codingAgent', reason: 'none', excluded: [] },
      delegate: {
        taskClass: 'delegate',
        model: 'small:1b',
        numCtx: 8192,
        reason: 'r',
        excluded: []
      }
    } as HwfitRecommendation['recommendations'],
    coResidency: { feasible: true, note: 'They fit together.' },
    delegateKeepAlive: { value: '-1', reason: 'Keeps it loaded.' }
  } as unknown as HwfitRecommendation
}

function buttons(): HTMLButtonElement[] {
  return [...document.body.querySelectorAll('button')] as HTMLButtonElement[]
}

function button(text: string): HTMLButtonElement | undefined {
  return buttons().find((b) => (b.textContent ?? '').trim() === text)
}

function allButtons(text: string): HTMLButtonElement[] {
  return buttons().filter((b) => (b.textContent ?? '').trim() === text)
}

function profilesArg(): string {
  const key = 'ollama.modelProfiles'
  const set = useSettingsStore().set as unknown as ReturnType<typeof vi.fn>
  const call = set.mock.calls.find((c) => c[0] === key)
  return JSON.stringify(call?.[1])
}

let api: ApiFns

beforeEach(() => {
  api = stubWindowApi({ ollamaHwfit: vi.fn(async () => goodResult()) })
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('OllamaHardwareFit', () => {
  it('shows the probe result: model, co-residency note and keep-alive reason', async () => {
    mountInApp(OllamaHardwareFit)
    await settle()
    await button('Probe hardware')?.click()
    await settle()
    const text = document.body.textContent ?? ''
    expect(text).toContain('chat:8b')
    expect(text).toContain('They fit together.')
    expect(text).toContain('Keeps it loaded.')
  })

  it.each([
    [{ gpuName: 'RTX 5080', vramTotalMiB: 16384 }, 'RTX 5080 · GPU memory: 16 GiB', null],
    [
      { gpuName: 'Apple M4 Pro', vramTotalMiB: 49152, memoryArchitecture: 'unified' },
      'Apple M4 Pro · GPU memory: 48 GiB',
      'Shared with system memory'
    ],
    [
      { gpuName: '2x RTX 3090', vramTotalMiB: 49152, gpus: [{}, {}] },
      '2x RTX 3090 · GPU memory: 48 GiB',
      'Split over 2 GPUs'
    ],
    [{ remote: true }, 'Ollama on another machine · GPU memory: unknown', 'Remote']
  ])('describes %o', async (machine, summary, tag) => {
    const result = goodResult()
    api.ollamaHwfit = vi.fn(async () => ({ ...result, machine }))
    stubWindowApi(api)
    mountInApp(OllamaHardwareFit)
    await settle()
    await (button('Probe hardware') ?? button('Probe again'))?.click()
    await settle()
    const text = document.body.textContent ?? ''
    expect(text).toContain(summary)
    const tags = ['Shared with system memory', 'Split over 2 GPUs', 'Remote']
    expect(tags.filter((t) => text.includes(t))).toEqual(tag ? [tag] : [])
  })

  it('writing the Delegate row sets delegateNumCtx and modelProfiles only', async () => {
    mountInApp(OllamaHardwareFit)
    await settle()
    await button('Probe hardware')?.click()
    await settle()
    const store = useSettingsStore()
    const set = vi.spyOn(store, 'set').mockResolvedValue(true)
    const applies = allButtons('Apply')
    applies[applies.length - 1]?.click()
    await settle()
    expect(set.mock.calls.map((c) => c[0])).toEqual([
      'ollama.delegateNumCtx',
      'ollama.modelProfiles'
    ])
    expect(set.mock.calls.find((c) => c[0] === 'ollama.delegateNumCtx')?.[1]).toBe(8192)
    const json = profilesArg()
    expect(json).toContain('"keepAlive":"-1"')
    expect(json).toContain('"numCtx":8192')
  })

  it('writing the Chat row touches only modelProfiles, with no keepAlive', async () => {
    mountInApp(OllamaHardwareFit)
    await settle()
    await button('Probe hardware')?.click()
    await settle()
    const set = vi.spyOn(useSettingsStore(), 'set').mockResolvedValue(true)
    allButtons('Apply')[0]?.click()
    await settle()
    expect(set.mock.calls.map((c) => c[0])).toEqual(['ollama.modelProfiles'])
    expect(profilesArg()).not.toContain('keepAlive')
  })

  it('offers every size with what it takes, and applies the one picked', async () => {
    const fit = (model: string, numCtx: number, totalMiB: number, placement: string): unknown => ({
      model,
      numCtx,
      totalMiB,
      placement,
      weightsMiB: 1,
      kvEstimated: true,
      warnings: []
    })
    const result = goodResult()
    const fits = [
      fit('chat:8b', 16384, 8192, 'full-gpu'),
      fit('small:1b', 4096, 1024, 'full-gpu'),
      fit('small:1b', 8192, 2048, 'full-gpu'),
      fit('small:1b', 32768, 6144, 'full-gpu'),
      fit('small:1b', 131072, 20480, 'split')
    ]
    api.ollamaHwfit = vi.fn(async () => ({ ...result, fits }))
    stubWindowApi(api)
    mountInApp(OllamaHardwareFit)
    await settle()
    await (button('Probe hardware') ?? button('Probe again'))?.click()
    await settle()
    const trigger = document.querySelector<HTMLElement>(
      '[aria-label="Context size for Delegate jobs"]'
    )!
    expect(trigger.textContent).toContain('8K')
    trigger.focus()
    press('Enter', {}, trigger)
    await settle()
    const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')]
    expect(options.map((o) => o.textContent)).toEqual([
      expect.stringMatching(/8K.*Suggested · 2\.0 GB · Fits on GPU/),
      expect.stringMatching(/32K.*6\.0 GB · Fits on GPU/),
      expect.stringMatching(/128K.*20\.0 GB · Partly on GPU/)
    ])
    options[2].focus()
    press('Enter', {}, options[2])
    await settle()
    expect(document.body.textContent).toContain("don't fit on the GPU together")

    const set = vi.spyOn(useSettingsStore(), 'set').mockResolvedValue(true)
    allButtons('Apply').at(-1)?.click()
    await settle()
    expect(set.mock.calls.find((c) => c[0] === 'ollama.delegateNumCtx')?.[1]).toBe(131072)
    expect(profilesArg()).toContain('"numCtx":131072')
    expect(profilesArg()).toContain('"keepAlive":"5m"')
  })

  it('writes nothing when the probe fails', async () => {
    ;(api.ollamaHwfit as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('no ollama'))
    mountInApp(OllamaHardwareFit)
    await settle()
    const set = vi.spyOn(useSettingsStore(), 'set').mockResolvedValue(true)
    await button('Probe hardware')?.click()
    await settle()
    expect(set).not.toHaveBeenCalled()
  })
})
