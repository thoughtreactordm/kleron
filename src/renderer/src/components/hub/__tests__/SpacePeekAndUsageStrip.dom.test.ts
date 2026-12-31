import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive, ref } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { _resetPlanUsagePollingForTests } from '@renderer/composables/usePlanUsageChips'
import type { StripSpace } from '@renderer/composables/useSpacesStrip'
import type { AgentBrand } from '@shared/adapters/types'
import type { ProviderUsageSnapshot } from '@shared/providerUsage'

const mockSettings = reactive<Record<string, unknown>>({
  'hub.showUsageInStrip': true,
  'chat.hud.bottomBarUsage': true
})
const mockCapHydrated = ref(true)
const mockProviderByBrand = reactive<Partial<Record<AgentBrand, ProviderUsageSnapshot>>>({})
const mockRefreshProvider = vi.fn(async () => {})

vi.mock('@renderer/stores/settings', () => ({
  useSettingsStore: () => ({
    get: (key: string) => mockSettings[key],
    set: vi.fn(async (key: string, value: unknown) => {
      mockSettings[key] = value
    })
  })
}))

vi.mock('@renderer/stores/capabilities', () => ({
  useCapabilitiesStore: () => ({
    get hydrated() {
      return mockCapHydrated.value
    }
  })
}))

vi.mock('@renderer/stores/usage', () => ({
  useUsageStore: () => ({
    providerByBrand: mockProviderByBrand,
    refreshProvider: mockRefreshProvider
  })
}))

vi.mock('@renderer/composables/useProviderAccounts', () => ({
  ACCOUNT_BRANDS: ['claude', 'openai'] as AgentBrand[],
  useProviderAccounts: () => ({
    accountFor: (brand: AgentBrand) =>
      brand === 'claude'
        ? { state: 'signed-in', label: 'Claude', icon: 'i-tabler-sparkles' }
        : brand === 'openai'
          ? { state: 'signed-in', label: 'Codex', icon: 'i-tabler-terminal-2' }
          : undefined,
    signIn: vi.fn()
  })
}))

import SpacePeek from '../SpacePeek.vue'
import UsageStrip from '../UsageStrip.vue'

function makeSpace(over: Partial<StripSpace> = {}): StripSpace {
  return {
    id: 'space-b',
    name: 'oscine',
    location: 'Local',
    branch: 'feat/audio',
    pinned: false,
    live: true,
    suspended: false,
    familiarsSkip: null,
    openedAt: Date.now() - 60_000,
    lastOpened: Date.now() - 60_000,
    attention: [],
    agents: [],
    readyToReview: false,
    devServers: [],
    board: null,
    path: '/repos/oscine',
    ...over
  }
}

