import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h, ref } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { useHubNewProject } from '@renderer/composables/useHubNewProject'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { useMissionsStore } from '@renderer/stores/missions'
import type { NeedsYouItem } from '@renderer/composables/useNeedsYou'
import type { StripSpace } from '@renderer/composables/useSpacesStrip'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'

const mockSpaces = ref<StripSpace[]>([])
const mockNeedsYou = ref<NeedsYouItem[]>([])
const mockEnterSpace = vi.fn(async () => true)
const mockSendOrQueue = vi.fn(async () => true)
const mockEnsureThread = vi.fn(async () => 'thread-vivi')
const mockRoster = ref<SquadRosterEntry[]>([])
const mockCreateConversation = vi.fn(async () => 'conv-created')
const mockHydrateConversation = vi.fn(async () => {})
const mockGetMessagesFor = vi.fn(() => [])
const mockGetPermissionsFor = vi.fn(() => [])
const mockIsLoadedFor = vi.fn(() => true)
const mockIsHydratingFor = vi.fn(() => false)
const mockIsStreamingFor = vi.fn(() => false)
const mockSpaceConversationIdFor = vi.fn(() => null as string | null)
const mockSetDraftFor = vi.fn()
const mockDecidePermission = vi.fn(async () => 'delivered')
const mockSwitchConversation = vi.fn(async () => {})

vi.mock('@renderer/composables/useSpacesStrip', () => ({
  useSpacesStrip: () => ({
    spaces: mockSpaces,
    atHub: ref(true),
    hubColumnExpanded: ref(true),
    currentId: ref('space-a'),
    registry: {
      entries: ref([
        { id: 'space-a', name: 'kleron' },
        { id: 'space-b', name: 'oscine' }
      ]),
      liveId: ref('space-a')
    },
    enterSpace: mockEnterSpace
  }),
  monogram: (name: string) => name.slice(0, 2).toUpperCase(),
  svgMask: () => null,
  spaceStatus: (s: StripSpace) =>
    s.attention.length > 0 ? 'needs-you' : s.agents.length > 0 ? 'running' : 'idle',
  attentionIcon: () => 'i-tabler-alert-circle'
}))

vi.mock('@renderer/composables/useNeedsYou', () => ({
  useNeedsYou: () => mockNeedsYou
}))

vi.mock('@renderer/composables/useChatSend', () => ({
  useChatSend: () => ({
    sendOrQueue: mockSendOrQueue
  })
}))

vi.mock('@renderer/composables/useSquadThreads', () => ({
  useSquadThreads: () => ({
    roster: mockRoster,
    entry: (id: string) => mockRoster.value.find((f) => f.id === id),
    nameOf: (id: string) => mockRoster.value.find((f) => f.id === id)?.name ?? id,
    ensureThread: mockEnsureThread,
    openThread: vi.fn(),
    openJobChat: vi.fn()
  })
}))

vi.mock('@renderer/stores/chat', () => ({
  useChatStore: () => ({
    scrollGeneration: 0,
    agentPickerRequest: { nonce: 0, key: null },
    createConversation: mockCreateConversation,
    hydrateConversation: mockHydrateConversation,
    getMessagesFor: mockGetMessagesFor,
    getPermissionsFor: mockGetPermissionsFor,
    isLoadedFor: mockIsLoadedFor,
    isHydratingFor: mockIsHydratingFor,
    isStreamingFor: mockIsStreamingFor,
    spaceConversationIdFor: mockSpaceConversationIdFor,
    setDraftFor: mockSetDraftFor,
    decidePermission: mockDecidePermission,
    switchConversation: mockSwitchConversation,
    agentConfigFor: vi.fn(() => null),
    effortFor: vi.fn(() => null),
    effectiveEffortFor: vi.fn(() => null),
    numCtxFor: vi.fn(() => null),
    permissionModeFor: vi.fn(() => 'default'),
    setComposerAgent: vi.fn(),
    setComposerEffort: vi.fn(),
    setPermissionModeFor: vi.fn(),
    endSession: vi.fn()
  })
}))

