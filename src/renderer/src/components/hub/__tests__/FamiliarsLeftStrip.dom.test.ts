import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive, ref } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import type {
  SquadFamiliarStatus,
  SquadRosterEntry,
  SquadSummary
} from '@shared/familiar/squadThread'

const mockSettings = reactive<Record<string, unknown>>({
  'familiar.enabled': true,
  'familiar.squad.allowanceUsdPerWeek': 10,
  'hub.showUsageInStrip': false,
  'chat.lastComposerSelection': { agentId: null, effort: null },
  'chat.maxConversations': 100
})
const mockRoster = ref<SquadRosterEntry[]>([])
const mockStatuses = ref<SquadFamiliarStatus[]>([])
const mockSummary = ref<SquadSummary | null>(null)
const mockOpenSettingsAt = vi.fn()
const mockEnsureThread = vi.fn(async (id: string) => `thread-${id}`)
const mockOpenThread = vi.fn()
const mockOpenJobChat = vi.fn()
const mockEnterSpace = vi.fn(async () => true)
const mockOpenFile = vi.fn(async () => {})
const mockAtHub = ref(true)
const mockCurrentId = ref<string | null>('space-a')

vi.mock('@renderer/stores/settings', () => ({
  useSettingsStore: () => ({
    get: (key: string) => mockSettings[key],
    set: vi.fn(async (key: string, value: unknown) => {
      mockSettings[key] = value
    })
  })
}))

vi.mock('@renderer/composables/openSettingsAt', () => ({
  openSettingsAt: (...args: unknown[]) => mockOpenSettingsAt(...args)
}))

vi.mock('@renderer/composables/useSquadThreads', () => ({
  useSquadThreads: () => ({
    roster: mockRoster,
    entry: (id: string) => mockRoster.value.find((f) => f.id === id),
    nameOf: (id: string) => mockRoster.value.find((f) => f.id === id)?.name ?? id,
    ensureThread: mockEnsureThread,
    openThread: mockOpenThread,
    openJobChat: mockOpenJobChat
  })
}))

vi.mock('@renderer/composables/useSpacesStrip', () => ({
  useSpacesStrip: () => ({
    spaces: ref([]),
    atHub: mockAtHub,
    currentId: mockCurrentId,
    open: ref(true),
    registry: {
      entries: ref([]),
      liveId: ref(null),
      open: vi.fn(async () => true),
      rename: vi.fn(),
      reorderPins: vi.fn()
    },
    goHub: vi.fn(),
    enterSpace: mockEnterSpace,
    togglePin: vi.fn(),
    suspend: vi.fn(),
    close: vi.fn()
  }),
  orderStrip: () => ({ pinned: [], others: [] }),
  spaceContextualSubline: () => null,
  spaceStatus: () => 'idle'
}))

vi.mock('@renderer/composables/useEditorPanel', () => ({
  useEditorPanel: () => ({
    openFile: mockOpenFile
  })
}))

import HubSpacesColumn from '../HubSpacesColumn.vue'
import FamiliarTiles from '../FamiliarTiles.vue'
import SideChatFamiliarView from '../SideChatFamiliarView.vue'

const VIVI: SquadRosterEntry = {
  id: 'vivi',
  name: 'Vivi',
  avatar: { species: 'cat', color: 'slate' },
  outcome: 'Keep docs crisp',
  on: true,
  agent: null
}

const ORIN: SquadRosterEntry = {
  id: 'orin',
  name: 'Orin',
  avatar: { species: 'owl', color: 'amber' },
  outcome: 'Watch CI and builds',
  on: true,
  agent: null
}

