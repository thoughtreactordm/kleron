import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { atHub } from '@renderer/composables/hubState'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import { useSettingsStore } from '@renderer/stores/settings'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import type { CapabilityId, CapabilityMap } from '@shared/capabilities'
import { SECRET_SETTING_KEYS, type SecretsStatus } from '@shared/settings/secrets'

function makeSecretsStatus(overrides: Partial<SecretsStatus['configured']> = {}): SecretsStatus {
  const configured = Object.fromEntries(
    SECRET_SETTING_KEYS.map((k) => [k, overrides[k] ?? false])
  ) as SecretsStatus['configured']
  return {
    encryptionAvailable: true,
    plaintextFallbackAllowed: false,
    usingPlaintextFallback: false,
    configured
  }
}

const mockOllamaInstalled = ref<{ name: string; size: number; modified_at: string }[]>([])
const mockOllamaListInstalled = vi.fn(async () => {})
const mockAntigravityEnabled = ref(false)
const mockAntigravityInstalled = ref(false)
const mockAntigravityLoading = ref(false)
const mockAntigravityHealth = ref<{ state: 'ok' | 'degraded'; detail?: string }>({ state: 'ok' })
const mockAntigravityCheckInstalled = vi.fn(async () => {})
const mockAntigravityEnsureModelsLoaded = vi.fn()
const mockAntigravityListModels = vi.fn(async () => {})
const mockSecretsStatus = ref<SecretsStatus | null>(makeSecretsStatus())

vi.mock('@renderer/composables/useOllamaModels', () => ({
  useOllamaModels: () => ({
    installed: mockOllamaInstalled,
    installedLoaded: ref(true),
    installedLoading: ref(false),
    installedError: ref(false),
    listInstalled: mockOllamaListInstalled
  })
}))

vi.mock('@renderer/composables/useAntigravityModels', () => ({
  useAntigravityModels: () => ({
    enabled: mockAntigravityEnabled,
    models: ref([]),
    health: mockAntigravityHealth,
    account: ref(null),
    modes: ref([]),
    loading: mockAntigravityLoading,
    installed: mockAntigravityInstalled,
    checkInstalled: mockAntigravityCheckInstalled,
    ensureModelsLoaded: mockAntigravityEnsureModelsLoaded,
    listModels: mockAntigravityListModels
  })
}))

vi.mock('@renderer/composables/useSecretsStatus', () => ({
  useSecretsStatus: () => mockSecretsStatus
}))

vi.mock('@renderer/composables/useCatalogModels', () => ({
  useCatalogModels: () => ({
    models: ref([]),
    loading: ref(false),
    error: ref(null),
    refresh: vi.fn(async () => {})
  })
}))

vi.mock('@renderer/composables/useMuseModels', () => ({
  useMuseModels: () => ({
    models: ref([]),
    ensureModelsLoaded: vi.fn()
  })
}))

vi.mock('@renderer/composables/useKiroModels', () => ({
  KIRO_AGENT_PREFIX: 'kiro:',
  useKiroModels: () => ({
    catalog: ref({ models: [], defaultModel: '', image: false, modes: [] }),
    ensureModelsLoaded: vi.fn()
  })
}))

vi.mock('@renderer/composables/useSpacesStrip', () => ({
  useSpacesStrip: () => ({
    spaces: computed(() => []),
    atHub,
    currentId: ref(null),
    registry: { entries: ref([]), liveId: ref(null) },
    enterSpace: vi.fn(async () => true),
    goHub: () => {
      atHub.value = true
    }
  })
}))

vi.mock('@renderer/composables/useNeedsYou', () => ({
  useNeedsYou: () => computed(() => [])
}))

import HubFirstRun from '../HubFirstRun.vue'
import Hub from '@renderer/views/Hub.vue'

function makeCapMap(availableIds: CapabilityId[]): CapabilityMap {
  const all: CapabilityId[] = [
    'cli.claude',
    'cli.cursor',
    'cli.codex',
    'cli.kiro',
    'cli.muse',
    'speech.piper',
    'speech.whisper'
  ]
  const set = new Set(availableIds)
  return Object.fromEntries(
    all.map((id) => [id, { id, available: set.has(id), checkedAt: Date.now() }])
  ) as CapabilityMap
}

