// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { COMMAND_SEED } from '@shared/commands'
import type { MissionMilestoneRecord, MissionWithMilestones } from '@shared/missions'
import type { PermissionRequest } from '@shared/streamEvents'
import { provideChatEmbed } from '@renderer/composables/useChatEmbed'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import type { NeedsYouItem } from '@renderer/composables/useNeedsYou'
import { useChatStore } from '@renderer/stores/chat'
import { useMissionsStore } from '@renderer/stores/missions'

const mockNeedsYou = ref<NeedsYouItem[]>([])
const mockGoHub = vi.fn()
const mockSendOrQueue = vi.fn(async () => true)
const mockSendMessage = vi.fn(async () => {})

vi.mock('@renderer/composables/useNeedsYou', () => ({
  useNeedsYou: () => mockNeedsYou
}))

vi.mock('@renderer/composables/useSpacesStrip', () => ({
  useSpacesStrip: () => ({
    goHub: mockGoHub,
    spaces: ref([]),
    atHub: ref(true),
    registry: {
      entries: ref([
        { id: 'space-a', name: 'kleron' },
        { id: 'space-b', name: 'oscine' }
      ])
    },
    enterSpace: vi.fn(async () => true)
  })
}))

vi.mock('@renderer/composables/useChatSend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/composables/useChatSend')>()),
  useChatSend: () => ({
    sendOrQueue: mockSendOrQueue,
    sendMessage: mockSendMessage,
    drainQueue: vi.fn(async () => {}),
    compactConversation: vi.fn(async () => {})
  })
}))

import Chat from '@renderer/components/panels/chat/Chat.vue'
import BottomBar from '@renderer/components/layout/BottomBar.vue'
import MissionTopBar from '../MissionTopBar.vue'
import MissionJobRow from '../MissionJobRow.vue'
import MissionDraftGate from '../MissionDraftGate.vue'
import MidChatNeedsBar from '../MidChatNeedsBar.vue'

function makeMilestone(
  overrides: Partial<MissionMilestoneRecord> & { id: string; missionId: string }
): MissionMilestoneRecord {
  return {
    ordinal: 0,
    title: 'Implement OAuth API',
    status: 'running',
    targetKind: 'space',
    spaceId: 'space-a',
    familiarId: null,
    childChatId: 'child-conv-1',
    worktreePath: '/tmp/wt-oauth',
    branchName: 'mission/ship-oauth/api',
    cardId: null,
    settlementStatus: 'unsettled',
    summary: null,
    error: null,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides
  }
}

function makeMission(
  overrides: Partial<MissionWithMilestones> & { id: string; conversationId: string }
): MissionWithMilestones {
  return {
    title: 'Ship OAuth',
    goal: 'Add OAuth login end-to-end',
    status: 'active',
    autoResume: true,
    autoTurnCount: 0,
    pauseReason: null,
    createdAt: 1000,
    updatedAt: 1000,
    milestones: [
      makeMilestone({
        id: 'ms-1',
        missionId: overrides.id,
        title: 'API endpoints',
        status: 'done',
        spaceId: 'space-a',
        childChatId: 'child-conv-1',
        worktreePath: '/tmp/wt-api',
        settlementStatus: 'proposed'
      }),
      makeMilestone({
        id: 'ms-2',
        missionId: overrides.id,
        ordinal: 1,
        title: 'Web login form',
        status: 'needs-you',
        spaceId: 'space-b',
        childChatId: 'child-conv-2',
        worktreePath: '/tmp/wt-web',
        settlementStatus: 'unsettled'
      })
    ],
    ...overrides
  }
}

