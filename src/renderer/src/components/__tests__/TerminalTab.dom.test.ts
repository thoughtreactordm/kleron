import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import TerminalTab from '@renderer/components/TerminalTab.vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useTerminalStore } from '@renderer/stores/terminal'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

const xterm = vi.hoisted(() => ({
  fit: vi.fn()
}))

vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    options = {}
    cols = 80
    rows = 24
    loadAddon = vi.fn()
    focus = vi.fn()
    write = vi.fn()
    dispose = vi.fn()
    onData = vi.fn()
    onSelectionChange = vi.fn()
    attachCustomKeyEventHandler = vi.fn()
    open = vi.fn()
  }
}))
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    fit = xterm.fit
  }
}))

describe('TerminalTab', () => {
  let wrapper: VueWrapper
  let settings: ReturnType<typeof useSettingsStore>

  beforeEach(async () => {
    stubWindowApi({ terminalListShells: async () => [] })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 800, 400)
    )
    const pinia = createPinia()
    setActivePinia(pinia)
    settings = useSettingsStore()
    settings._data['terminal.gpuAcceleration'] = false
    const terminals = useTerminalStore()
    const tabId = terminals.openTab({ cwd: '/tmp', pending: true })
    terminals.allTabs.find((t) => t.id === tabId)!.status = 'running'
    ;({ wrapper } = mountInApp(TerminalTab, { pinia, props: { tabId } }))
    await settle()
    vi.clearAllMocks()
  })
  afterEach(() => {
    wrapper.unmount()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it.each([
    ['terminal.fontSize', 20],
    ['terminal.fontFamily', 'monospace']
  ] as const)('refits when %s changes', async (key, value) => {
    Object.assign(settings._data, { [key]: value })
    await settle()
    expect(xterm.fit).toHaveBeenCalled()
  })
})
