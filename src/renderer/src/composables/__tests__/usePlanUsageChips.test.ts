import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, reactive, ref } from 'vue'
import type { AgentBrand } from '@shared/adapters/types'
import type { ProviderUsageSnapshot, ProviderUsageWindow } from '@shared/providerUsage'

const mockCapHydrated = ref(true)
const mockAccountStates = reactive<Record<string, { state: string; label: string; icon: string }>>({
  claude: { state: 'signed-in', label: 'Claude', icon: 'i-tabler-sparkles' },
  openai: { state: 'signed-in', label: 'Codex', icon: 'i-tabler-terminal-2' }
})
const mockProviderByBrand = reactive<Partial<Record<AgentBrand, ProviderUsageSnapshot>>>({})
const mockRefreshProvider = vi.fn(async () => {})
const mockUsageSetBackground = vi.fn(async () => {})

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
  ACCOUNT_BRANDS: ['claude', 'openai', 'openrouter'] as AgentBrand[],
  useProviderAccounts: () => ({
    accountFor: (brand: AgentBrand) => mockAccountStates[brand]
  })
}))

import {
  _resetPlanUsagePollingForTests,
  headlineFor,
  usageTone,
  usageToneClass,
  usePlanUsageChips,
  windowItem
} from '../usePlanUsageChips'

function makeWindow(over: Partial<ProviderUsageWindow> = {}): ProviderUsageWindow {
  return {
    id: 'five_hour',
    label: 'Session',
    percentUsed: 42,
    resetsAt: null,
    windowMinutes: 300,
    ...over
  }
}

function makeSnapshot(over: Partial<ProviderUsageSnapshot> = {}): ProviderUsageSnapshot {
  return {
    brand: 'claude',
    available: true,
    limitsAvailable: true,
    planName: 'Max',
    windows: [makeWindow()],
    credits: [],
    source: 'oauth-api',
    error: null,
    updatedAt: 1_000,
    statusUrl: null,
    ...over
  }
}

describe('usePlanUsageChips (WS73-2 / HB13)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    _resetPlanUsagePollingForTests()
    mockCapHydrated.value = true
    for (const key of Object.keys(mockProviderByBrand) as AgentBrand[]) {
      delete mockProviderByBrand[key]
    }
    vi.stubGlobal('window', {
      api: {
        usageSetBackground: mockUsageSetBackground
      }
    })
  })

  afterEach(() => {
    _resetPlanUsagePollingForTests()
    vi.unstubAllGlobals()
  })

  it('derives shared threshold tones and text classes (>=80 error, >=50 warning, else normal/toned)', () => {
    expect(usageTone(85)).toBe('error')
    expect(usageTone(80)).toBe('error')
    expect(usageTone(65)).toBe('warning')
    expect(usageTone(50)).toBe('warning')
    expect(usageTone(20)).toBe('normal')
    expect(usageTone(null)).toBe('normal')

    expect(usageToneClass(82, 'text-toned')).toBe('text-error')
    expect(usageToneClass(55, 'text-toned')).toBe('text-warning')
    expect(usageToneClass(25, 'text-toned')).toBe('text-toned')
    expect(usageToneClass(25, '')).toBe('')
  })

  it('formats window items and credit headlines consistently', () => {
    const item = windowItem(makeWindow({ percentUsed: 84, windowMinutes: 300 }), 1_000)
    expect(item).toMatchObject({
      id: 'five_hour',
      tag: '5h',
      value: '84%',
      tone: 'error',
      textClass: 'text-error',
      stripTextClass: 'text-error'
    })

    const creditSnap = makeSnapshot({
      brand: 'openrouter',
      limitsAvailable: false,
      windows: [],
      credits: [{ label: 'Credits', balance: 12.5, unit: 'usd' }]
    })
    const creditHeadline = headlineFor(creditSnap, [], 1_000)
    expect(creditHeadline).toHaveLength(1)
    expect(creditHeadline[0]).toMatchObject({
      tag: null,
      value: '$12.50 left',
      tone: 'normal',
      stripTextClass: 'text-toned'
    })
  })

  it('ref-counts background polling across multiple consumers: unmounting one keeps polling alive, unmounting the last stops it', () => {
    const scopeA = effectScope()
    const scopeB = effectScope()

    scopeA.run(() => usePlanUsageChips({ enabled: true }))
    expect(mockUsageSetBackground).toHaveBeenCalledTimes(1)
    expect(mockUsageSetBackground).toHaveBeenLastCalledWith(['claude', 'openai'])

    // Second consumer mounts with the same brands: no redundant IPC call.
    scopeB.run(() => usePlanUsageChips({ enabled: true }))
    expect(mockUsageSetBackground).toHaveBeenCalledTimes(1)

    // Unmounting one consumer must NOT stop background polling for the remaining consumer.
    scopeA.stop()
    expect(mockUsageSetBackground).toHaveBeenCalledTimes(1)
    expect(mockUsageSetBackground).not.toHaveBeenCalledWith([])

    // Unmounting the last consumer stops background polling cleanly.
    scopeB.stop()
    expect(mockUsageSetBackground).toHaveBeenCalledTimes(2)
    expect(mockUsageSetBackground).toHaveBeenLastCalledWith([])
  })

  it('keeps polling alive when one consumer disables its setting while another stays enabled', async () => {
    const bottomEnabled = ref(true)
    const hubEnabled = ref(true)
    const scopeBottom = effectScope()
    const scopeHub = effectScope()

    scopeBottom.run(() => usePlanUsageChips({ enabled: bottomEnabled }))
    scopeHub.run(() => usePlanUsageChips({ enabled: hubEnabled }))
    expect(mockUsageSetBackground).toHaveBeenCalledTimes(1)
    expect(mockUsageSetBackground).toHaveBeenLastCalledWith(['claude', 'openai'])

    // Disabling BottomBar while Hub strip stays on keeps polling alive.
    bottomEnabled.value = false
    await nextTick()
    expect(mockUsageSetBackground).toHaveBeenCalledTimes(1)

    // Disabling Hub strip too stops background polling.
    hubEnabled.value = false
    await nextTick()
    expect(mockUsageSetBackground).toHaveBeenCalledTimes(2)
    expect(mockUsageSetBackground).toHaveBeenLastCalledWith([])

    scopeBottom.stop()
    scopeHub.stop()
    // Already cleared — unmounting should not send a duplicate empty call.
    expect(mockUsageSetBackground).toHaveBeenCalledTimes(2)
  })
})
