import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h } from 'vue'
import TerminalPaneGroup from '@renderer/components/TerminalPaneGroup.vue'
import { useTerminalStore } from '@renderer/stores/terminal'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

const GROUP = 'term-group-sash'

const TerminalPanel = defineComponent({
  props: {
    groupId: String,
    paneId: String
  },
  setup() {
    return () => h('div', { 'data-stub-terminal-pane': '' })
  }
})

describe('TerminalPaneGroup sashes', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    stubWindowApi()
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  async function mountWithPanes(count: number): Promise<void> {
    const pinia = createPinia()
    setActivePinia(pinia)
    const terminal = useTerminalStore()
    terminal.ensureGroup(GROUP)
    for (let i = 0; i < count; i++) {
      terminal.addPane(GROUP)
    }
    ;({ wrapper } = mountInApp(TerminalPaneGroup, {
      props: { groupId: GROUP },
      global: { stubs: { TerminalPanel } },
      pinia
    }))
    await settle()
  }

  it('uses panelSashClass native-view styling and sets data-sash-active only on the dragged sash', async () => {
    await mountWithPanes(3)
    const separators = [...document.querySelectorAll<HTMLElement>('[role="separator"]')]
    expect(separators).toHaveLength(2)

    for (const sep of separators) {
      expect(sep.classList.contains('kleron-sash')).toBe(true)
      expect(sep.classList.contains('kleron-sash--bar-y')).toBe(true)
      expect(sep.classList.contains('w-1')).toBe(true)
      expect(sep.classList.contains('cursor-ew-resize')).toBe(true)
      expect(sep.hasAttribute('data-sash-active')).toBe(false)
    }

    const parent = separators[0].parentElement!
    parent.getBoundingClientRect = () =>
      ({
        width: 600,
        height: 300,
        top: 0,
        left: 0,
        right: 600,
        bottom: 300,
        x: 0,
        y: 0,
        toJSON: () => ({})
      }) as DOMRect

    separators[0].dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 200 })
    )
    await settle()

    expect(separators[0].getAttribute('data-sash-active')).toBe('true')
    expect(separators[1].hasAttribute('data-sash-active')).toBe(false)

    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 260 }))
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    await settle()

    expect(separators[0].hasAttribute('data-sash-active')).toBe(false)
    expect(separators[1].hasAttribute('data-sash-active')).toBe(false)
    expect(Number(separators[0].getAttribute('aria-valuenow'))).toBeGreaterThan(33)
  })
})
