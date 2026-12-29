import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h } from 'vue'
import TerminalPanel from '@renderer/components/TerminalPanel.vue'
import { useTerminalStore } from '@renderer/stores/terminal'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'

// The strip's tablist holds terminal tabs only (axe nested-interactive / aria-required-children):
// New terminal, group tools and Close pane sit beside it. The close "x" is a mouse target; Delete
// closes and F2 renames the focused tab.

const GROUP = 'term-group-1'

// xterm stays out: the panel only needs each tab's exposed focus().
const TerminalTab = defineComponent({
  setup(_, { expose }) {
    expose({ focus: () => {} })
    return () => h('div')
  }
})

describe('TerminalPanel strip', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    stubWindowApi({
      terminalListShells: async () => [
        { id: 'bash', label: 'Bash', path: '/bin/bash', default: true }
      ]
    })
  })
  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  async function mountStrip(): Promise<ReturnType<typeof useTerminalStore>> {
    // Seed the store first: the panel reads its pane by id from props.
    const pinia = createPinia()
    setActivePinia(pinia)
    const terminal = useTerminalStore()
    terminal.ensureGroup(GROUP)
    terminal.openTab({ cwd: '/tmp', groupId: GROUP, pending: true })
    terminal.openTab({ cwd: '/tmp', groupId: GROUP, pending: true })
    const paneId = terminal.getGroup(GROUP)!.panes[0].id
    ;({ wrapper } = mountInApp(TerminalPanel, {
      props: { groupId: GROUP, paneId },
      global: { stubs: { TerminalTab } },
      pinia
    }))
    await settle()
    return terminal
  }

  const tabs = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[role="tab"]')]

  it('keeps every control out of the tabs and the tablist', async () => {
    await mountStrip()
    const list = document.querySelector('[role="tablist"]')!
    expect(tabs()).toHaveLength(2)
    expect(
      list.querySelectorAll('button:not([role="tab"]), [tabindex]:not([role="tab"])')
    ).toHaveLength(0)
    for (const name of ['New terminal', 'Close pane']) {
      const button = document.querySelector(`button[aria-label="${name}"]`)
      expect(button, name).not.toBeNull()
      expect(list.contains(button)).toBe(false)
    }
  })

  it('opens a terminal from the New terminal button', async () => {
    const terminal = await mountStrip()
    document.querySelector<HTMLButtonElement>('button[aria-label="New terminal"]')!.click()
    await settle()
    expect(terminal.getGroup(GROUP)!.panes[0].tabs).toHaveLength(3)
  })

  it('closes the focused tab on Delete', async () => {
    const terminal = await mountStrip()
    const [, second] = terminal.getGroup(GROUP)!.panes[0].tabs
    tabs()[1].focus()
    press('Delete')
    await settle()
    expect(terminal.getGroup(GROUP)!.panes[0].tabs.map((t) => t.id)).not.toContain(second.id)
  })

  it.each(['linux', 'darwin'])('keeps the focused tab on Backspace (%s)', async (platform) => {
    stubWindowApi({ platform, terminalListShells: async () => [] })
    const terminal = await mountStrip()
    tabs()[1].focus()
    press('Backspace')
    await settle()
    expect(terminal.getGroup(GROUP)!.panes[0].tabs).toHaveLength(2)
  })

  it('renames the focused tab on F2', async () => {
    await mountStrip()
    tabs()[0].focus()
    press('F2')
    await settle()
    expect(document.querySelector('input[aria-label="Terminal name"]')).not.toBeNull()
  })
})