describe('Familiars Left Strip consolidation (WS73-4)', () => {
  let wrapper: VueWrapper | null = null
  let squadPauseMock: ReturnType<typeof vi.fn>
  let squadDomainFileMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.clearAllMocks()
    useHubSideChat().close()
    mockAtHub.value = true
    mockCurrentId.value = 'space-a'
    mockSettings['familiar.enabled'] = true
    mockSettings['hub.showUsageInStrip'] = false
    mockRoster.value = [VIVI, ORIN]
    mockStatuses.value = [
      {
        familiar: 'vivi',
        state: 'needs-you',
        asks: [
          { id: 'ask-1', label: 'Review wiki update', createdAt: 100 },
          { id: 'ask-2', label: 'Approve release note', createdAt: 200 }
        ],
        job: null,
        nextUp: [],
        tally: { doneToday: 1, inReview: 0, nextUp: 0 },
        waitReason: null,
        paused: false,
        squadPaused: false,
        lastFinishedAt: null
      },
      {
        familiar: 'orin',
        state: 'working',
        asks: [],
        job: {
          id: 'job-ci',
          title: 'Fix flaky vitest run',
          spaceId: 'space-a',
          chatId: 'chat-ci',
          startedAt: 300
        },
        nextUp: [],
        tally: { doneToday: 0, inReview: 1, nextUp: 0 },
        waitReason: null,
        paused: false,
        squadPaused: false,
        lastFinishedAt: null
      }
    ]
    mockSummary.value = {
      paused: null,
      allowance: { spentUsd: 3.4, capUsd: 10, resetsAt: Date.now() + 86_400_000, holding: 0 },
      quota: {
        brand: 'claude',
        label: '5h window',
        percentUsed: 42,
        resetsAt: null,
        reservePercent: 85,
        waiting: []
      },
      next: { familiar: 'vivi', at: Date.now() + 3_600_000 },
      brief: {
        jobId: 'job-brief',
        familiar: 'vivi',
        chatId: 'chat-brief',
        body: 'Everything green overnight. **2 docs updated.**',
        at: Date.now() - 600_000
      }
    }
    squadPauseMock = vi.fn(async (payload: { familiar?: string; paused: boolean }) => {
      if (!payload.familiar && mockSummary.value) {
        mockSummary.value = {
          ...mockSummary.value,
          paused: payload.paused ? { since: Date.now(), parked: 0 } : null
        }
      }
    })
    squadDomainFileMock = vi.fn(async (id: string) => `/home/user/.kleron/familiars/${id}.md`)

    stubWindowApi({
      spacesList: vi.fn(async () => []),
      chatListConversationSummaries: vi.fn(async () => []),
      chatListGroups: vi.fn(async () => []),
      missionList: vi.fn(async () => []),
      squadStatus: vi.fn(async () => mockStatuses.value),
      squadAsks: vi.fn(async () => []),
      squadListParked: vi.fn(async () => []),
      squadSummary: vi.fn(async () => mockSummary.value),
      squadList: vi.fn(async () => ({ familiars: [], skipped: [] })),
      squadPause: squadPauseMock,
      squadDomainFile: squadDomainFileMock,
      squadLibraryList: vi.fn(async () => [])
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    useHubSideChat().close()
    document.body.innerHTML = ''
  })

  it('renders expanded Left Strip Familiar fx-cards with large gazing avatars and opens HubSideChat on click', async () => {
    const sideChat = useHubSideChat()
    ;({ wrapper } = mountInApp(HubSpacesColumn, {
      global: {
        stubs: {
          FamiliarAvatar: {
            props: ['expression', 'size', 'gaze'],
            template:
              '<span data-stub-avatar :data-expr="expression" :data-size="size" :data-gaze="gaze" />'
          },
          UsageStrip: true,
          SquadActivateModal: true
        }
      }
    }))
    await settle(4)

    const familiarsSection = wrapper.find('[data-hub-familiars-section]')
    expect(familiarsSection.exists()).toBe(true)
    expect(familiarsSection.find('.fx-divider-h').exists()).toBe(false)

    const viviRow = wrapper.find('[data-familiar-row="vivi"]')
    const orinRow = wrapper.find('[data-familiar-row="orin"]')
    expect(viviRow.exists()).toBe(true)
    expect(orinRow.exists()).toBe(true)

    // Pin 1: tactile fx-card + bg-default surface for seamless TabJoinSeam peeks
    expect(viviRow.classes()).toContain('fx-card')
    expect(viviRow.classes()).toContain('bg-default')
    expect(viviRow.classes()).toContain('ring')

    // Unified presentFamiliarStatus copy + bigger live avatars (>= 44px) with wide cursor gaze (>= 400px)
    expect(viviRow.find('[data-familiar-row-status="vivi"]').text()).toBe('Needs you (2)')
    expect(viviRow.find('[data-stub-avatar]').attributes('data-expr')).toBe('needs')
    expect(
      Number(viviRow.find('[data-stub-avatar]').attributes('data-size'))
    ).toBeGreaterThanOrEqual(44)
    expect(
      Number(viviRow.find('[data-stub-avatar]').attributes('data-gaze'))
    ).toBeGreaterThanOrEqual(400)
    expect(orinRow.find('[data-familiar-row-status="orin"]').text()).toBe('Fix flaky vitest run')
    expect(orinRow.find('[data-stub-avatar]').attributes('data-expr')).toBe('working')

    // Clicking a Familiar opens HubSideChat without hijacking center Hub
    await viviRow.trigger('click')
    await settle()
    expect(sideChat.target.value).toEqual({ kind: 'familiar', familiarId: 'vivi' })
    expect(mockOpenThread).not.toHaveBeenCalled()

    // Clicking the same row again toggles HubSideChat closed
    await viviRow.trigger('click')
    await settle()
    expect(sideChat.target.value).toBeNull()
  })

  it('opens the Single Brief Ops Popover with brief, allowance meter, Pause all, and Settings', async () => {
    ;({ wrapper } = mountInApp(HubSpacesColumn, {
      global: {
        stubs: {
          FamiliarAvatar: true,
          UsageStrip: true,
          SquadActivateModal: true
        }
      }
    }))
    await settle(4)

    const briefBtn = wrapper.find('[data-familiars-brief-trigger]')
    expect(briefBtn.exists()).toBe(true)
    expect(briefBtn.text()).toContain('Brief')

    await briefBtn.trigger('click')
    await settle(4)

    const popover = document.body.querySelector('[data-familiars-ops-popover]')
    expect(popover).not.toBeNull()
    expect(popover!.textContent).toContain("Today's brief")
    expect(popover!.textContent).toContain('Everything green overnight.')
    expect(popover!.textContent).toContain('Allowance this week')
    expect(popover!.textContent).toContain('$3.40 of $10')
    expect(popover!.textContent).toContain('Claude 5h window')
    expect(popover!.textContent).toContain('Next: Vivi')

    // Global Pause all updates squad pause state and trigger label flips to Paused
    const pauseAllBtn = document.body.querySelector(
      '[data-familiars-pause-all]'
    ) as HTMLButtonElement | null
    expect(pauseAllBtn).not.toBeNull()
    expect(pauseAllBtn!.textContent).toContain('Pause all')
    pauseAllBtn!.click()
    await settle(4)

    expect(squadPauseMock).toHaveBeenCalledWith({ paused: true })
    expect(briefBtn.text()).toContain('Paused')

    // Settings link opens Familiars settings section
    const settingsBtn = document.body.querySelector(
      '[data-familiars-ops-settings]'
    ) as HTMLButtonElement | null
    expect(settingsBtn).not.toBeNull()
    settingsBtn!.click()
    await settle()
    expect(mockOpenSettingsAt).toHaveBeenCalledWith({ section: 'squad' })
  })

  it('shows quiet inline Activate Familiars CTA when familiar.enabled is OFF and opens modal', async () => {
    mockSettings['familiar.enabled'] = false
    ;({ wrapper } = mountInApp(HubSpacesColumn, {
      global: {
        stubs: {
          FamiliarAvatar: true,
          UsageStrip: true,
          SquadActivateModal: {
            props: ['open'],
            template: '<div v-if="open" data-stub-activate-modal />'
          }
        }
      }
    }))
    await settle()

    const cta = wrapper.find('[data-familiars-activate-cta]')
    expect(cta.exists()).toBe(true)
    expect(cta.classes()).toEqual(
      expect.arrayContaining(['fx-card', 'bg-default', 'ring', 'ring-default'])
    )
    expect(cta.text()).toContain('Background helpers for docs, CI, and triage.')
    expect(wrapper.find('[data-familiars-brief-trigger]').exists()).toBe(false)
    expect(wrapper.find('[data-stub-activate-modal]').exists()).toBe(false)

    await wrapper.find('[data-familiars-activate-button]').trigger('click')
    await settle()
    expect(wrapper.find('[data-stub-activate-modal]').exists()).toBe(true)
  })

  it('renders pure FamiliarAvatar tiles in folded strip: Hub routes to HubSideChat, Space opens resizable joined mini chat', async () => {
    mockAtHub.value = true
    mockSummary.value = {
      ...mockSummary.value!,
      paused: { since: Date.now() - 10_000, parked: 0 }
    }
    const sideChat = useHubSideChat()
    ;({ wrapper } = mountInApp(FamiliarTiles, {
      global: {
        stubs: {
          Chat: { template: '<div data-stub-mini-chat />' },
          FamiliarAvatar: {
            props: ['expression', 'size', 'gaze'],
            template:
              '<span data-stub-tile-avatar :data-expr="expression" :data-size="size" :data-gaze="gaze" />'
          }
        }
      }
    }))
    await settle(4)

    // No duplicate global pause/resume button in folded strip
    expect(wrapper.find('button[aria-label="Resume squad"]').exists()).toBe(false)
    expect(wrapper.find('[data-familiars-pause-all]').exists()).toBe(false)

    const orinTile = wrapper.find('[data-familiar-tile="orin"]')
    expect(orinTile.exists()).toBe(true)
    expect(orinTile.classes()).toContain('bg-default')
    expect(orinTile.classes()).toContain('ring')
    expect(
      Number(orinTile.find('[data-stub-tile-avatar]').attributes('data-size'))
    ).toBeGreaterThanOrEqual(44)
    expect(
      Number(orinTile.find('[data-stub-tile-avatar]').attributes('data-gaze'))
    ).toBeGreaterThanOrEqual(400)

    // On the Hub: clicking a folded strip Familiar tile opens docked HubSideChat
    await orinTile.trigger('click')
    await settle()
    expect(sideChat.target.value).toEqual({ kind: 'familiar', familiarId: 'orin' })
    expect(mockOpenThread).not.toHaveBeenCalled()
    sideChat.close()

    // Inside a Space: clicking opens a joined resizable mini chat popover instead of HubSideChat
    mockAtHub.value = false
    await settle(4)

    await orinTile.trigger('click')
    await settle(6)

    expect(sideChat.target.value).toBeNull()
    const miniChat = document.body.querySelector('[data-familiar-mini-chat="orin"]')
    expect(miniChat).not.toBeNull()
    expect(miniChat!.querySelector('[data-popover-resize="top"]')).not.toBeNull()
    expect(miniChat!.querySelector('[data-popover-resize="right"]')).not.toBeNull()
    expect(miniChat!.querySelector('[data-popover-resize="top-right"]')).not.toBeNull()

    // Clicking the tile again toggles the mini chat closed
    await orinTile.trigger('click')
    await settle(4)
    expect(document.body.querySelector('[data-familiar-mini-chat="orin"]')).toBeNull()
  })

  it('renders SideChatFamiliarView using presentFamiliarStatus with working Domain File and Pause controls', async () => {
    ;({ wrapper } = mountInApp(SideChatFamiliarView, {
      props: { familiarId: 'orin' },
      global: {
        stubs: {
          FamiliarAvatar: {
            props: ['expression'],
            template: '<span data-stub-sidechat-avatar :data-expr="expression" />'
          },
          Chat: { template: '<div data-stub-chat />' }
        }
      }
    }))
    await settle(4)

    expect(wrapper.find('[data-stub-sidechat-avatar]').attributes('data-expr')).toBe('working')
    expect(wrapper.find('[data-sidechat-familiar-status]').text()).toBe('Fix flaky vitest run')

    await wrapper.find('[data-sidechat-domain-file]').trigger('click')
    await settle(4)
    expect(squadDomainFileMock).toHaveBeenCalledWith('orin')
    expect(mockEnterSpace).toHaveBeenCalledWith('space-a')
    expect(mockOpenFile).toHaveBeenCalledWith('/home/user/.kleron/familiars/orin.md', { pin: true })

    await wrapper.find('[data-sidechat-pause-toggle]').trigger('click')
    await settle(4)
    expect(squadPauseMock).toHaveBeenCalledWith({ familiar: 'orin', paused: true })
  })

  it('opens the Brief Ops Popover programmatically when squadStatus.requestOpenBrief() is called', async () => {
    ;({ wrapper } = mountInApp(HubSpacesColumn, {
      global: {
        stubs: {
          FamiliarAvatar: true,
          UsageStrip: true,
          SquadActivateModal: true
        }
      }
    }))
    await settle(4)

    expect(document.body.querySelector('[data-familiars-ops-popover]')).toBeNull()

    const squadStatus = useSquadStatusStore()
    squadStatus.requestOpenBrief()
    await settle(4)

    const popover = document.body.querySelector('[data-familiars-ops-popover]')
    expect(popover).not.toBeNull()
    expect(popover!.textContent).toContain("Today's brief")
    expect(squadStatus.briefOpenPending).toBe(false)
  })
})
