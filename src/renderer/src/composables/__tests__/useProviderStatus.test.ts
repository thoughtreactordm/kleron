import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OllamaStatus } from '@shared/ollamaRegistry'
import type { InstalledModel } from '../useOllamaModels'
import { providerBrandDef } from '@renderer/utils/providerBrands'

const ollamaStatus = ref<OllamaStatus | null>(null)
const ollamaInstalled = ref<InstalledModel[]>([])
const ollamaInstalledLoaded = ref(false)
const museCap = ref<{ available: boolean; version?: string } | null>(null)

vi.mock('../useProviderAccounts', () => ({
  useProviderAccounts: () => ({ accountFor: () => null })
}))
vi.mock('@renderer/stores/capabilities', () => ({
  useCapabilitiesStore: () => ({
    result: (id: string) =>
      id === 'cli.muse' && museCap.value
        ? { id, available: museCap.value.available, version: museCap.value.version, checkedAt: 1 }
        : null,
    isAvailable: (id: string) => id === 'cli.muse' && !!museCap.value?.available,
    hintFor: (id: string) => (id === 'cli.muse' ? 'install hint' : null)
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

describe('useProviderStatus — Muse', () => {
  beforeEach(() => {
    museCap.value = null
  })

  it('reports checking, installed (with version), and not installed', () => {
    const { statusFor } = useProviderStatus()

    expect(statusFor('muse')).toEqual({ dot: 'busy', text: 'Checking…', detail: null })

    museCap.value = { available: false }
    expect(statusFor('muse')).toEqual({ dot: 'off', text: 'Not installed', detail: 'install hint' })

    museCap.value = { available: true, version: '1.4.28' }
    expect(statusFor('muse')).toEqual({
      dot: 'ok',
      text: 'Installed',
      detail: "muse 1.4.28 — sign-in is Muse's own (`muse login`)"
    })

    museCap.value = { available: true }
    expect(statusFor('muse')).toEqual({ dot: 'ok', text: 'Installed', detail: null })
  })
})