describe('SpacePeek clickable rows & Hub UsageStrip (WS73-2)', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    vi.clearAllMocks()
    useHubSideChat().close()
    _resetPlanUsagePollingForTests()
    mockSettings['hub.showUsageInStrip'] = true
    mockCapHydrated.value = true
    for (const key of Object.keys(mockProviderByBrand) as AgentBrand[]) {
      delete mockProviderByBrand[key]
    }
    stubWindowApi({
      usageSetBackground: vi.fn(async () => {})
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    useHubSideChat().close()
    _resetPlanUsagePollingForTests()
    document.body.innerHTML = ''
  })

  it('opens floating HubSideChat for the clicked running agent row and dismisses peek without entering space', async () => {
    const sideChat = useHubSideChat()
    const space = makeSpace({
      agents: [{ name: 'Refactor DSP', step: 'Running vitest', conversationId: 'conv-dsp' }]
    })

    ;({ wrapper } = mountInApp(SpacePeek, {
      props: { space, current: false, here: false }
    }))
    await settle()

    const agentBtn = wrapper.find('[data-peek-agent="conv-dsp"]')
    expect(agentBtn.exists()).toBe(true)
    await agentBtn.trigger('click')
    await settle()

    expect(sideChat.target.value).toEqual({
      kind: 'space',
      spaceId: 'space-b',
      conversationId: 'conv-dsp'
    })

    const peek = wrapper.findComponent(SpacePeek)
    expect(peek.emitted('dismiss')).toHaveLength(1)
    expect(peek.emitted('open')).toBeUndefined()
  })

  it('opens HubSideChat for a clicked waiting attention row without entering space', async () => {
    const sideChat = useHubSideChat()
    const space = makeSpace({
      attention: [
        {
          kind: 'permission',
          label: 'Allow firmware upload',
          createdAt: Date.now() - 30_000,
          conversationId: 'conv-fw'
        }
      ]
    })

    ;({ wrapper } = mountInApp(SpacePeek, {
      props: { space, current: false, here: false }
    }))
    await settle()

    const attentionBtn = wrapper.find('[data-peek-attention="conv-fw"]')
    expect(attentionBtn.exists()).toBe(true)
    await attentionBtn.trigger('click')
    await settle()

    expect(sideChat.target.value).toEqual({
      kind: 'space',
      spaceId: 'space-b',
      conversationId: 'conv-fw'
    })

    const peek = wrapper.findComponent(SpacePeek)
    expect(peek.emitted('dismiss')).toHaveLength(1)
    expect(peek.emitted('open')).toBeUndefined()
  })

  it('renders provider rows with shared tones, opens ProviderUsageDetails popover, and respects hub.showUsageInStrip', async () => {
    mockProviderByBrand.claude = {
      brand: 'claude',
      available: true,
      limitsAvailable: true,
      planName: 'Max',
      windows: [
        {
          id: 'five_hour',
          label: 'Session',
          subtitle: '5-hour window',
          percentUsed: 84,
          resetsAt: Date.now() + 3_600_000,
          windowMinutes: 300
        }
      ],
      credits: [],
      source: 'oauth-api',
      error: null,
      updatedAt: Date.now(),
      statusUrl: null
    }
    mockProviderByBrand.openai = {
      brand: 'openai',
      available: true,
      limitsAvailable: true,
      planName: 'Pro',
      windows: [
        {
          id: 'primary',
          label: 'Session',
          subtitle: '5-hour window',
          percentUsed: 55,
          resetsAt: null,
          windowMinutes: 300
        }
      ],
      credits: [],
      source: 'session-log',
      error: null,
      updatedAt: Date.now(),
      statusUrl: null
    }

    ;({ wrapper } = mountInApp(UsageStrip))
    await settle()

    const usageStrip = wrapper.find('[data-hub-usage-strip]')
    expect(usageStrip.exists()).toBe(true)
    expect(usageStrip.classes()).toContain('fx-card')
    expect(usageStrip.classes()).toContain('rounded-xl')
    expect(usageStrip.classes()).toContain('bg-default')
    expect(usageStrip.classes()).toContain('ring')
    expect(usageStrip.classes()).toContain('ring-default')
    // Pin 4: no duplicate fx-divider-h or double border-t rule inside UsageStrip
    expect(usageStrip.find('.fx-divider-h').exists()).toBe(false)
    expect(usageStrip.find('.border-t').exists()).toBe(false)
    expect(wrapper.text()).toContain('Usage')

    const claudeRow = wrapper.find('[data-usage-strip-row="claude"]')
    const codexRow = wrapper.find('[data-usage-strip-row="openai"]')
    expect(claudeRow.exists()).toBe(true)
    expect(codexRow.exists()).toBe(true)
    expect(claudeRow.text()).toContain('Claude')
    expect(claudeRow.text()).toContain('5h 84%')
    expect(claudeRow.html()).toContain('text-error')
    expect(codexRow.text()).toContain('Codex')
    expect(codexRow.text()).toContain('5h 55%')
    expect(codexRow.html()).toContain('text-warning')

    // Clicking a provider row opens the shared ProviderUsageDetails popover.
    await claudeRow.trigger('click')
    await settle()
    expect(document.body.textContent).toContain('Claude plan usage')
    expect(document.body.textContent).toContain('Max')

    // Turning off hub.showUsageInStrip hides UsageStrip immediately.
    mockSettings['hub.showUsageInStrip'] = false
    await settle()
    expect(wrapper.find('[data-hub-usage-strip]').exists()).toBe(false)
  })

  it('renders nothing in UsageStrip when there are zero usage chips (no ghost border)', async () => {
    mockSettings['hub.showUsageInStrip'] = true
    ;({ wrapper } = mountInApp(UsageStrip))
    await settle()

    expect(wrapper.find('[data-hub-usage-strip]').exists()).toBe(false)
    expect(wrapper.find('.fx-divider-h').exists()).toBe(false)
  })
})
