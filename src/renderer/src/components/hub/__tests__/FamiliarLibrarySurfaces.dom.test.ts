import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, reactive, ref, type Component } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import type { FamiliarLibraryItem } from '@shared/familiar/library'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { provideChatEmbed } from '@renderer/composables/useChatEmbed'

import AgentMessage from '@renderer/components/chat/AgentMessage.vue'
import SquadJobLine from '@renderer/components/chat/squad/SquadJobLine.vue'
import FamiliarPeek from '../FamiliarPeek.vue'
import SquadThreadHeader from '@renderer/components/chat/squad/SquadThreadHeader.vue'

const FAMILIAR: SquadRosterEntry = {
  id: 'vivi',
  name: 'Vivi',
  avatar: { species: 'cat', color: 'slate' },
  outcome: 'Ship clean fixes',
  on: true,
  agent: null
}

function makeItem(id: string): FamiliarLibraryItem {
  return {
    id,
    familiarId: 'vivi',
    scope: 'personal',
    spaceId: null,
    kind: 'wiki',
    refKey: `doc-${id}`,
    title: `Doc ${id}`,
    summary: '',
    tags: [],
    pinned: false,
    createdAt: 1000,
    updatedAt: 2000
  }
}

function stubSquadApi(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return stubWindowApi({
    spacesList: vi.fn(async () => []),
    squadStatus: vi.fn(async () => []),
    squadAsks: vi.fn(async () => []),
    squadListParked: vi.fn(async () => []),
    squadSummary: vi.fn(async () => null),
    squadList: vi.fn(async () => ({ familiars: [], skipped: [] })),
    squadRoster: vi.fn(async () => [FAMILIAR]),
    squadJobs: vi.fn(async () => []),
    squadLibraryList: vi.fn(async () => []),
    ...overrides
  })
}

