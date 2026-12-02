import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OllamaStatus } from '@shared/ollamaRegistry'
import type { InstalledModel } from '../useOllamaModels'
import { providerBrandDef } from '@renderer/utils/providerBrands'

const ollamaStatus = ref<OllamaStatus | null>(null)
const ollamaInstalled = ref<InstalledModel[]>([])
const ollamaInstalledLoaded = ref(false)

vi.mock('../useProviderAccounts', () => ({
  useProviderAccounts: () => ({ accountFor: () => null })
}))
vi.mock('@renderer/stores/capabilities', () => ({
  useCapabilitiesStore: () => ({
    result: () => null,
    isAvailable: () => false,
    hintFor: () => null
  })
}))
vi.mock('../useAntigravityModels', () => ({
  useAntigravityModels: () => ({
    enabled: ref(false),
    loading: ref(false),
    models: ref([]),
    health: ref({ state: 'ok' }),
    account: ref(null)
  })
}))
vi.mock('../useOllamaModels', () => ({
  useOllamaModels: () => ({
    status: ollamaStatus,
    installed: ollamaInstalled,
    installedLoaded: ollamaInstalledLoaded
  })
}))

const { useProviderStatus } = await import('../useProviderStatus')

describe('useProviderStatus — Ollama (WS45-18 PR9)', () => {
  beforeEach(() => {
    ollamaStatus.value = null
    ollamaInstalled.value = []
    ollamaInstalledLoaded.value = false
  })

  it('marks Ollama as a link-out to the ollama tab', () => {
    expect(providerBrandDef('ollama')?.linksTo).toBe('ollama')
  })

  it('reports checking, not installed, stopped, and running states', () => {
    const { statusFor } = useProviderStatus()

    expect(statusFor('ollama')).toEqual({ dot: 'busy', text: 'Checking…', detail: null })

    ollamaStatus.value = { installed: false, running: false }
    expect(statusFor('ollama')).toEqual({ dot: 'off', text: 'Not installed', detail: null })

    ollamaStatus.value = { installed: true, running: false }
    expect(statusFor('ollama')).toEqual({ dot: 'idle', text: 'Stopped', detail: null })

    // Running before listInstalled completes: no premature "0 models".
    ollamaStatus.value = { installed: true, running: true }
    expect(statusFor('ollama')).toEqual({ dot: 'ok', text: 'Running', detail: null })

    ollamaInstalledLoaded.value = true
    expect(statusFor('ollama')).toEqual({ dot: 'ok', text: 'Running', detail: '0 models' })

    ollamaInstalled.value = [{ name: 'gemma4:latest', size: 1, modified_at: '' }]
    expect(statusFor('ollama')).toEqual({ dot: 'ok', text: 'Running', detail: '1 model' })

    ollamaInstalled.value = [
      { name: 'gemma4:latest', size: 1, modified_at: '' },
      { name: 'qwen3-coder:14b', size: 1, modified_at: '' }
    ]
    expect(statusFor('ollama')).toEqual({ dot: 'ok', text: 'Running', detail: '2 models' })
  })
})