describe('Mission UX & In-Space Surfacing (WS73-9)', () => {
  let wrapper: VueWrapper | null = null
  let api: Record<string, unknown>

  beforeEach(() => {
    vi.clearAllMocks()
    mockNeedsYou.value = []
    shownSpaceId.value = 'space-a'
    useHubSideChat().close()
    api = stubWindowApi({
      spacesList: vi.fn(async () => []),
      squadStatus: vi.fn(async () => []),
      squadAsks: vi.fn(async () => []),
      chatGetMessages: vi.fn(async () => ({ messages: [], hasMore: false })),
      chatGetConversation: vi.fn(async () => null),
      chatListConversations: vi.fn(async () => []),
      chatCreateConversation: vi.fn(async () => true),
      chatListSubagentRuns: vi.fn(async () => []),
      listSlashCommands: vi.fn(async () => []),
      missionList: vi.fn(async () => []),
      missionCreate: vi.fn(
        async (input: { conversationId: string; title: string; goal?: string }) =>
          makeMission({
            id: 'mission-created',
            conversationId: input.conversationId,
            title: input.title,
            goal: input.goal ?? '',
            milestones: []
          })
      ),
      missionSetAutoResume: vi.fn(async (id: string, autoResume: boolean) =>
        makeMission({ id, conversationId: 'conv-hub', autoResume })
      ),
      missionResume: vi.fn(async (id: string) =>
        makeMission({
          id,
          conversationId: 'conv-hub',
          status: 'active',
          autoResume: true,
          pauseReason: null
        })
      ),
      missionSettle: vi.fn(async () => ({ ok: true, mode: 'merge', status: 'merged' }))
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    useHubSideChat().close()
    document.body.innerHTML = ''
  })

  it('seeds the Hub: Start a Mission command in COMMAND_SEED', () => {
    const cmd = COMMAND_SEED.find((c) => c.id === 'hub:start-mission')
    expect(cmd).toEqual({
      id: 'hub:start-mission',
      label: 'Hub: Start a Mission',
      category: 'Hub',
      icon: 'i-tabler-target-arrow'
    })
  })

  it('keeps composer footer free of Mission toggle, activates Mission chip via Start a mission, gates before dispatch, and starts on confirm', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)

    const EmbeddedChatHost = defineComponent({
      name: 'EmbeddedChatHost',
      setup() {
        provideChatEmbed({ embedded: true, hideFamiliarAvatars: true })
        return () => h(Chat, { showSidebar: false })
      }
    })

    ;({ wrapper } = mountInApp(EmbeddedChatHost, {
      pinia,
      global: {
        stubs: {
          ChatSidebar: true,
          ChatMessageList: true,
          AgentSelectorBar: {
            template: '<div><slot name="leading" /><slot name="actions" /></div>'
          },
          AttachPicker: true,
          ChatUsageHUD: true,
          ChatChangesCard: true
        }
      }
    }))
    await settle(5)

    // Default state: NO Mission chip and NO Mission toggle in composer footer.
    expect(wrapper.find('[data-mission-composer-chip]').exists()).toBe(false)
    expect(wrapper.find('[data-mission-draft-gate]').exists()).toBe(false)
    const composer = document.querySelector<HTMLTextAreaElement>('textarea')!
    expect(composer.placeholder).not.toBe("What should be true when it's done?")

    // Clicking "Start a mission" starter chip enters Mission draft mode.
    await wrapper.find('[data-starter-mission]').trigger('click')
    await settle()

    expect(wrapper.find('[data-mission-composer-chip]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Nothing starts until you approve the plan.')
    expect(composer.placeholder).toBe("What should be true when it's done?")

    // Cancel chip exits Mission draft mode cleanly.
    await wrapper.find('[data-mission-cancel-mode]').trigger('click')
    await settle()
    expect(wrapper.find('[data-mission-composer-chip]').exists()).toBe(false)

    // Re-enter Mission draft mode, type a goal, and submit -> draft gate appears WITHOUT dispatching.
    const missionsStore = useMissionsStore()
    missionsStore.enterMissionDraftMode()
    await settle()

    composer.value = 'Ship OAuth across API and web'
    composer.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    document.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click()
    await settle()

    expect(mockSendMessage).not.toHaveBeenCalled()
    expect(api.missionCreate).not.toHaveBeenCalled()
    const gate = wrapper.find('[data-mission-draft-gate]')
    expect(gate.exists()).toBe(true)
    expect(gate.text()).toContain('Nothing starts until you say so.')
    expect(gate.text()).toContain('Ship OAuth across API and web')

    // Approving "Start Mission" creates the Mission and dispatches the kickoff prompt.
    await wrapper.find('[data-mission-draft-confirm]').trigger('click')
    await settle(5)

    expect(api.missionCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Ship OAuth across API and web',
        goal: 'Ship OAuth across API and web',
        status: 'active'
      })
    )
    expect(wrapper.find('[data-mission-draft-gate]').exists()).toBe(false)
    expect(mockSendMessage).toHaveBeenCalledTimes(1)
  })

  it('renders MissionTopBar with floating UPopover milestones, Auto-resume switch, and interrupted/paused Resume Mission banners', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const missionsStore = useMissionsStore()
    const mission = makeMission({
      id: 'm1',
      conversationId: 'conv-hub',
      status: 'interrupted',
      autoResume: false,
      pauseReason: 'app-restart'
    })
    missionsStore.missions = [mission]

    ;({ wrapper } = mountInApp(MissionTopBar, {
      pinia,
      props: { mission }
    }))
    await settle()

    expect(wrapper.find('[data-mission-top-bar]').exists()).toBe(true)
    expect(wrapper.find('[data-mission-progress]').text()).toContain('1 of 2 complete')

    // Interrupted banner explains app-restart and offers Resume Mission.
    const banner = wrapper.find('[data-mission-pause-banner]')
    expect(banner.exists()).toBe(true)
    expect(banner.text()).toContain('App restarted — unfinished runs were marked interrupted.')

    await wrapper.find('[data-mission-resume-btn]').trigger('click')
    await settle()
    expect(api.missionResume).toHaveBeenCalledWith('m1')

    // Auto-resume switch toggles missionSetAutoResume.
    const switchBtn = wrapper.find('[data-mission-auto-resume] button[role="switch"]')
    expect(switchBtn.exists()).toBe(true)
    await switchBtn.trigger('click')
    await settle()
    expect(api.missionSetAutoResume).toHaveBeenCalledWith('m1', true)

    // Opening the floating milestone overlay lists milestones + settlement badge and opens SideChat on click.
    await wrapper.find('[data-mission-milestones-trigger]').trigger('click')
    await settle(5)

    const overlay = document.querySelector('[data-mission-milestones-overlay]')
    expect(overlay).not.toBeNull()
    expect(overlay?.textContent).toContain('API endpoints')
    expect(overlay?.textContent).toContain('Web login form')
    expect(overlay?.textContent).toContain('Ready to settle')

    const msBtn = overlay!.querySelector<HTMLButtonElement>(
      '[data-mission-overlay-milestone="ms-2"] button'
    )!
    msBtn.click()
    await settle()

    expect(useHubSideChat().target.value).toEqual({
      kind: 'space',
      spaceId: 'space-b',
      conversationId: 'child-conv-2'
    })
  })

  it('renders MissionJobRow with collapsible inline permission resolution, settlement badge, error, and Open side chat', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const chatStore = useChatStore()
    const mission = makeMission({ id: 'm1', conversationId: 'conv-hub' })
    const milestone = makeMilestone({
      id: 'ms-blocked',
      missionId: 'm1',
      title: 'Run database migration',
      status: 'needs-you',
      spaceId: 'space-a',
      childChatId: 'child-conv-blocked',
      worktreePath: '/tmp/wt-db',
      settlementStatus: 'proposed',
      error: 'Migration needs confirmation'
    })
    const permReq: PermissionRequest = {
      requestId: 'req-db-1',
      toolName: 'Bash',
      toolInput: { command: 'npm run migrate' }
    }
    vi.spyOn(chatStore, 'getPermissionsFor').mockImplementation((id) =>
      id === 'child-conv-blocked' ? [permReq] : []
    )
    const allowSpy = vi.spyOn(chatStore, 'allowPermission').mockResolvedValue('delivered')

    ;({ wrapper } = mountInApp(MissionJobRow, {
      pinia,
      props: { mission, milestone }
    }))
    await settle()

    // Needs-you row auto-expands, showing status, error, settlement actions, and inline permission prompt.
    expect(wrapper.find('[data-mission-job-status]').text()).toBe('Needs you')
    expect(wrapper.find('[data-mission-job-error]').text()).toContain(
      'Migration needs confirmation'
    )
    expect(wrapper.text()).toContain('npm run migrate')
    expect(wrapper.text()).toContain('Ready to settle')

    // Inline permission allow resolves against the milestone's childChatId.
    const allowBtn = wrapper.findAll('button').find((b) => b.text() === 'Allow')!
    await allowBtn.trigger('click')
    await settle()
    expect(allowSpy).toHaveBeenCalledWith('child-conv-blocked', 'req-db-1')

    // Open side chat opens HubSideChat targeting that space + child chat.
    await wrapper.find('[data-mission-job-open-sidechat]').trigger('click')
    await settle()
    expect(useHubSideChat().target.value).toEqual({
      kind: 'space',
      spaceId: 'space-a',
      conversationId: 'child-conv-blocked'
    })
  })

  it('excludes inline Mission child chats from MidChatNeedsBar while keeping external space blockers', async () => {
    mockNeedsYou.value = [
      {
        id: 'req-inline',
        spaceId: 'space-a',
        kind: 'permission',
        inlineKind: 'permission',
        label: 'Inline mission tool',
        actionText: 'Allow inline',
        createdAt: 100,
        context: 'Mission child',
        target: { kind: 'conversation', conversationId: 'child-conv-1', toolName: 'Bash' },
        actions: ['allow', 'deny']
      },
      {
        id: 'req-external',
        spaceId: 'space-b',
        kind: 'permission',
        inlineKind: 'permission',
        label: 'External space tool',
        actionText: 'Allow external',
        createdAt: 200,
        context: 'Other work',
        target: { kind: 'conversation', conversationId: 'conv-other', toolName: 'Bash' },
        actions: ['allow', 'deny']
      }
    ]

    ;({ wrapper } = mountInApp(MidChatNeedsBar, {
      props: {
        excludeConversationId: 'conv-hub',
        excludeConversationIds: ['child-conv-1']
      }
    }))
    await settle()

    const bar = wrapper.find('[data-mid-chat-needs-bar="collapsed"]')
    expect(bar.exists()).toBe(true)
    expect(bar.text()).toContain('Allow external')
    expect(bar.text()).not.toContain('Allow inline')
    expect(wrapper.find('[data-mid-chat-more]').exists()).toBe(false)
  })

  it('surfaces active Mission chip in BottomBar for the current space and opens floating SideChat on click', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const activeMission = makeMission({ id: 'm1', conversationId: 'conv-hub' })
    ;(api.missionList as ReturnType<typeof vi.fn>).mockResolvedValue([activeMission])
    shownSpaceId.value = 'space-b'

    ;({ wrapper } = mountInApp(BottomBar, {
      pinia,
      global: {
        stubs: {
          BottomBarPlanUsage: true,
          CheckRunChip: true,
          WidgetHost: true
        }
      }
    }))
    await settle(5)

    const chip = wrapper.find('[data-bottom-bar-mission-chip]')
    expect(chip.exists()).toBe(true)
    expect(chip.text()).toContain('Mission · Ship OAuth')

    await chip.trigger('click')
    await settle()

    expect(useHubSideChat().target.value).toEqual({
      kind: 'space',
      spaceId: 'space-b',
      conversationId: 'child-conv-2'
    })
  })

  it('renders quiet Part of Mission backlink header in In-Space Chat and switches to Hub Mission thread on click', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const activeMission = makeMission({ id: 'm1', conversationId: 'conv-hub-mission' })
    ;(api.missionList as ReturnType<typeof vi.fn>).mockResolvedValue([activeMission])
    const chatStore = useChatStore()
    const switchSpy = vi.spyOn(chatStore, 'switchConversation').mockResolvedValue()

    ;({ wrapper } = mountInApp(Chat, {
      pinia,
      props: { conversationId: 'child-conv-2' },
      global: {
        stubs: {
          ChatSidebar: true,
          ChatMessageList: true,
          AgentSelectorBar: {
            template: '<div><slot name="leading" /><slot name="actions" /></div>'
          },
          AttachPicker: true,
          ChatUsageHUD: true,
          ChatChangesCard: true
        }
      }
    }))
    await settle(5)

    const header = wrapper.find('[data-mission-inspace-header]')
    expect(header.exists()).toBe(true)
    expect(header.text()).toContain('Part of Mission: Ship OAuth')

    await wrapper.find('[data-mission-backlink]').trigger('click')
    await settle()

    expect(mockGoHub).toHaveBeenCalledTimes(1)
    expect(switchSpy).toHaveBeenCalledWith('conv-hub-mission')
  })

  it('renders MissionDraftGate proposed milestones and emits cancel / confirm', async () => {
    ;({ wrapper } = mountInApp(MissionDraftGate, {
      props: {
        draft: {
          conversationId: 'conv-hub',
          goal: 'Refactor telemetry',
          proposedMilestones: [
            { title: 'Update collectors', targetKind: 'space', spaceId: 'space-a' }
          ]
        }
      }
    }))
    await settle()

    expect(wrapper.text()).toContain('Nothing starts until you say so.')
    expect(wrapper.text()).toContain('Update collectors')
    expect(wrapper.text()).toContain('kleron')

    await wrapper.find('[data-mission-draft-cancel]').trigger('click')
    await wrapper.find('[data-mission-draft-confirm]').trigger('click')
    const gateComp = wrapper.findComponent(MissionDraftGate)
    expect(gateComp.emitted('cancel')).toHaveLength(1)
    expect(gateComp.emitted('confirm')).toHaveLength(1)
  })
})
