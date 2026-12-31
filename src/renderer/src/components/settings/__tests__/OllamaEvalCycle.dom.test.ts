// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import type { CatalogList, EvalResult, EvalScore } from '@shared/catalog/types'
import { useOllamaCatalog } from '@renderer/composables/useOllamaCatalog'
import OllamaEvalCycle from '../OllamaEvalCycle.vue'

let wrapper: VueWrapper | null = null

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  useOllamaCatalog().catalog.value = null
  useOllamaCatalog().evalRunId.value = ''
  useOllamaCatalog().evalResult.value = null
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

describe('OllamaEvalCycle', () => {
  it('starts on Fastest and says what that means', async () => {
    stubWindowApi({
      ollamaEvalCycleActive: vi.fn(async () => ({ ok: true, result: null })),
      onOllamaEvalCycleProgress: vi.fn(() => () => undefined),
      onOllamaEvalCycleDone: vi.fn(() => () => undefined)
    })
    wrapper = mountInApp(OllamaEvalCycle).wrapper
    await settle()
    const text = document.body.textContent ?? ''
    expect(text).toContain('Compare models')
    expect(text).toContain('The fastest model that answered every prompt correctly')
  })

  describe('with finished results', () => {
    const score = (model: string, medianTps: number, gb: number): EvalScore[] =>
      (['chat', 'codingAgent', 'delegate'] as const).map((taskClass) => ({
        model,
        taskClass,
        medianTps,
        passed: 3,
        runs: 3,
        sizeBytes: gb * 1024 ** 3,
        flagged: false
      }))

    async function finish(over: Partial<EvalResult> = {}): Promise<void> {
      stubWindowApi({
        settingsSet: vi.fn(async () => ({ ok: true })),
        ollamaEvalCycleActive: vi.fn(async () => ({ ok: true, result: null })),
        onOllamaEvalCycleProgress: vi.fn(() => () => undefined),
        onOllamaEvalCycleDone: vi.fn(() => () => undefined)
      })
      const names = ['big:20b', 'mid:8b', 'tiny:1b']
      useOllamaCatalog().catalog.value = {
        rows: names.map((id) => ({ id, installed: true, managed: true, trust: 'tools' }))
      } as unknown as CatalogList
      useOllamaCatalog().evalResult.value = {
        runId: 'r',
        scores: [
          ...score('big:20b', 100, 20),
          ...score('mid:8b', 85, 8),
          ...score('tiny:1b', 30, 1)
        ],
        winners: {},
        proposedEvictions: [],
        evicted: [],
        skipped: [],
        aborted: false,
        ...over
      }
      wrapper = mountInApp(OllamaEvalCycle).wrapper
      await settle()
    }
    const chat = (): string =>
      (document.querySelector('tbody tr')?.textContent ?? '').trim().replace(/\s+/g, ' ')
    async function rankBy(label: string): Promise<void> {
      const option = [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find(
        (el) => el.textContent?.trim() === label
      )
      option?.click()
      await settle()
    }

    it('ranks the finished results again for each meaning of best', async () => {
      await finish()
      expect(chat()).toContain('big:20b then mid:8b')
      expect(chat()).toContain('100.0 tok/s')
      await rankBy('Balanced')
      expect(chat()).toContain('mid:8b then big:20b')
      expect(document.body.textContent).toContain('at least 80% as fast')
      await rankBy('Smallest')
      expect(chat()).toContain('tiny:1b then mid:8b')
    })

    it('never offers to delete the model it shows as best', async () => {
      await finish()
      const removable = (): string[] =>
        (wrapper?.findComponent({ name: 'OllamaRemoveDialog' }).props('models') ?? []).map(
          (m: { model: string }) => m.model
        )
      expect(removable()).toEqual(['mid:8b', 'tiny:1b'])
      await rankBy('Smallest')
      expect(removable()).toEqual(['big:20b', 'mid:8b'])
    })

    it('keeps the winner when a deleted loser was the fastest', async () => {
      await finish({ evicted: ['big:20b'] })
      await rankBy('Balanced')
      expect(chat()).toContain('mid:8b then tiny:1b')
      await rankBy('Fastest')
      expect(chat()).toContain('mid:8b')
    })
  })

  describe('with a model to download', () => {
    const GB = 1024 ** 3
    const plan = {
      run: [],
      skipped: [],
      steps: [
        { kind: 'evaluate', model: 'here:1b', sizeBytes: GB },
        { kind: 'evict-interleave', from: ['here:1b'], freeBytes: 2 * GB },
        { kind: 'pull', model: 'new:7b', sizeBytes: 5 * GB },
        { kind: 'evaluate', model: 'new:7b', sizeBytes: 5 * GB }
      ],
      downloadBytes: 5 * GB,
      peakBytes: 6 * GB,
      budgetBytes: 10 * GB
    }
    const planCall = vi.fn()
    const start = vi.fn()
    const startButton = (): HTMLButtonElement =>
      [...document.querySelectorAll('button')].find(
        (b) => b.textContent?.trim() === 'Start'
      ) as HTMLButtonElement
    const row = (id: string, installed: boolean): object => ({
      id,
      installed,
      inCatalog: true,
      managed: installed,
      trust: installed ? 'tools' : 'external',
      sizeBytes: GB
    })

    async function pick(ids: string[]): Promise<void> {
      stubWindowApi({
        ollamaEvalCycleActive: vi.fn(async () => ({ ok: true, result: null })),
        onOllamaEvalCycleProgress: vi.fn(() => () => undefined),
        onOllamaEvalCycleDone: vi.fn(() => () => undefined),
        ollamaEvalCyclePlan: planCall,
        ollamaEvalCycleStart: start,
        ollamaCatalogList: vi.fn(async () => ({ ok: false, error: { type: 'x', message: 'x' } }))
      })
      useOllamaCatalog().catalog.value = {
        rows: [row('here:1b', true), row('new:7b', false)]
      } as unknown as CatalogList
      wrapper = mountInApp(OllamaEvalCycle).wrapper
      await settle()
      wrapper.findComponent({ name: 'SelectMenu' }).vm.$emit('update:modelValue', ids)
      await settle(4)
    }

    it('shows every step and the disk peak, and starts only after a yes', async () => {
      planCall.mockResolvedValue({ ok: true, result: plan })
      start.mockResolvedValue({ ok: false, error: { type: 'x', message: 'x' } })
      await pick(['here:1b', 'new:7b'])
      const text = document.body.textContent ?? ''
      expect(text).toContain('Download new:7b (5.0 GB)')
      expect(text).toContain('Delete a loser among here:1b to free 2.0 GB')
      expect(text).toContain("At most 6.0 GB of Kleron's models at once, within your 10.0 GB")
      expect(startButton().disabled).toBe(true)
      wrapper?.findComponent({ name: 'Checkbox' }).vm.$emit('update:modelValue', true)
      await settle()
      startButton().click()
      await settle()
      expect(start).toHaveBeenCalledWith(
        expect.objectContaining({ candidates: ['here:1b', 'new:7b'], agreedPulls: ['new:7b'] })
      )
    })

    it('says what is missing and offers no yes when the plan is blocked', async () => {
      const blocked = {
        model: 'new:7b',
        code: 'OVER_BUDGET',
        reason: 'Too big.',
        shortfallBytes: 1
      }
      planCall.mockResolvedValue({ ok: true, result: { ...plan, blocked } })
      await pick(['new:7b'])
      const text = document.body.textContent ?? ''
      expect(text).toContain('Too big. Pick fewer models')
      expect(text).not.toContain('What will happen')
      expect(startButton().disabled).toBe(true)
    })

    it('needs no plan or yes for installed models alone', async () => {
      await pick(['here:1b'])
      expect(planCall).not.toHaveBeenCalled()
      expect(startButton().disabled).toBe(false)
    })

    it('unpicks the models a run deleted', async () => {
      planCall.mockResolvedValue({ ok: true, result: plan })
      await pick(['here:1b', 'new:7b'])
      useOllamaCatalog().evalResult.value = {
        winners: { chat: 'here:1b' },
        scores: [],
        skipped: [],
        proposedEvictions: [],
        evicted: ['new:7b']
      } as unknown as EvalResult
      await settle()
      useOllamaCatalog().evalResult.value = null
      expect(document.body.textContent).not.toContain('What will happen')
      expect(startButton().disabled).toBe(false)
    })

    it('shows how far a download is', async () => {
      await pick(['here:1b'])
      const { evalRunId, evalProgress } = useOllamaCatalog()
      evalRunId.value = 'r'
      const progress = { runId: 'r', phase: 'pulling', model: 'new:7b', done: 1, total: 2 } as const
      evalProgress.value = { ...progress, fraction: 0.4 }
      await settle()
      expect(document.body.textContent).toContain('Downloading new:7b (1 of 2 done)')
      const bar = document.querySelector('[role="progressbar"]')
      expect(bar?.getAttribute('aria-valuenow')).toBe('40')
      expect(bar?.getAttribute('aria-label')).toBe('Download of new:7b: 40%')
      expect(document.querySelector('[role="status"]')?.textContent).toContain('new:7b')
    })
  })
})
