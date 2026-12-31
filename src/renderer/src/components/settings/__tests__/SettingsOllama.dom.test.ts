// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { useSettingsStore } from '@renderer/stores/settings'
import { useOllamaCatalog } from '@renderer/composables/useOllamaCatalog'
import SettingsOllama from '../SettingsOllama.vue'

vi.mock('../OllamaAbTest.vue', async () => {
  const { h } = await import('vue')
  return { default: { render: (): unknown => h('div', 'AB-STUB') } }
})
vi.mock('../OllamaHardwareFit.vue', async () => {
  const { h } = await import('vue')
  return { default: { render: (): unknown => h('div', 'FIT-STUB') } }
})
vi.mock('../OllamaCatalogTab.vue', async () => {
  const { h } = await import('vue')
  return { default: { render: (): unknown => h('div', 'CATALOG-STUB') } }
})
vi.mock('../OllamaFetchDialog.vue', async () => {
  const { h } = await import('vue')
  return { default: { render: (): unknown => h('div', 'FETCH-STUB') } }
})
vi.mock('../OllamaModelRuntimePage.vue', async () => {
  const { h } = await import('vue')
  return { default: { render: (): unknown => h('div', 'PAGE-STUB') } }
})
vi.mock('../SettingsOllamaModels.vue', async () => {
  const { h } = await import('vue')
  return { default: { render: (): unknown => h('div', 'MODELS-STUB') } }
})

const VALUES = (): Record<string, unknown> => ({
  'ollama.enabled': false,
  'ollama.baseUrl': '',
  'ollama.model': '',
  'ollama.models': {},
  'ollama.keepAlive': 'default',
  'ollama.numCtx': 16384,
  'ollama.delegateNumCtx': 0,
  'agents.httpAgentic.temperature': 0.7,
  'ollama.modelProfiles': {}
})

let wrapper: { unmount: () => void } | null = null

beforeEach((): void => {
  document.body.innerHTML = ''
})

afterEach((): void => {
  wrapper?.unmount()
  wrapper = null
  useOllamaCatalog().shownModel.value = null
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

function mountValues(on: boolean, filter: Set<string> | null): void {
  const values = VALUES()
  values['ollama.enabled'] = on
  const pinia: Pinia = createPinia()
  setActivePinia(pinia)
  const store = useSettingsStore()
  vi.spyOn(store, 'get').mockImplementation(((key: string) => values[key]) as typeof store.get)
  stubWindowApi({
    ollamaDetect: vi.fn(async () => ({ installed: true, running: true })),
    ollamaInstallCommand: vi.fn(async () => ({ command: null, opensTerminal: false })),
    ollamaListModels: vi.fn(async () => ({ ok: true, result: [] }))
  })
  wrapper = mountInApp(SettingsOllama, { props: { filter }, pinia }).wrapper
}

describe('SettingsOllama', (): void => {
  it('shows none of the ollama sections while off', async (): Promise<void> => {
    mountValues(false, null)
    await settle()
    const body = document.body.textContent ?? ''
    expect(body).not.toContain('Catalog')
    expect(body).not.toContain('Hardware fit')
    expect(body).not.toContain('A/B test')
    expect(body).not.toContain('CATALOG-STUB')
    expect(body).not.toContain('FETCH-STUB')
    expect(window.api.ollamaDetect).not.toHaveBeenCalled()
    expect(window.api.ollamaListModels).not.toHaveBeenCalled()
  })

  it('shows the tabs and only the Models body while on', async (): Promise<void> => {
    mountValues(true, null)
    await settle()
    const body = document.body.textContent ?? ''
    expect(body).toContain('Models')
    expect(body).toContain('Catalog')
    expect(body).toContain('Hardware fit')
    expect(body).toContain('A/B test')
    expect(body).toContain('MODELS-STUB')
    expect(body).not.toContain('CATALOG-STUB')
    expect(body).not.toContain('FIT-STUB')
    expect(body).not.toContain('AB-STUB')
    const selected = document.querySelector('[role="tab"][aria-selected="true"]')
    expect(selected?.textContent).toContain('Models')
  })

  it('offers the default temperature back only once one was set', async (): Promise<void> => {
    const reset = (): HTMLButtonElement | undefined =>
      [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Use default'))
    mountValues(true, null)
    await settle()
    expect(document.body.textContent).toContain('Ollama models use their own temperature')
    expect(reset()).toBeUndefined()

    const store = useSettingsStore()
    const spy = vi.spyOn(store, 'reset').mockResolvedValue()
    store.overrideKeys = new Set(['agents.httpAgentic.temperature'])
    await settle()
    reset()?.click()
    expect(spy).toHaveBeenCalledWith('agents.httpAgentic.temperature')
  })

  it('goes to the catalog when a model there was asked for', async (): Promise<void> => {
    useOllamaCatalog().shownModel.value = { id: 'new:7b' }
    mountValues(true, null)
    await settle()
    expect(document.body.textContent ?? '').toContain('CATALOG-STUB')
  })

  it('shows the A/B test body when only abTest is filtered in', async (): Promise<void> => {
    mountValues(true, new Set(['ollama.abTest']))
    await settle()
    const body = document.body.textContent ?? ''
    expect(body).toContain('AB-STUB')
    expect(body).not.toContain('FIT-STUB')
    expect(body).not.toContain('CATALOG-STUB')
  })

  it('shows the catalog body when diskBudgetMiB is filtered in', async (): Promise<void> => {
    mountValues(true, new Set(['ollama.diskBudgetMiB']))
    await settle()
    expect(document.body.textContent ?? '').toContain('CATALOG-STUB')
  })

  it('shows the on/off switch but no catalog while off and catalog is filtered in', async (): Promise<void> => {
    mountValues(false, new Set(['ollama.catalog']))
    await settle()
    expect(document.querySelector('[role="switch"]')).not.toBeNull()
    expect(document.body.textContent ?? '').not.toContain('CATALOG-STUB')
  })
})