describe('Familiar Library surfaces (WS60-6)', () => {
  let wrapper: VueWrapper | null = null

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  it('lists two queued jobs with the same title in FamiliarPeek', async () => {
    stubSquadApi()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const props = reactive({
      familiar: FAMILIAR,
      status: { nextUp: ['One', 'Two'] },
      expression: 'idle',
      done: false
    })
    ;({ wrapper } = mountInApp(FamiliarPeek, {
      props,
      global: { stubs: { FamiliarAvatar: true } }
    }))
    await settle()
    props.status = { nextUp: ['Nightly', 'Nightly'] }
    await settle()

    expect(wrapper.text().match(/Next: Nightly/g)).toHaveLength(2)
    expect(warn.mock.calls.filter(([message]) => /Duplicate keys/.test(message))).toEqual([])
    warn.mockRestore()
  })

  it('shows compact "Library · N docs" pill in FamiliarPeek only when non-empty', async () => {
    stubSquadApi({
      squadLibraryList: vi.fn(async () => [])
    })

    const emptyMount = mountInApp(FamiliarPeek, {
      props: { familiar: FAMILIAR, status: undefined, expression: 'idle', done: false },
      global: { stubs: { FamiliarAvatar: true } }
    })
    wrapper = emptyMount.wrapper
    await settle()
    expect(wrapper.find('[data-familiar-library-pill]').exists()).toBe(false)
    wrapper.unmount()

    stubSquadApi({
      squadLibraryList: vi.fn(async () => [makeItem('1'), makeItem('2'), makeItem('3')])
    })
    const populatedMount = mountInApp(FamiliarPeek, {
      props: { familiar: FAMILIAR, status: undefined, expression: 'idle', done: false },
      global: { stubs: { FamiliarAvatar: true } }
    })
    wrapper = populatedMount.wrapper
    await settle()
    const pill = wrapper.find('[data-familiar-library-pill]')
    expect(pill.exists()).toBe(true)
    expect(pill.text()).toContain('Library · 3 docs')
  })

  it('renders Chat | Library toggle, leading slot, popover actions, and header avatar with live pulse in SquadThreadHeader', async () => {
    stubSquadApi({
      squadStatus: vi.fn(async () => [
        {
          familiar: 'vivi',
          state: 'working',
          asks: [],
          job: {
            id: 'job-1',
            title: 'Ship clean fixes',
            spaceId: 'space-a',
            chatId: 'job-chat-1',
            startedAt: 1000
          },
          nextUp: [],
          tally: { doneToday: 0, inReview: 0, nextUp: 0 },
          waitReason: null,
          paused: false,
          squadPaused: false,
          lastFinishedAt: null
        }
      ])
    })

    const tab = ref<'chat' | 'library'>('chat')
    const Host = defineComponent({
      setup() {
        return () =>
          h(
            SquadThreadHeader,
            {
              familiar: FAMILIAR,
              tab: tab.value,
              'onUpdate:tab': (next: 'chat' | 'library') => {
                tab.value = next
              }
            },
            {
              leading: () => h('button', { 'data-stub-sidebar-trigger': '' }, 'Chats')
            }
          )
      }
    })
    const mounted = mountInApp(Host, {
      global: {
        stubs: {
          FamiliarAvatar: { template: '<span data-stub-header-avatar />' },
          SquadSpaceChip: true
        }
      }
    })
    wrapper = mounted.wrapper
    await settle(4)

    // Leading slot sits in the top bar alongside tabs and Familiar actions
    expect(wrapper.find('[data-stub-sidebar-trigger]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Working')
    expect(wrapper.text()).toContain('Open job chat')
    expect(wrapper.find('button[aria-label="Pause"]').exists()).toBe(true)
    expect(wrapper.find('button[aria-label="Domain file"]').exists()).toBe(true)
    expect(wrapper.find('button[aria-label="Settings"]').exists()).toBe(true)
    // Header keeps a clean compact identity avatar + live pulse in both Chat and Library tabs
    expect(wrapper.find('[data-stub-header-avatar]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="thread-header-live-pulse"]').exists()).toBe(true)

    const libraryTab = wrapper.findAll('[role="tab"]').find((el) => el.text().trim() === 'Library')
    expect(libraryTab).toBeDefined()
    libraryTab!.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    await libraryTab!.trigger('click')
    await settle()

    expect(wrapper.findComponent(SquadThreadHeader).emitted('update:tab')).toEqual([['library']])
    expect(tab.value).toBe('library')

    expect(wrapper.find('[data-stub-header-avatar]').exists()).toBe(true)
  })

  it('hides per-message Familiar avatars in popover embed while keeping them in Hub/chats', async () => {
    stubSquadApi()
    const msg = {
      id: 'm1',
      role: 'assistant' as const,
      content: 'All set.',
      timestamp: Date.now()
    }
    const baseProps = { msg, familiar: FAMILIAR, onMarkdownClick: () => {} }
    const stubs = {
      FamiliarAvatar: { template: '<span data-stub-fam-avatar />' },
      SquadFeedbackBar: true,
      MessageParts: true
    }

    // Default (Hub / normal chat): keeps the per-message Familiar avatar gutter.
    const hubMount = mountInApp(AgentMessage, { props: baseProps, global: { stubs } })
    wrapper = hubMount.wrapper
    await settle()
    expect(wrapper.find('[data-stub-fam-avatar]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Vivi')
    wrapper.unmount()

    // Popover embed (`hideFamiliarAvatars: true`): hides repeated avatars, keeps name header.
    const PopoverHost = defineComponent({
      setup() {
        provideChatEmbed({ embedded: true, popover: true, hideFamiliarAvatars: true })
        return () => h(AgentMessage as unknown as Component, baseProps)
      }
    })
    const popMount = mountInApp(PopoverHost, { global: { stubs } })
    wrapper = popMount.wrapper
    await settle()
    expect(wrapper.find('[data-stub-fam-avatar]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Vivi')
    wrapper.unmount()

    // SquadJobLine inside popover embed also hides the repeated Familiar avatar.
    const jobLineProps = {
      line: {
        jobId: 'job-1',
        familiar: 'vivi',
        spaceId: 'space-a',
        title: 'Monday hygiene',
        event: 'started' as const,
        at: Date.now()
      },
      familiar: FAMILIAR
    }
    const JobLinePopoverHost = defineComponent({
      setup() {
        provideChatEmbed({ embedded: true, popover: true, hideFamiliarAvatars: true })
        return () => h(SquadJobLine as unknown as Component, jobLineProps)
      }
    })
    const jobMount = mountInApp(JobLinePopoverHost, {
      global: {
        stubs: {
          FamiliarAvatar: { template: '<span data-stub-fam-avatar />' },
          SquadSpaceChip: true,
          SquadFeedbackBar: true,
          SquadAskQuickActions: true
        }
      }
    })
    wrapper = jobMount.wrapper
    await settle()
    expect(wrapper.find('[data-stub-fam-avatar]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Vivi')
  })

  it('renders compact inline speaker avatar and job-link pill in SideChat popover embeds', async () => {
    stubSquadApi()
    const msg = {
      id: 'm-steer',
      role: 'agent' as const,
      content: 'Passed that along to **Fix bug**.',
      timestamp: new Date().toISOString(),
      parts: [
        { type: 'text' as const, text: 'Passed that along to **Fix bug**.' },
        {
          type: 'squad-job-link' as const,
          jobId: 'job-1',
          spaceId: 'space-a',
          chatId: 'job-chat-1',
          title: 'Fix bug'
        }
      ]
    }
    const Host = defineComponent({
      setup() {
        provideChatEmbed({ embedded: true, popover: true, hideFamiliarAvatars: false })
        return () =>
          h(AgentMessage as unknown as Component, {
            msg,
            familiar: FAMILIAR,
            onMarkdownClick: () => {}
          })
      }
    })
    ;({ wrapper } = mountInApp(Host, {
      global: {
        stubs: {
          FamiliarAvatar: {
            props: ['size'],
            template: '<span data-stub-inline-avatar :data-size="size" />'
          },
          SquadFeedbackBar: true,
          MessageParts: true
        }
      }
    }))
    await settle()

    const avatar = wrapper.find('[data-stub-inline-avatar]')
    expect(avatar.exists()).toBe(true)
    expect(avatar.attributes('data-size')).toBe('20')
    const pill = wrapper.find('[data-testid="squad-job-link-pill"]')
    expect(pill.exists()).toBe(true)
    expect(pill.text()).toContain('Fix bug')
  })
})