import HubSideChat from '../HubSideChat.vue'
import HubChatWelcome from '../HubChatWelcome.vue'
import Hub from '@renderer/views/Hub.vue'

function makeSpace(over: Partial<StripSpace> & { id: string; name: string }): StripSpace {
  return {
    location: 'Local',
    branch: 'main',
    pinned: false,
    live: true,
    suspended: false,
    familiarsSkip: null,
    openedAt: 1000,
    lastOpened: 1000,
    attention: [],
    agents: [],
    devServers: [],
    board: null,
    path: `/repos/${over.name}`,
    ...over
  }
}

const VIVI: SquadRosterEntry = {
  id: 'vivi',
  name: 'Vivi',
  avatar: { species: 'cat', color: 'slate' },
  outcome: 'Keep docs crisp',
  on: true,
  agent: null
}

describe('HubSideChat & Calm Pulse (WS73-1)', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    vi.clearAllMocks()
    useHubSideChat().close()
    mockSpaces.value = [
      makeSpace({ id: 'space-a', name: 'kleron' }),
      makeSpace({ id: 'space-b', name: 'oscine' })
    ]
    mockNeedsYou.value = []
    mockRoster.value = [VIVI]
    mockSpaceConversationIdFor.mockReturnValue(null)
    stubWindowApi({
      spacesList: vi.fn(async () => []),
      squadStatus: vi.fn(async () => []),
      squadAsks: vi.fn(async () => []),
      squadListParked: vi.fn(async () => []),
      squadSummary: vi.fn(async () => null),
      squadList: vi.fn(async () => ({ familiars: [], skipped: [] }))
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    useHubSideChat().close()
    document.body.innerHTML = ''
  })

  it('auto-hides HubSideChat when closed and renders docked or floating classes when open', async () => {
    const sideChat = useHubSideChat()
    ;({ wrapper } = mountInApp(HubSideChat, {
      props: { mode: 'docked' },
      global: { stubs: { Chat: true, ChatMessageList: true, FamiliarAvatar: true } }
    }))
    await settle()
    expect(wrapper.find('[data-hub-side-chat]').exists()).toBe(false)

    sideChat.openSpace('space-a')
    await settle()
    const aside = wrapper.find('[data-hub-side-chat]')
    expect(aside.exists()).toBe(true)
    expect(aside.attributes('data-side-chat-mode')).toBe('docked')
    expect(aside.find('.fx-panel').exists()).toBe(true)
    expect(aside.attributes('style')).toContain('width:')
    const sash = aside.find('[data-sidechat-resize-handle]')
    expect(sash.exists()).toBe(true)
    expect(sash.classes()).toContain('kleron-sash')
    expect(sash.classes()).toContain('cursor-ew-resize')
    wrapper.unmount()

    ;({ wrapper } = mountInApp(HubSideChat, {
      props: { mode: 'floating' },
      global: { stubs: { Chat: true, ChatMessageList: true, FamiliarAvatar: true } }
    }))
    await settle()
    const floating = wrapper.find('[data-hub-side-chat]')
    expect(floating.exists()).toBe(true)
    expect(floating.attributes('data-side-chat-mode')).toBe('floating')
    expect(floating.classes()).toContain('bottom-10')
    expect(floating.classes()).toContain('left-2')
    expect(floating.find('[data-popover-resize="top"]').exists()).toBe(true)
    expect(floating.find('[data-popover-resize="right"]').exists()).toBe(true)
    expect(floating.find('[data-popover-resize="top-right"]').exists()).toBe(true)

    // Clicking inside floating HubSideChat keeps it open; clicking outside closes it
    floating.element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await settle()
    expect(sideChat.isOpen.value).toBe(true)

    const outside = document.createElement('div')
    document.body.appendChild(outside)
    outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await settle()
    expect(sideChat.isOpen.value).toBe(false)
    outside.remove()
  })

  it('creates a space conversation and sends steer messages from Space Quick-Act', async () => {
    const sideChat = useHubSideChat()
    sideChat.openSpace('space-a')
    ;({ wrapper } = mountInApp(HubSideChat, {
      props: { mode: 'docked' },
      global: { stubs: { Chat: true, ChatMessageList: true, FamiliarAvatar: true } }
    }))
    await settle()

    expect(wrapper.find('[data-sidechat-space-idle]').text()).toContain(
      'kleron is live with no active agent runs'
    )

    const textarea = wrapper.find('textarea')
    await textarea.setValue('Check the build logs')
    await wrapper.find('[data-sidechat-steer-send]').trigger('click')
    await settle()

    expect(mockCreateConversation).toHaveBeenCalledWith(
      'Check the build logs',
      expect.objectContaining({ spaceId: 'space-a' })
    )
    expect(mockSendOrQueue).toHaveBeenCalledWith(
      'conv-created',
      expect.objectContaining({ text: 'Check the build logs' })
    )
    expect(sideChat.target.value).toEqual({
      kind: 'space',
      spaceId: 'space-a',
      conversationId: 'conv-created'
    })
  })

  it('closes SideChat and enters the space on Go to space', async () => {
    const sideChat = useHubSideChat()
    sideChat.openSpace('space-a')
    ;({ wrapper } = mountInApp(HubSideChat, {
      props: { mode: 'docked' },
      global: { stubs: { Chat: true, ChatMessageList: true, FamiliarAvatar: true } }
    }))
    await settle()

    await wrapper.find('[data-sidechat-go-to-space]').trigger('click')
    await settle()

    expect(sideChat.isOpen.value).toBe(false)
    expect(mockEnterSpace).toHaveBeenCalledWith('space-a')
  })

  it('mounts the Familiar thread inside HubSideChat without hijacking center Hub', async () => {
    const sideChat = useHubSideChat()
    sideChat.openFamiliar('vivi')
    ;({ wrapper } = mountInApp(HubSideChat, {
      props: { mode: 'docked' },
      global: {
        stubs: {
          FamiliarAvatar: true,
          Chat: {
            props: ['conversationId'],
            template: '<div data-stub-familiar-chat :data-conv="conversationId" />'
          }
        }
      }
    }))
    await settle()

    expect(mockEnsureThread).toHaveBeenCalledWith('vivi')
    expect(wrapper.text()).toContain('Vivi')
    expect(wrapper.text()).toContain('Keep docs crisp')
    expect(wrapper.find('[data-sidechat-domain-file]').exists()).toBe(true)
    expect(wrapper.find('[data-sidechat-pause-toggle]').exists()).toBe(true)
    expect(wrapper.find('[data-stub-familiar-chat]').attributes('data-conv')).toBe('thread-vivi')
  })

  it('renders Needs-You Queue counter and rotates items on Skip', async () => {
    mockNeedsYou.value = [
      {
        id: 'req-1',
        spaceId: 'space-a',
        kind: 'permission',
        inlineKind: 'permission',
        label: 'Allow Bash',
        actionText: 'Allow Bash',
        createdAt: 100,
        context: 'Build chat',
        target: { kind: 'conversation', conversationId: 'conv-1', toolName: 'Bash' },
        actions: ['allow', 'deny']
      },
      {
        id: 'req-2',
        spaceId: 'space-b',
        kind: 'permission',
        inlineKind: 'permission',
        label: 'Allow Edit',
        actionText: 'Allow Edit',
        createdAt: 200,
        context: 'Docs chat',
        target: { kind: 'conversation', conversationId: 'conv-2', toolName: 'Edit' },
        actions: ['allow', 'deny']
      }
    ]
    const sideChat = useHubSideChat()
    sideChat.openQueue()
    ;({ wrapper } = mountInApp(HubSideChat, {
      props: { mode: 'docked' },
      global: { stubs: { Chat: true, ChatMessageList: true, FamiliarAvatar: true } }
    }))
    await settle()

    expect(wrapper.find('[data-queue-counter]').text()).toBe('1 of 2')
    expect(wrapper.text()).toContain('Allow Bash')

    await wrapper.find('[data-queue-skip]').trigger('click')
    await settle()

    expect(wrapper.find('[data-queue-counter]').text()).toBe('1 of 2')
    expect(wrapper.text()).toContain('Allow Edit')
  })

  it('renders Calm Pulse quiet state vs clickable space links and starter actions', async () => {
    const sideChat = useHubSideChat()
    const mounted = mountInApp(HubChatWelcome)
    wrapper = mounted.wrapper
    await settle()

    expect(wrapper.find('[data-calm-pulse-quiet]').text()).toBe('What would you like to work on?')
    expect(wrapper.find('[data-calm-pulse-quiet]').classes()).toContain('text-center')
    expect(wrapper.find('[data-calm-pulse-starters]').classes()).toContain('justify-center')
    expect(wrapper.find('[data-starter-waiting]').exists()).toBe(false)
    expect(wrapper.find('[data-starter-mission]').exists()).toBe(true)
    expect(wrapper.find('[data-starter-project]').exists()).toBe(true)

    await wrapper.find('[data-starter-mission]').trigger('click')
    await wrapper.find('[data-starter-project]').trigger('click')
    const welcomeComp = wrapper.findComponent(HubChatWelcome)
    expect(welcomeComp.emitted('startMission')).toHaveLength(1)
    expect(welcomeComp.emitted('startProject')).toHaveLength(1)

    mockNeedsYou.value = [
      {
        id: 'req-1',
        spaceId: 'space-b',
        kind: 'permission',
        inlineKind: 'permission',
        label: 'Allow Bash',
        actionText: 'Allow Bash',
        createdAt: 100,
        context: 'Build chat',
        target: { kind: 'conversation', conversationId: 'conv-1', toolName: 'Bash' },
        actions: ['allow', 'deny']
      }
    ]
    await settle()

    expect(wrapper.find('[data-calm-pulse-quiet]').exists()).toBe(false)
    const summary = wrapper.find('[data-calm-pulse-summary]')
    expect(summary.classes()).toContain('text-center')
    expect(summary.text()).toContain('oscine needs you: Allow Bash.')
    const spaceBtn = wrapper.find('[data-pulse-space="space-b"]')
    expect(spaceBtn.exists()).toBe(true)
    expect(spaceBtn.classes()).toContain('font-medium')
    expect(spaceBtn.classes()).toContain('text-highlighted')
    expect(spaceBtn.classes()).toContain('underline')
    await spaceBtn.trigger('click')
    expect(sideChat.target.value).toEqual({ kind: 'space', spaceId: 'space-b' })

    const waitingBtn = wrapper.find('[data-starter-waiting]')
    expect(waitingBtn.exists()).toBe(true)
    expect(waitingBtn.text()).toContain('Work through 1 waiting')
    await waitingBtn.trigger('click')
    expect(sideChat.target.value).toEqual({ kind: 'queue', currentKey: null, skippedKeys: [] })
  })

  it('surfaces clickable Mission links in Calm Pulse and switches to the Mission conversation on click', async () => {
    const newProject = useHubNewProject()
    newProject.open()
    const mounted = mountInApp(HubChatWelcome)
    wrapper = mounted.wrapper
    const missionsStore = useMissionsStore()
    missionsStore.missions = [
      {
        id: 'mission-1',
        conversationId: 'conv-mission-1',
        title: 'Hub 2.0',
        goal: 'Ship Calm Pulse',
        status: 'active',
        autoResume: true,
        autoTurnCount: 0,
        pauseReason: null,
        createdAt: 100,
        updatedAt: 200,
        milestones: [
          {
            id: 'ms-1',
            missionId: 'mission-1',
            ordinal: 0,
            title: 'Wire Mission auto-resume',
            status: 'needs-you',
            targetKind: 'space',
            spaceId: 'space-a',
            familiarId: null,
            childChatId: null,
            worktreePath: null,
            branchName: null,
            cardId: null,
            settlementStatus: null,
            summary: null,
            error: null,
            createdAt: 100,
            updatedAt: 200
          }
        ]
      }
    ]
    await settle()

    expect(wrapper.find('[data-calm-pulse-summary]').text()).toContain(
      'Hub 2.0 needs you: Wire Mission auto-resume.'
    )
    expect(wrapper.find('[data-starter-waiting]').text()).toContain('Work through 1 waiting')

    const missionBtn = wrapper.find('[data-pulse-mission="mission-1"]')
    expect(missionBtn.exists()).toBe(true)
    expect(missionBtn.classes()).toContain('underline')
    await missionBtn.trigger('click')
    await settle()

    expect(newProject.isOpen.value).toBe(false)
    expect(mockSwitchConversation).toHaveBeenCalledWith('conv-mission-1')
  })

  it('slots the composer between the borderless Calm Pulse heading and starter chips', async () => {
    const mounted = mountInApp(HubChatWelcome, {
      slots: {
        composer: () => h('div', { 'data-slotted-composer': '' }, 'Composer here')
      }
    })
    wrapper = mounted.wrapper
    await settle()

    const hero = wrapper.find('[data-calm-pulse-hero]')
    expect(hero.exists()).toBe(true)
    expect(hero.find('.hub-reading-scrim').exists()).toBe(false)

    const composerSlot = hero.find('[data-calm-pulse-composer]')
    expect(composerSlot.exists()).toBe(true)
    expect(composerSlot.find('[data-slotted-composer]').exists()).toBe(true)

    // Verify DOM order: bare heading -> composer slot -> starter chips.
    const children = Array.from(hero.element.children)
    expect(children[0].hasAttribute('data-calm-pulse-quiet')).toBe(true)
    expect(children[1].hasAttribute('data-calm-pulse-composer')).toBe(true)
    expect(children[2].querySelector('[data-starter-mission]')).not.toBeNull()
  })

  it('hides Hub Pulse Pill when quiet, omits show-sidebar on Hub Chat, uses full-width layout, and opens Queue or first active space when active', async () => {
    const sideChat = useHubSideChat()
    ;({ wrapper } = mountInApp(Hub, {
      global: {
        stubs: {
          Chat: {
            props: ['showSidebar'],
            template: '<div data-stub-hub-chat :data-show-sidebar="String(Boolean(showSidebar))" />'
          },
          HubSideChat: {
            props: ['mode'],
            template: '<div data-stub-sidechat :data-mode="mode" />'
          }
        }
      }
    }))
    await settle()

    // Quiet state: no Pulse Pill, no buried sidebar drawer on Hub Chat, no max-w-4xl clamp.
    expect(wrapper.find('[data-hub-pulse-pill]').exists()).toBe(false)
    expect(wrapper.find('[data-stub-hub-chat]').attributes('data-show-sidebar')).toBe('false')
    expect(wrapper.find('.max-w-4xl').exists()).toBe(false)
    expect(wrapper.find('[data-stub-sidechat]').attributes('data-mode')).toBe('docked')

    // Running state (0 waiting, 1 running): neutral running pill opens first active space.
    mockSpaces.value = [
      makeSpace({
        id: 'space-a',
        name: 'kleron',
        agents: [{ name: 'Refactor', step: 'Running', conversationId: 'conv-run' }]
      }),
      makeSpace({ id: 'space-b', name: 'oscine' })
    ]
    await settle()

    const runningPill = wrapper.find('[data-hub-pulse-pill="running"]')
    expect(runningPill.exists()).toBe(true)
    expect(runningPill.text()).toContain('2 live · 1 running')
    await runningPill.trigger('click')
    expect(sideChat.target.value).toEqual({
      kind: 'space',
      spaceId: 'space-a',
      conversationId: 'conv-run'
    })

    // Waiting state (> 0 waiting): warning pill opens Queue.
    mockNeedsYou.value = [
      {
        id: 'req-1',
        spaceId: 'space-b',
        kind: 'permission',
        inlineKind: 'permission',
        label: 'Allow Bash',
        actionText: 'Allow Bash',
        createdAt: 100,
        context: 'Build chat',
        target: { kind: 'conversation', conversationId: 'conv-1', toolName: 'Bash' },
        actions: ['allow', 'deny']
      }
    ]
    await settle()

    const waitingPill = wrapper.find('[data-hub-pulse-pill="waiting"]')
    expect(waitingPill.exists()).toBe(true)
    expect(waitingPill.text()).toContain('2 live · 1 need you')
    await waitingPill.trigger('click')
    expect(sideChat.target.value).toEqual({ kind: 'queue', currentKey: null, skippedKeys: [] })
  })
})
