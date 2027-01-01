// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Component } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import USelectMenu from '@nuxt/ui/components/SelectMenu.vue'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

const hoisted = vi.hoisted(() => {
  const models = Array.from({ length: 14 }, (_unused: unknown, i: number) => ({
    name: `m${i}:1b`,
    size: 1,
    modified_at: ''
  }))
  return { models }
})

vi.mock('@renderer/composables/useOllamaModels', () => ({
  useOllamaModels: () => ({ installed: { value: hoisted.models }, ensureModelsLoaded: vi.fn() })
}))

import OllamaAbTest from '../OllamaAbTest.vue'

type RecordShape = {
  id: string
  createdAt: string
  blind: boolean
  blindMap: { A: number }
  cells: { model: string }[]
  tasks: { id: string; prompt: string }[]
  results: {
    cellIndex: number
    label: string
    taskId: string
    model: string
    verdict: string
    wallMs: number
    genTps: number
    toolCalls: unknown[]
    output: string
    outputTruncated: boolean
  }[]
}

let wrapper: VueWrapper

function modelPicker(): VueWrapper {
  return wrapper.findComponent(USelectMenu as Component)
}

function modelItems(): { label: string; disabled?: boolean }[] {
  return (modelPicker().props() as unknown as { items: ReturnType<typeof modelItems> }).items
}

function text(): string {
  return document.body.textContent ?? ''
}

function buttonWith(label: string): HTMLButtonElement {
  const buttons = Array.from(document.querySelectorAll('button'))
  return buttons.find((b) => (b.textContent ?? '').includes(label)) as HTMLButtonElement
}

beforeEach(() => {
  const record: RecordShape = {
    id: 'ab-1',
    createdAt: '2026-12-20T00:00:00.000Z',
    blind: true,
    blindMap: { A: 0 },
    cells: [{ model: 'secret:7b' }],
    tasks: [{ id: 't', prompt: 'p' }],
    results: [
      {
        cellIndex: 0,
        label: 'A',
        taskId: 't',
        model: 'secret:7b',
        verdict: 'pass',
        wallMs: 1000,
        genTps: 10,
        toolCalls: [],
        output: 'hello',
        outputTruncated: false
      }
    ]
  }
  stubWindowApi({
    ollamaAbList: vi.fn(async () => [
      { id: 'ab-1', createdAt: '2026-12-20T00:00:00.000Z', cells: 1, tasks: 1, results: 1 }
    ]),
    ollamaAbRead: vi.fn(async () => record),
    ollamaAbExport: vi.fn()
  })
})

afterEach(() => {
  wrapper?.unmount()
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

describe('OllamaAbTest', () => {
  it('lists all 14 models enabled and says the pick cap', async () => {
    const mounted = mountInApp(OllamaAbTest)
    wrapper = mounted.wrapper
    await settle()
    const items = modelItems()
    expect(items).toHaveLength(14)
    expect(items.some((item) => item.disabled)).toBe(false)
    expect(text()).toContain('Pick up to 12.')
  })

  it('disables the remaining models at the cap', async () => {
    const mounted = mountInApp(OllamaAbTest)
    wrapper = mounted.wrapper
    await settle()
    const firstTwelve = hoisted.models.slice(0, 12).map((m) => m.name)
    modelPicker().vm.$emit('update:modelValue', firstTwelve)
    await settle()
    const items = modelItems()
    const byName = new Map(items.map((item) => [item.label, item]))
    expect(byName.get('m12:1b')?.disabled).toBe(true)
    expect(byName.get('m13:1b')?.disabled).toBe(true)
    expect(byName.get('m0:1b')?.disabled).toBe(false)
    expect(text()).toContain('A run takes up to 12 models.')
  })

  it('picks up a run that was going before a reload, and shows its result', async () => {
    let done: ((e: unknown) => void) | undefined
    const record = await window.api.ollamaAbRead('ab-1')
    Object.assign(window.api, {
      ollamaAbActive: vi.fn(async () => ({
        ok: true,
        result: { runId: 'ab-1', progress: { cellIndex: 0, taskId: 't', done: true } }
      })),
      onOllamaAbDone: (cb: (e: unknown) => void) => {
        done = cb
        return () => undefined
      }
    })
    wrapper = mountInApp(OllamaAbTest).wrapper
    await settle()
    expect(text()).toContain('Model 1 finished')

    done?.({ runId: 'another', record: null, saved: false })
    await settle()
    expect(text()).toContain('Model 1 finished')

    done?.({ runId: 'ab-1', record, saved: true })
    await settle()
    expect(text()).not.toContain('Model 1 finished')
    expect(buttonWith('Reveal models')).toBeDefined()
  })

  it('hides the model name in a blind run until reveal', async () => {
    const mounted = mountInApp(OllamaAbTest)
    wrapper = mounted.wrapper
    await settle()
    const load = buttonWith('1×1')
    expect(load).toBeDefined()
    load.click()
    await settle()
    expect(wrapper.text()).not.toContain('secret:7b')
    const reveal = buttonWith('Reveal models')
    expect(reveal).toBeDefined()
    reveal.click()
    await settle()
    expect(wrapper.text()).toContain('secret:7b')
  })

  it('asks before replacing an export and exports with force', async () => {
    const exportMock = window.api.ollamaAbExport as ReturnType<typeof vi.fn>
    exportMock
      .mockResolvedValueOnce({ ok: false, error: { type: 'x', message: 'Export already exists' } })
      .mockResolvedValueOnce({ ok: true, result: { path: '.kleron/hwfit/ab-1.json' } })
    const mounted = mountInApp(OllamaAbTest)
    wrapper = mounted.wrapper
    await settle()
    const load = buttonWith('1×1')
    expect(load).toBeDefined()
    load.click()
    await settle()
    const exportButton = buttonWith('Export run')
    expect(exportButton).toBeDefined()
    exportButton.click()
    await settle()
    expect(text()).toContain('Replace the exported run?')
    const replace = buttonWith('Replace')
    expect(replace).toBeDefined()
    replace.click()
    await settle()
    expect(exportMock).toHaveBeenCalledWith('ab-1', true)
  })

  it('picks up a run after a reload, and says when it could not be saved or failed', async () => {
    let finish: ((payload: unknown) => void) | undefined
    const record = await (window.api.ollamaAbRead as unknown as () => Promise<RecordShape>)()
    stubWindowApi({
      ollamaAbList: vi.fn(async () => []),
      ollamaAbActive: vi.fn(async () => ({ ok: true, result: { runId: 'r9', progress: null } })),
      onOllamaAbDone: vi.fn((cb: (payload: unknown) => void) => {
        finish = cb
        return () => undefined
      })
    })
    wrapper = mountInApp(OllamaAbTest).wrapper
    await settle()
    expect(text()).toContain('Running…')

    finish?.({ runId: 'r9', record, saved: false })
    await settle()
    expect(text()).toContain('could not save locally')
    expect(text()).not.toContain('Running…')
  })
})
