// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import SettingsOllamaModels from '../SettingsOllamaModels.vue'
import { useOllamaCatalog } from '@renderer/composables/useOllamaCatalog'
import { useSettingsStore } from '@renderer/stores/settings'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'

const pullMock = vi.fn(async (): Promise<{ ok: true }> => ({ ok: true }))
const listMock = vi.fn(
  async (): Promise<{
    ok: true
    result: { name: string; size: number; modified_at: string; quarantined: boolean }[]
  }> => ({
    ok: true,
    result: [
      { name: 'have:1b', size: 1e9, modified_at: '2026-01-01T00:00:00Z', quarantined: false },
      { name: 'held:1b', size: 1e9, modified_at: '2026-01-01T00:00:00Z', quarantined: true }
    ]
  })
)
let wrapper: ReturnType<typeof mountInApp>['wrapper'] | null = null

beforeEach(() => {
  stubWindowApi({ ollamaListModels: listMock, ollamaPull: pullMock })
  pullMock.mockClear()
  listMock.mockClear()
  const pinia = createPinia()
  setActivePinia(pinia)
  const store = useSettingsStore()
  vi.spyOn(store, 'get').mockImplementation(((key: string) =>
    key === 'ollama.enabled' ? true : key === 'ollama.modelProfiles' ? {} : '') as typeof store.get)
  useOllamaCatalog().fetchTarget.value = null
  wrapper = mountInApp(SettingsOllamaModels, { pinia }).wrapper
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

function input(): HTMLInputElement {
  const el = document.querySelector<HTMLInputElement>('input[placeholder="Pull a model…"]')
  if (!el) throw new Error('pull input missing')
  return el
}

async function type(value: string): Promise<void> {
  const el = input()
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
}

function pullButton(): HTMLButtonElement {
  const btns = Array.from(document.querySelectorAll('button')) as HTMLButtonElement[]
  const btn = btns.find((b) => b.textContent?.trim() === 'Pull')
  if (!btn) throw new Error('Pull button missing')
  return btn
}

describe('SettingsOllamaModels', () => {
  it('marks only the quarantined model', async () => {
    await settle()
    const marked = [...document.querySelectorAll('tr')].filter((tr) =>
      tr.textContent?.includes('Quarantined')
    )
    expect(marked).toHaveLength(1)
    expect(marked[0].textContent).toContain('held:1b')
  })

  it('Enter on a plain tag asks the dialog and never pulls', async () => {
    await type('qwen3:8b')
    press('Enter', {}, input())
    await settle()
    expect(useOllamaCatalog().fetchTarget.value).toBe('qwen3:8b')
    expect(pullMock).not.toHaveBeenCalled()
  })

  it('clicking Pull on a plain tag does the same', async () => {
    await type('qwen3:8b')
    pullButton().click()
    await settle()
    expect(useOllamaCatalog().fetchTarget.value).toBe('qwen3:8b')
    expect(pullMock).not.toHaveBeenCalled()
  })

  it('rejects flag-shaped input with an alert and never pulls', async () => {
    await type('--insecure')
    press('Enter', {}, input())
    await settle()
    expect(useOllamaCatalog().fetchTarget.value).toBeNull()
    const alerts = Array.from(document.querySelectorAll('[role="alert"]'))
    expect(alerts.length).toBeGreaterThan(0)
    expect(alerts.some((el) => (el.textContent ?? '').trim().length > 0)).toBe(true)
    expect(pullMock).not.toHaveBeenCalled()
  })

  it('reduces a library URL to its model name', async () => {
    await type('https://ollama.com/library/llama3.2')
    press('Enter', {}, input())
    await settle()
    expect(useOllamaCatalog().fetchTarget.value).toBe('llama3.2')
  })
})
