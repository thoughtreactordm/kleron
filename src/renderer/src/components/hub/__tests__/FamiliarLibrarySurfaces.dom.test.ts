import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, type Component } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import type { FamiliarLibraryItem } from '@shared/familiar/library'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { provideChatEmbed } from '@renderer/composables/useChatEmbed'

import AgentMessage from '@renderer/components/chat/AgentMessage.vue'
import SquadJobLine from '@renderer/components/chat/squad/SquadJobLine.vue'
import FamiliarPeek from '../FamiliarPeek.vue'
import FamiliarThreadPopover from '../FamiliarThreadPopover.vue'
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

  it('toggles Chat | Library in FamiliarThreadPopover', async () => {
    stubSquadApi({
      squadLibraryList: vi.fn(async () => [makeItem('1')])
    })

    const mounted = mountInApp(FamiliarThreadPopover, {
      props: {
        familiar: FAMILIAR,
        status: undefined,
        expression: 'idle',
        done: false,
        threadId: 'thread-vivi'
      },
      global: {
        stubs: {
          FamiliarAvatar: true,
          Chat: { template: '<div data-stub-chat />' },
          FamiliarLibraryView: { template: '<div data-stub-library />' }
        }
      }
    })
    wrapper = mounted.wrapper
    await settle()

    expect(wrapper.find('[data-stub-chat]').exists()).toBe(true)
    expect(wrapper.find('[data-stub-library]').exists()).toBe(false)

    const libraryTab = wrapper.findAll('[role="tab"]').find((el) => el.text().trim() === 'Library')
    expect(libraryTab).toBeDefined()
    libraryTab!.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    await libraryTab!.trigger('click')
    await settle()

    expect(wrapper.find('[data-stub-library]').exists()).toBe(true)
    expect(wrapper.find('[data-stub-chat]').exists()).toBe(false)
  })

  it('renders Chat | Library toggle in SquadThreadHeader and emits update:tab', async () => {
    stubSquadApi({
      squadJobs: vi.fn(async () => [])
    })

    const mounted = mountInApp(SquadThreadHeader, {
      props: { familiar: FAMILIAR, tab: 'chat' },
      global: { stubs: { FamiliarAvatar: true, SquadSpaceChip: true } }
    })
    wrapper = mounted.wrapper
    await settle()

    const libraryTab = wrapper.findAll('[role="tab"]').find((el) => el.text().trim() === 'Library')
    expect(libraryTab).toBeDefined()
    libraryTab!.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    await libraryTab!.trigger('click')
    await settle()

    expect(wrapper.findComponent(SquadThreadHeader).emitted('update:tab')).toEqual([['library']])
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
})