describe('HubFirstRun (WS73-11 / HB19)', () => {
  let wrapper: VueWrapper | null = null
  let api: Record<string, unknown>

  beforeEach(() => {
    vi.clearAllMocks()
    mockOllamaInstalled.value = []
    mockAntigravityEnabled.value = false
    mockAntigravityInstalled.value = false
    mockAntigravityLoading.value = false
    mockAntigravityHealth.value = { state: 'ok' }
    mockSecretsStatus.value = makeSecretsStatus()
    atHub.value = true
    useHubSideChat().close()
    api = stubWindowApi({
      settingsSet: vi.fn(async () => {}),
      capabilitiesDetect: vi.fn(async () => makeCapMap(['cli.claude'])),
      capabilitiesRefresh: vi.fn(async () => makeCapMap(['cli.claude']))
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
    document.documentElement.removeAttribute('data-reduce-motion')
    document.documentElement.classList.remove('reduce-motion')
  })

  async function mountFirstRun(availableCaps: CapabilityId[] = ['cli.claude']): Promise<{
    wrapper: VueWrapper
    onboarding: ReturnType<typeof useOnboardingStore>
    settings: ReturnType<typeof useSettingsStore>
  }> {
    const pinia = createPinia()
    setActivePinia(pinia)
    api.capabilitiesDetect = vi.fn(async () => makeCapMap(availableCaps))
    api.capabilitiesRefresh = vi.fn(async () => makeCapMap(availableCaps))

    const capStore = useCapabilitiesStore(pinia)
    await capStore.hydrate()

    const onboarding = useOnboardingStore(pinia)
    onboarding.open()

    const mounted = mountInApp(HubFirstRun, { pinia })
    wrapper = mounted.wrapper
    await settle()
    return {
      wrapper: mounted.wrapper,
      onboarding,
      settings: useSettingsStore(pinia)
    }
  }

  it('renders Step 1 inline with detected CLIs, Ollama, API providers, and advances to Step 2', async () => {
    mockOllamaInstalled.value = [{ name: 'qwen3:8b', size: 1000, modified_at: '2026-01-01' }]
    mockAntigravityEnabled.value = true
    mockAntigravityInstalled.value = true
    const { wrapper: w } = await mountFirstRun(['cli.claude', 'cli.codex'])
    expect(w.find('[data-provider-row="ollama"] [data-provider-status]').exists()).toBe(false)
    await w.find('[data-first-run-local-models]').trigger('click')
    await settle()

    // Inline surface with zero modal dialog overlay.
    expect(w.find('[data-hub-first-run]').exists()).toBe(true)
    expect(w.find('[role="dialog"]').exists()).toBe(false)
    const subtitle = w.find('[data-first-run-subtitle]').text()
    expect(subtitle).toContain('Connect an agent to get started.')
    expect(subtitle).not.toMatch(/experience mode/i)

    // Local CLIs, Antigravity (when enabled), Ollama, and hosted API providers render.
    expect(w.find('[data-provider-row="claude"] [data-provider-status="detected"]').exists()).toBe(
      true
    )
    expect(w.find('[data-provider-row="openai"] [data-provider-status="detected"]').exists()).toBe(
      true
    )
    expect(w.find('[data-provider-row="cursor"] [data-provider-status="missing"]').exists()).toBe(
      true
    )
    expect(w.find('[data-provider-row="kiro"] [data-provider-status="missing"]').exists()).toBe(
      true
    )
    expect(
      w.find('[data-provider-row="antigravity"] [data-provider-status="detected"]').exists()
    ).toBe(true)
    expect(w.find('[data-provider-row="ollama"] [data-provider-status="detected"]').exists()).toBe(
      true
    )
    expect(w.find('[data-provider-row="openrouter.apiKey"]').exists()).toBe(true)
    expect(w.find('[data-provider-row="vercelGateway.apiKey"]').exists()).toBe(true)

    // Inline API key input expands when clicking Add key.
    await w.find('[data-provider-toggle="openrouter.apiKey"]').trigger('click')
    await settle()
    expect(w.find('input[type="password"]').exists()).toBe(true)

    // Footer shows Step 1 copy and enabled Continue button.
    expect(w.text()).toContain('Step 1 of 2 · Keys stay in your OS keychain')
    const continueBtn = w.find('[data-first-run-continue]')
    expect(continueBtn.attributes('disabled')).toBeUndefined()

    await continueBtn.trigger('click')
    await settle()

    expect(w.find('[data-first-run-step="2"]').exists()).toBe(true)
    expect(w.text()).not.toContain('Meet your squad')
    expect(w.text()).not.toContain('Start the squad')
  })

  it('disables Continue on Step 1 when no usable agent is detected', async () => {
    const { wrapper: w } = await mountFirstRun([])

    expect(w.text()).toContain('No usable agent detected')
    expect(w.find('[data-first-run-continue]').attributes('disabled')).toBeDefined()
  })

  it('wires Step 2 color mode, UI scale, and reduce motion live to settings', async () => {
    const { wrapper: w, settings } = await mountFirstRun(['cli.claude'])

    await w.find('[data-first-run-continue]').trigger('click')
    await settle()
    expect(w.find('[data-first-run-step="2"]').exists()).toBe(true)

    // Color mode radio group -> appearance.colorMode.
    const lightOption = w
      .findAll('[data-first-run-color-mode] button[role="radio"]')
      .find((btn) => btn.attributes('value') === 'light')
    expect(lightOption).toBeDefined()
    await lightOption!.trigger('click')
    await settle()
    expect(settings.get('appearance.colorMode')).toBe('light')
    expect(api.settingsSet).toHaveBeenCalledWith('appearance.colorMode', 'light')

    // Text & UI scale -> appearance.uiScale.
    await w.find('[data-ui-scale-option="large"]').trigger('click')
    await settle()
    expect(settings.get('appearance.uiScale')).toBe(1.1)
    expect(api.settingsSet).toHaveBeenCalledWith('appearance.uiScale', 1.1)

    await w.find('[data-ui-scale-option="compact"]').trigger('click')
    await settle()
    expect(settings.get('appearance.uiScale')).toBe(0.9)
    expect(api.settingsSet).toHaveBeenCalledWith('appearance.uiScale', 0.9)

    // Reduce motion switch -> appearance.reduceMotion.
    const motionSwitch = w.find('[data-first-run-reduce-motion]')
    await motionSwitch.trigger('click')
    await settle()
    expect(settings.get('appearance.reduceMotion')).toBe(true)
    expect(api.settingsSet).toHaveBeenCalledWith('appearance.reduceMotion', true)

    // Back returns to Step 1 cleanly.
    await w.find('[data-first-run-back]').trigger('click')
    await settle()
    expect(w.find('[data-first-run-step="1"]').exists()).toBe(true)
  })

  it('persists onboarding.completed = true and closes on Enter Hub without forcing Familiars', async () => {
    const { wrapper: w, onboarding, settings } = await mountFirstRun(['cli.claude'])
    onboarding.pendingDefaultModel = 'claude-opus-4.6'

    await w.find('[data-first-run-continue]').trigger('click')
    await settle()

    await w.find('[data-first-run-enter-hub]').trigger('click')
    await settle()

    expect(settings.get('chat.defaultModel')).toBe('claude-opus-4.6')
    expect(settings.get('onboarding.completed')).toBe(true)
    expect(settings.get('familiar.enabled')).toBe(false)
    expect(api.settingsSet).toHaveBeenCalledWith('chat.defaultModel', 'claude-opus-4.6')
    expect(api.settingsSet).toHaveBeenCalledWith('onboarding.completed', true)
    expect(onboarding.isOpen).toBe(false)
    expect(w.findComponent(HubFirstRun).emitted('complete')).toHaveLength(1)
  })

  it('skips Step 2 in one click and persists onboarding.completed = true', async () => {
    const { wrapper: w, onboarding, settings } = await mountFirstRun(['cli.claude'])

    await w.find('[data-first-run-continue]').trigger('click')
    await settle()

    await w.find('[data-first-run-skip]').trigger('click')
    await settle()

    expect(settings.get('onboarding.completed')).toBe(true)
    expect(api.settingsSet).toHaveBeenCalledWith('onboarding.completed', true)
    expect(onboarding.isOpen).toBe(false)
    expect(w.findComponent(HubFirstRun).emitted('complete')).toHaveLength(1)
  })

  it('persists onboarding.completed = true and emits startProject on Start a project', async () => {
    const { wrapper: w, onboarding, settings } = await mountFirstRun(['cli.claude'])

    await w.find('[data-first-run-continue]').trigger('click')
    await settle()

    await w.find('[data-first-run-start-project]').trigger('click')
    await settle()

    expect(settings.get('onboarding.completed')).toBe(true)
    expect(api.settingsSet).toHaveBeenCalledWith('onboarding.completed', true)
    expect(onboarding.isOpen).toBe(false)
    expect(w.findComponent(HubFirstRun).emitted('startProject')).toHaveLength(1)
  })

  it('mounts inline in Hub.vue, hides Pulse Pill & SideChat, and triggers Hub chat startProject', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    api.capabilitiesDetect = vi.fn(async () => makeCapMap(['cli.claude']))
    await useCapabilitiesStore(pinia).hydrate()

    // Start away from Hub with a side chat open; onboarding.open() should navigate to Hub and
    // close the side chat.
    atHub.value = false
    const sideChat = useHubSideChat()
    sideChat.openQueue()

    const onboarding = useOnboardingStore(pinia)
    onboarding.open()
    expect(atHub.value).toBe(true)
    expect(sideChat.isOpen.value).toBe(false)

    const startProjectSpy = vi.fn()
    const ChatStub = defineComponent({
      name: 'Chat',
      setup(_, { expose }) {
        expose({ startProject: startProjectSpy })
        return {}
      },
      template: '<div data-stub-hub-chat />'
    })

    const mounted = mountInApp(Hub, {
      pinia,
      global: {
        stubs: {
          Chat: ChatStub,
          HubSideChat: {
            props: ['mode'],
            template: '<div data-stub-sidechat :data-mode="mode" />'
          }
        }
      }
    })
    wrapper = mounted.wrapper
    await settle()

    expect(wrapper.find('[data-hub-first-run]').exists()).toBe(true)
    expect(wrapper.find('[data-stub-hub-chat]').exists()).toBe(false)
    expect(wrapper.find('[data-stub-sidechat]').exists()).toBe(false)
    expect(wrapper.find('[data-hub-pulse-pill]').exists()).toBe(false)

    await wrapper.find('[data-first-run-continue]').trigger('click')
    await settle()
    await wrapper.find('[data-first-run-start-project]').trigger('click')
    await settle()

    expect(wrapper.find('[data-hub-first-run]').exists()).toBe(false)
    expect(wrapper.find('[data-stub-hub-chat]').exists()).toBe(true)
    expect(wrapper.find('[data-stub-sidechat]').exists()).toBe(true)
    expect(startProjectSpy).toHaveBeenCalledTimes(1)
  })
})
