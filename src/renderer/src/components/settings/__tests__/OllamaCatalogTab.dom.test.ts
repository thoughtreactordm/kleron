// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { useOllamaCatalog } from '@renderer/composables/useOllamaCatalog'
import { useSettingsStore } from '@renderer/stores/settings'
import OllamaCatalogTab from '../OllamaCatalogTab.vue'

const base = { tier: 'official-library', inCatalog: true, scores: [], sizeBytes: 1024 ** 3 }
const rows = [
  {
    ...base,
    id: 'held:1b',
    installed: true,
    trust: 'quarantined',
    ledger: { flags: [], notes: [] }
  },
  { ...base, id: 'new:7b', installed: false, trust: 'external' }
]
const list = vi.fn(async () => ({ ok: true, result: { rows, warnings: [] } }))
const scrolled: string[] = []
let wrapper: VueWrapper | null = null

async function open(): Promise<void> {
  const app = mountInApp(OllamaCatalogTab)
  wrapper = app.wrapper
  await useSettingsStore().set('ollama.enabled', true)
  await useOllamaCatalog().load()
  await settle(6)
}

beforeEach(() => {
  scrolled.length = 0
  vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (
    this: HTMLElement
  ) {
    scrolled.push(`${this.tagName} ${this.dataset.model}`)
  })
  stubWindowApi({
    settingsSet: vi.fn(async () => ({ ok: true })),
    ollamaCatalogList: list,
    ollamaEvalCycleActive: vi.fn(async () => ({ ok: true, result: null })),
    onOllamaEvalCycleProgress: vi.fn(() => () => undefined),
    onOllamaEvalCycleDone: vi.fn(() => () => undefined)
  })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  useOllamaCatalog().catalog.value = null
  useOllamaCatalog().shownModel.value = null
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('OllamaCatalogTab', () => {
  it('scrolls to the model that was asked for once the catalog has loaded, and only once', async () => {
    useOllamaCatalog().shownModel.value = { id: 'new:7b' }
    await open()
    expect(scrolled).toEqual(['P new:7b'])
    expect((document.activeElement as HTMLElement).dataset.model).toBe('new:7b')
    await useOllamaCatalog().load()
    await settle()
    expect(scrolled).toHaveLength(1)
    useOllamaCatalog().shownModel.value = { id: 'new:7b' }
    await settle()
    expect(scrolled).toHaveLength(2)
  })

  it('shows a held model where it can be reviewed', async () => {
    useOllamaCatalog().shownModel.value = { id: 'held:1b' }
    await open()
    expect(scrolled).toEqual(['LI held:1b'])
  })

  it('forgets the model once the tab closes', async () => {
    useOllamaCatalog().shownModel.value = { id: 'new:7b' }
    await open()
    wrapper?.unmount()
    wrapper = null
    expect(useOllamaCatalog().shownModel.value).toBeNull()
  })
})
