import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import type { ChatGroup } from '@shared/chatDb'
import ChatGroupHeader from '../ChatGroupHeader.vue'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

let wrapper: VueWrapper | null = null

function makeGroup(overrides: Partial<ChatGroup> = {}): ChatGroup {
  return {
    id: 'grp-1',
    name: 'Auth refactor',
    iconKind: 'tabler',
    iconValue: 'i-tabler-shield',
    color: 'primary',
    sortOrder: 0,
    collapsed: false,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides
  }
}

beforeEach(() => {
  stubWindowApi()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('ChatGroupHeader', () => {
  it('renders group name, count, emoji/icon badge, and accessible collapse toggle', async () => {
    ;({ wrapper } = mountInApp(ChatGroupHeader, {
      props: {
        group: makeGroup({ iconKind: 'emoji', iconValue: '🚀', collapsed: false }),
        chatCount: 4
      }
    }))
    await settle()

    const header = wrapper.find('[data-chat-group-header]')
    expect(header.attributes('role')).toBe('group')
    expect(header.attributes('aria-label')).toBe('Auth refactor')
    expect(header.text()).toContain('Auth refactor')
    expect(header.text()).toContain('🚀')
    expect(wrapper.find('[data-chat-group-count]').text()).toBe('4')

    const toggle = wrapper.find('[data-chat-group-toggle]')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(toggle.attributes('aria-label')).toBe('Collapse Auth refactor')

    await toggle.trigger('click')
    await wrapper.find('[data-chat-group-label]').trigger('click')
    expect(wrapper.findComponent(ChatGroupHeader).emitted('toggle')).toHaveLength(2)
  })

  it('shows warning dot for needs-input and pulsing N running pill only when collapsed', async () => {
    ;({ wrapper } = mountInApp(ChatGroupHeader, {
      props: {
        group: makeGroup({ collapsed: true }),
        chatCount: 5,
        runningCount: 2,
        needsInputCount: 1
      }
    }))
    await settle()

    const toggle = wrapper.find('[data-chat-group-toggle]')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(toggle.attributes('aria-label')).toBe('Expand Auth refactor')

    const needsInput = wrapper.find('[data-chat-group-needs-input]')
    expect(needsInput.exists()).toBe(true)
    expect(needsInput.attributes('role')).toBe('status')
    expect(needsInput.attributes('aria-label')).toBe('1 chat needs input')

    const runningPill = wrapper.find('[data-chat-group-running-pill]')
    expect(runningPill.exists()).toBe(true)
    expect(runningPill.text()).toContain('2 running')
    expect(runningPill.classes()).toContain('animate-pulse')
    expect(wrapper.find('[data-chat-group-running-dot]').exists()).toBe(false)
  })

  it('shows pulsing running dot instead of pill when expanded', async () => {
    ;({ wrapper } = mountInApp(ChatGroupHeader, {
      props: {
        group: makeGroup({ collapsed: false }),
        chatCount: 3,
        runningCount: 1,
        needsInputCount: 0
      }
    }))
    await settle()

    expect(wrapper.find('[data-chat-group-running-pill]').exists()).toBe(false)
    expect(wrapper.find('[data-chat-group-needs-input]').exists()).toBe(false)
    const dot = wrapper.find('[data-chat-group-running-dot]')
    expect(dot.exists()).toBe(true)
    expect(dot.attributes('role')).toBe('status')
    expect(dot.attributes('aria-label')).toBe('1 chat running')
  })

  it('exposes all five menu actions and emits corresponding events', async () => {
    ;({ wrapper } = mountInApp(ChatGroupHeader, {
      props: {
        group: makeGroup(),
        chatCount: 3,
        canOpenAll: true
      }
    }))
    await settle()

    const openMenu = async (): Promise<HTMLElement[]> => {
      await wrapper!.find('[data-chat-group-menu-trigger]').trigger('click')
      await settle()
      return [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    }

    const items = await openMenu()
    const labels = items.map((el) => el.textContent?.trim())
    expect(labels).toEqual([
      'Open all',
      'New chat in group',
      'Rename',
      'Icon & color',
      'Delete group'
    ])

    items[0].click()
    await settle()

    ;(await openMenu())[1].click()
    await settle()

    ;(await openMenu())[2].click()
    await settle()

    ;(await openMenu())[4].click()
    await settle()

    const headerComp = wrapper.findComponent(ChatGroupHeader)
    expect(headerComp.emitted('open-all')).toHaveLength(1)
    expect(headerComp.emitted('new-chat')).toHaveLength(1)
    expect(headerComp.emitted('rename')).toHaveLength(1)
    expect(headerComp.emitted('delete')).toHaveLength(1)
  })

  it('disables Open all when canOpenAll is false', async () => {
    ;({ wrapper } = mountInApp(ChatGroupHeader, {
      props: {
        group: makeGroup(),
        chatCount: 3,
        canOpenAll: false
      }
    }))
    await settle()

    await wrapper.find('[data-chat-group-menu-trigger]').trigger('click')
    await settle()

    const openAllItem = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (el) => el.textContent?.includes('Open all')
    )
    expect(openAllItem).toBeDefined()
    expect(openAllItem?.getAttribute('aria-disabled')).toBe('true')
  })

  it('opens the embedded icon picker from the Icon & color action and emits update-icon', async () => {
    ;({ wrapper } = mountInApp(ChatGroupHeader, {
      props: {
        group: makeGroup(),
        chatCount: 2
      }
    }))
    await settle()

    await wrapper.find('[data-chat-group-menu-trigger]').trigger('click')
    await settle()

    const iconAction = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (el) => el.textContent?.includes('Icon & color')
    )
    iconAction!.click()
    await settle()

    const headerComp = wrapper.findComponent(ChatGroupHeader)
    expect(headerComp.emitted('edit-icon')).toHaveLength(1)

    const popover = document.body.querySelector('[data-chat-group-icon-popover]')
    expect(popover).not.toBeNull()

    const bugOption = popover!.querySelector<HTMLButtonElement>(
      '[data-chat-group-icon-option="i-tabler-bug"]'
    )
    bugOption!.click()
    await settle()

    expect(headerComp.emitted('update-icon')?.[0]).toEqual([
      { iconKind: 'tabler', iconValue: 'i-tabler-bug', color: 'primary' }
    ])
  })
})
